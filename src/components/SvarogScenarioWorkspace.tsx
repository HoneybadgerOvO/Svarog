import React, { useEffect, useMemo, useState } from "react";
import {
  assetToPlatformDraft,
  BUILTIN_AFSIM_ASSETS,
  libraryItemToPlaceableAsset,
} from "../afsim/catalog";
import {
  bearingDeg,
  formatAfsimLat,
  formatAfsimLon,
  formatDurationEta,
  haversineKm,
  parseCoordDeg,
  parseSpeedMps,
} from "../afsim/coords";
import { generateFormationWingmen, type FormationPattern } from "../afsim/formations";
import { generateAfsimProjectFiles } from "../afsim/generator";
import { parseAfsimProjectFiles } from "../afsim/parser";
import type {
  AfsimLibraryItem,
  AfsimPlatformDraft,
  AfsimProject,
  AfsimProjectFiles,
  AfsimValidationResult,
  AfsimWaypoint,
  AfsimZoneDraft,
  AssetCategory,
  ExportMode,
  PlaceableAfsimAsset,
  SideType,
  SpatialDomain,
} from "../afsim/types";
import { isTauriRuntime, pickFile, pickFolder, tauriInvoke } from "../tauriBridge";
import { clampLayout, DEFAULT_LAYOUT, type LayoutState, type LayoutUpdater, SplitHandle } from "./ResizableLayout";
import { type BasemapMode, type EditorTool, SvarogMap2D } from "./SvarogMap2D";

interface LoadedAfsimProject {
  project_name: string;
  project_dir: string;
  files: Record<string, string>;
}

interface SaveProjectResult {
  saved_dir: string;
  message: string;
}

interface Props {
  project: AfsimProject;
  currentProjectDir: string | null;
  layout: LayoutState;
  onChangeLayout: (next: LayoutUpdater) => void;
  selectedPlatIdx: number;
  canUndo: boolean;
  canRedo: boolean;
  onSelectPlatIdx: (idx: number) => void;
  onChangeProject: (next: AfsimProject, recordHistory?: boolean) => void;
  onDragStartCheckpoint: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeProjectDir: (dir: string | null) => void;
  knownProjects: string[];
  libraryItems: AfsimLibraryItem[];
  behaviorLibrary: string[];
  onRefreshProjects: () => void;
  onOpenRunner: () => void;
  onOpenTriggers: () => void;
  onLaunchWarlock: () => void;
  onMenuNew: () => void;
  onMenuOpenDir: () => void;
  onMenuImportTxt: () => void;
  onMenuExportDir: () => void;
}

const WSF_SCRIPT_TEMPLATES: { label: string; title: string; body: string }[] = [
  {
    label: "TurnToHeading (转向)",
    title: "平台定时转向",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Blue_F16C_Lead");\nif (p.IsValid()) { p.TurnToHeading(120.0); }',
  },
  {
    label: "GoToLocation (飞往坐标)",
    title: "平台飞往目标点",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Blue_F16C_Lead");\nif (p.IsValid()) { p.GoToLocation(24.50, 119.60, 8500.0); }',
  },
  {
    label: "TurnSensorOff (关闭雷达)",
    title: "雷达静默 EMCON",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Red_SA10_Battery");\nif (p.IsValid() && p.SensorCount() > 0) { p.SensorEntry(0).TurnOff(); }',
  },
  {
    label: "TurnSensorOn (开启雷达)",
    title: "恢复雷达开机",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Red_SA10_Battery");\nif (p.IsValid() && p.SensorCount() > 0) { p.SensorEntry(0).TurnOn(); }',
  },
  {
    label: "FireWeapon (强制发射)",
    title: "向主航迹发射武器",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Blue_F16C_Lead");\nif (p.IsValid() && p.MasterTrackList().Count() > 0 && p.WeaponCount() > 0) {\n   p.WeaponEntry(0).Fire(p.MasterTrackList().Entry(0));\n}',
  },
  {
    label: "SetSpeed (调整速度)",
    title: "修改飞行速度",
    body: 'WsfPlatform p = WsfSimulation.FindPlatform("Blue_F16C_Lead");\nif (p.IsValid()) { p.GoToSpeed(290.0); }',
  },
  {
    label: "DeletePlatform (退出仿真)",
    title: "移除指定平台",
    body: 'WsfSimulation.DeletePlatform("Red_EW_North");',
  },
];

const KIND_OPTIONS = ["aircraft", "ew_aircraft", "aew", "tanker", "ship", "carrier", "submarine", "sam", "ew_radar", "airbase"];
const DOMAIN_OPTIONS: SpatialDomain[] = ["air", "surface", "subsurface", "land"];

export const SvarogScenarioWorkspace: React.FC<Props> = ({
  project,
  currentProjectDir,
  layout,
  onChangeLayout,
  selectedPlatIdx,
  canUndo,
  canRedo,
  onSelectPlatIdx,
  onChangeProject,
  onDragStartCheckpoint,
  onUndo,
  onRedo,
  onChangeProjectDir,
  knownProjects,
  libraryItems,
  behaviorLibrary,
  onRefreshProjects,
  onOpenRunner,
  onOpenTriggers,
  onLaunchWarlock,
  onMenuNew,
  onMenuOpenDir,
  onMenuImportTxt,
  onMenuExportDir,
}) => {
  const [selectedExisting, setSelectedExisting] = useState(knownProjects[0] || "strait_air_defense_demo");
  const [customOutputDir, setCustomOutputDir] = useState("");
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; seq: number } | null>(null);

  const [placeSide, setPlaceSide] = useState<SideType>("blue");
  const [assetCat, setAssetCat] = useState<"all" | AssetCategory | "library">("all");
  const [assetSearch, setAssetSearch] = useState("");
  const [activeAsset, setActiveAsset] = useState<PlaceableAfsimAsset | null>(BUILTIN_AFSIM_ASSETS[0]);
  const [tool, setTool] = useState<EditorTool>("select");
  const [basemap, setBasemap] = useState<BasemapMode>("warlock_tactical");

  const [showRadar, setShowRadar] = useState(true);
  const [showWeaponRange, setShowWeaponRange] = useState(false);
  const [showC2, setShowC2] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [unitSeq, setUnitSeq] = useState(20);

  // Formation controls
  const [formationSpacingKm, setFormationSpacingKm] = useState(4);

  // OOB batch multi-selection
  const [batchSelectedNames, setBatchSelectedNames] = useState<Set<string>>(new Set());
  const [batchCommander, setBatchCommander] = useState("");
  const [batchBehavior, setBatchBehavior] = useState("");
  const [batchAlt, setBatchAlt] = useState("");

  const [rightTab, setRightTab] = useState<
    "platform" | "oob" | "zones" | "project" | "scripts" | "files"
  >("platform");
  const [filesMap, setFilesMap] = useState<AfsimProjectFiles>(() => generateAfsimProjectFiles(project));
  const [selectedFile, setSelectedFile] = useState<string>("main.txt");
  const [validation, setValidation] = useState<AfsimValidationResult | null>(null);
  const [statusMsg, setStatusMsg] = useState("");

  useEffect(() => {
    if (knownProjects.length > 0 && !knownProjects.includes(selectedExisting)) {
      setSelectedExisting(knownProjects[0]);
    }
  }, [knownProjects, selectedExisting]);

  useEffect(() => {
    const nextFiles = generateAfsimProjectFiles(project);
    setFilesMap(nextFiles);
    if (!nextFiles[selectedFile]) {
      setSelectedFile("main.txt");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  // Tool & fit keyboard shortcuts (1-5, F)
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if (ev.key === "1") setTool("select");
      else if (ev.key === "2" && activeAsset) setTool("place");
      else if (ev.key === "3" && selectedPlatIdx >= 0 && project.platforms[selectedPlatIdx]) setTool("waypoint");
      else if (ev.key === "4") setTool("zone_circle");
      else if (ev.key === "5") setTool("measure");
      else if (ev.key.toLowerCase() === "f" && project.platforms.length > 0) {
        const p = project.platforms[Math.max(0, selectedPlatIdx)] || project.platforms[0];
        setFocusTarget({
          lat: parseCoordDeg(p.lat),
          lon: parseCoordDeg(p.lon),
          seq: Date.now(),
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeAsset, selectedPlatIdx, project.platforms]);

  const libraryAssets = useMemo(
    () =>
      libraryItems
        .filter((it) => it.kind === "platform_type")
        .map(libraryItemToPlaceableAsset),
    [libraryItems]
  );

  const allAssets = useMemo(
    () => [...BUILTIN_AFSIM_ASSETS, ...libraryAssets],
    [libraryAssets]
  );

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    return allAssets.filter((a) => {
      if (assetCat === "library" && a.asset_id.startsWith("afsim.builtin::")) return false;
      if (assetCat !== "all" && assetCat !== "library" && a.category !== assetCat) return false;
      if (!q) return true;
      return (
        a.display_name.toLowerCase().includes(q) ||
        a.platform_type.toLowerCase().includes(q) ||
        a.role_tag.toLowerCase().includes(q) ||
        a.source.toLowerCase().includes(q)
      );
    });
  }, [allAssets, assetCat, assetSearch]);

  const behaviorOptions = useMemo(() => {
    const names = new Set<string>();
    for (const bt of project.behaviorTrees) names.add(bt.name);
    for (const f of behaviorLibrary) names.add(f.replace(/\.txt$/i, ""));
    return Array.from(names).sort();
  }, [project.behaviorTrees, behaviorLibrary]);

  function updateConfig(patch: Partial<AfsimProject["config"]>) {
    onChangeProject({
      ...project,
      config: { ...project.config, ...patch },
    });
  }

  function updatePlatform(idx: number, patch: Partial<AfsimPlatformDraft>, recordHistory = true) {
    onChangeProject(
      {
        ...project,
        platforms: project.platforms.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
      },
      recordHistory
    );
  }

  function updateZone(idx: number, patch: Partial<AfsimZoneDraft>) {
    onChangeProject({
      ...project,
      zones: (project.zones || []).map((z, i) => (i === idx ? { ...z, ...patch } : z)),
    });
  }

  function handlePlaceAsset(lat: number, lon: number) {
    if (!activeAsset) return;
    const seq = unitSeq;
    setUnitSeq((s) => s + 1);
    const draft = assetToPlatformDraft(activeAsset, placeSide, lat, lon, seq);
    const next = [...project.platforms, draft];
    onChangeProject({ ...project, platforms: next });
    onSelectPlatIdx(next.length - 1);
    setRightTab("platform");
    setStatusMsg(`已放置 ${draft.name} (${draft.lat}, ${draft.lon})`);
  }

  function handleMovePlatform(idx: number, lat: number, lon: number) {
    // Do not push per-pixel move to Undo history; mouseDown already saved checkpoint
    updatePlatform(idx, { lat: formatAfsimLat(lat), lon: formatAfsimLon(lon) }, false);
  }

  function handleMoveWaypoint(platIdx: number, wpIdx: number, lat: number, lon: number) {
    const plat = project.platforms[platIdx];
    if (!plat) return;
    const nextWps = plat.waypoints.map((w, j) =>
      j === wpIdx ? { ...w, lat: formatAfsimLat(lat), lon: formatAfsimLon(lon) } : w
    );
    updatePlatform(platIdx, { waypoints: nextWps }, false);
  }

  function handleAppendWaypoint(idx: number, lat: number, lon: number) {
    const plat = project.platforms[idx];
    if (!plat) return;
    const prevLat = plat.waypoints.length
      ? parseCoordDeg(plat.waypoints[plat.waypoints.length - 1].lat)
      : parseCoordDeg(plat.lat);
    const prevLon = plat.waypoints.length
      ? parseCoordDeg(plat.waypoints[plat.waypoints.length - 1].lon)
      : parseCoordDeg(plat.lon);
    const hdg = Math.round(bearingDeg(prevLat, prevLon, lat, lon));
    const wp: AfsimWaypoint = {
      lat: formatAfsimLat(lat),
      lon: formatAfsimLon(lon),
      alt: plat.alt,
      altRef: plat.altRef,
      speed: plat.speed,
    };
    updatePlatform(idx, {
      waypoints: [...plat.waypoints, wp],
      heading: plat.waypoints.length === 0 ? String(hdg) : plat.heading,
    });
    setStatusMsg(`已为 ${plat.name} 追加航路点 WP${plat.waypoints.length + 1}`);
  }

  function handleInsertWaypointMidpoint(platIdx: number, wpIdx: number) {
    const plat = project.platforms[platIdx];
    if (!plat || wpIdx < 0 || wpIdx >= plat.waypoints.length) return;
    const prevLat = wpIdx === 0 ? parseCoordDeg(plat.lat) : parseCoordDeg(plat.waypoints[wpIdx - 1].lat);
    const prevLon = wpIdx === 0 ? parseCoordDeg(plat.lon) : parseCoordDeg(plat.waypoints[wpIdx - 1].lon);
    const curLat = parseCoordDeg(plat.waypoints[wpIdx].lat);
    const curLon = parseCoordDeg(plat.waypoints[wpIdx].lon);
    const mid: AfsimWaypoint = {
      lat: formatAfsimLat((prevLat + curLat) / 2),
      lon: formatAfsimLon((prevLon + curLon) / 2),
      alt: plat.waypoints[wpIdx].alt,
      altRef: plat.waypoints[wpIdx].altRef,
      speed: plat.waypoints[wpIdx].speed,
    };
    const nextWps = [
      ...plat.waypoints.slice(0, wpIdx),
      mid,
      ...plat.waypoints.slice(wpIdx),
    ];
    updatePlatform(platIdx, { waypoints: nextWps });
    setStatusMsg(`已在 WP${wpIdx + 1} 前插入中点`);
  }

  function handleDeleteWaypoint(platIdx: number, wpIdx: number) {
    const plat = project.platforms[platIdx];
    if (!plat) return;
    updatePlatform(platIdx, {
      waypoints: plat.waypoints.filter((_, j) => j !== wpIdx),
    });
  }

  function handleReverseRoute(platIdx: number) {
    const cur = project.platforms[platIdx];
    if (!cur || cur.waypoints.length === 0) return;
    const allPts = [
      { lat: cur.lat, lon: cur.lon, alt: cur.alt, altRef: cur.altRef, speed: cur.speed },
      ...cur.waypoints,
    ].reverse();
    updatePlatform(platIdx, {
      lat: allPts[0].lat,
      lon: allPts[0].lon,
      waypoints: allPts.slice(1),
    });
    setStatusMsg(`已反转 ${cur.name} 航线`);
  }

  function handleDuplicatePlatform(platIdx: number) {
    const cur = project.platforms[platIdx];
    if (!cur) return;
    const seq = unitSeq;
    setUnitSeq((v) => v + 1);
    const dup: AfsimPlatformDraft = {
      ...cur,
      name: `${cur.name}_copy${seq}`,
      lat: formatAfsimLat(parseCoordDeg(cur.lat) + 0.08),
      waypoints: cur.waypoints.map((w) => ({ ...w })),
    };
    const next = [...project.platforms, dup];
    onChangeProject({ ...project, platforms: next });
    onSelectPlatIdx(next.length - 1);
  }

  function handleDeletePlatform(platIdx: number) {
    const next = project.platforms.filter((_, i) => i !== platIdx);
    onChangeProject({ ...project, platforms: next });
    onSelectPlatIdx(next.length > 0 ? Math.max(0, Math.min(platIdx, next.length - 1)) : -1);
  }

  function handleCreateFormation(platIdx: number, pattern: FormationPattern, count: number) {
    const lead = project.platforms[platIdx];
    if (!lead) return;
    const names = new Set(project.platforms.map((p) => p.name));
    const wingmen = generateFormationWingmen(lead, pattern, count, formationSpacingKm, names);
    const next = [...project.platforms, ...wingmen];
    onChangeProject({ ...project, platforms: next });
    setStatusMsg(`已为 ${lead.name} 生成 ${wingmen.length} 架编队僚机 (${pattern})`);
  }

  function handleCreateCircularZone(lat: number, lon: number, radiusKm: number) {
    const seq = (project.zones?.length || 0) + 1;
    const side = placeSide;
    const color = side === "red" ? "#f87171" : side === "neutral" ? "#a3e635" : "#38bdf8";
    const zone: AfsimZoneDraft = {
      name: `${side.toUpperCase()}_Zone_${seq}`,
      shape: "circular",
      side,
      color,
      centerLat: formatAfsimLat(lat),
      centerLon: formatAfsimLon(lon),
      radiusKm,
      points: [],
      minAlt: "0 m",
      maxAlt: "15000 m",
      altRef: "msl",
    };
    const nextZones = [...(project.zones || []), zone];
    onChangeProject({ ...project, zones: nextZones });
    setSelectedZoneIdx(nextZones.length - 1);
    setRightTab("zones");
    setStatusMsg(`已创建圆形区域 ${zone.name} (R=${radiusKm} km)`);
  }

  function handleCreatePolygonZone(points: { lat: string; lon: string }[]) {
    const seq = (project.zones?.length || 0) + 1;
    const side = placeSide;
    const color = side === "red" ? "#f87171" : side === "neutral" ? "#a3e635" : "#38bdf8";
    const avgLat = points.reduce((s, p) => s + parseCoordDeg(p.lat), 0) / points.length;
    const avgLon = points.reduce((s, p) => s + parseCoordDeg(p.lon), 0) / points.length;
    const zone: AfsimZoneDraft = {
      name: `${side.toUpperCase()}_PolyZone_${seq}`,
      shape: "polygonal",
      side,
      color,
      centerLat: formatAfsimLat(avgLat),
      centerLon: formatAfsimLon(avgLon),
      radiusKm: 50,
      points,
      minAlt: "0 m",
      maxAlt: "15000 m",
      altRef: "msl",
    };
    const nextZones = [...(project.zones || []), zone];
    onChangeProject({ ...project, zones: nextZones });
    setSelectedZoneIdx(nextZones.length - 1);
    setRightTab("zones");
    setStatusMsg(`已创建多边形区域 ${zone.name} (${points.length} 顶点)`);
  }

  async function handleLoadProject() {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式仅编辑内存工程；请在 Tauri 桌面端加载本地工程");
      return;
    }
    try {
      const loaded = await tauriInvoke<LoadedAfsimProject>("load_afsim_project", {
        projectName: selectedExisting,
      });
      const parsed = parseAfsimProjectFiles(loaded.files, loaded.project_name);
      onChangeProject(parsed, false);
      onChangeProjectDir(loaded.project_dir);
      setFilesMap(loaded.files);
      onSelectPlatIdx(parsed.platforms.length > 0 ? 0 : -1);
      setStatusMsg(`已载入多文件工程 ${loaded.project_name} (${Object.keys(loaded.files).length} 个 .txt)`);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleBrowseCustomOutputDir() {
    const dir = await pickFolder("选择默认保存/导出工程目录", customOutputDir || currentProjectDir || undefined);
    if (dir) setCustomOutputDir(dir);
  }

  async function handleBrowseExternalFilePath() {
    const dir = await pickFolder("选择要挂载到 file_path 的 AFSIM 目录");
    if (!dir) return;
    if (!project.config.externalFilePaths.includes(dir)) {
      updateConfig({ externalFilePaths: [...project.config.externalFilePaths, dir] });
      setStatusMsg(`已添加 file_path: ${dir}`);
    }
  }

  async function handleBrowseExternalIncludeTxt() {
    const file = await pickFile("选择要 include_once 的外部 AFSIM .txt 文件", "AFSIM 脚本 (*.txt)", "*.txt");
    if (!file) return;
    if (!project.config.externalIncludes.includes(file)) {
      updateConfig({ externalIncludes: [...project.config.externalIncludes, file] });
      setStatusMsg(`已添加 include_once: ${file}`);
    }
  }

  async function handleValidate() {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法调用 Rust WSF 校验器");
      return;
    }
    try {
      const res = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      setValidation(res);
      setStatusMsg(
        res.ok
          ? `WSF 校验通过 (${res.file_count} 文件 / ${res.platform_count} 平台 / ${res.route_count} 航线)`
          : `发现 ${res.errors.length} 个 WSF 校验错误`
      );
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleSaveModular() {
    if (!isTauriRuntime()) {
      const blob = new Blob([filesMap["main.txt"] || ""], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.config.projectName || "svarog"}_main.txt`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg("浏览器模式下已下载 main.txt 预览（完整多文件写入请使用 Tauri 桌面端）");
      return;
    }
    try {
      const res = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      setValidation(res);
      if (!res.ok) {
        setStatusMsg("保存已中止：请先修复 WSF 校验错误");
        setRightTab("files");
        return;
      }
      const resSave = await tauriInvoke<SaveProjectResult>("save_afsim_project", {
        projectName: project.config.projectName,
        files: filesMap,
        customDir: customOutputDir.trim() || currentProjectDir || null,
      });
      onChangeProjectDir(resSave.saved_dir);
      setStatusMsg(resSave.message);
      onRefreshProjects();
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  function handleApplySourceToMap() {
    const parsed = parseAfsimProjectFiles(filesMap, project.config.projectName);
    onChangeProject(parsed);
    onSelectPlatIdx(parsed.platforms.length > 0 ? 0 : -1);
    setStatusMsg("已从多文件 .txt 源码反向刷新地图与平台列表");
  }

  function applyBatchPatch(patchFn: (p: AfsimPlatformDraft) => AfsimPlatformDraft, label: string) {
    if (batchSelectedNames.size === 0) return;
    onChangeProject({
      ...project,
      platforms: project.platforms.map((p) => (batchSelectedNames.has(p.name) ? patchFn(p) : p)),
    });
    setStatusMsg(`已对 ${batchSelectedNames.size} 个平台执行：${label}`);
  }

  const curPlat = selectedPlatIdx >= 0 ? project.platforms[selectedPlatIdx] : undefined;
  const routeStats = useMemo(() => {
    if (!curPlat || curPlat.waypoints.length === 0) return { distKm: 0, etaStr: "0s" };
    let totalKm = 0;
    let totalSec = 0;
    let prevLat = parseCoordDeg(curPlat.lat);
    let prevLon = parseCoordDeg(curPlat.lon);
    for (const w of curPlat.waypoints) {
      const wLat = parseCoordDeg(w.lat);
      const wLon = parseCoordDeg(w.lon);
      const legKm = haversineKm(prevLat, prevLon, wLat, wLon);
      const spd = Math.max(1, parseSpeedMps(w.speed || curPlat.speed) || 240);
      totalKm += legKm;
      totalSec += (legKm * 1000) / spd;
      prevLat = wLat;
      prevLon = wLon;
    }
    return { distKm: totalKm, etaStr: formatDurationEta(totalSec) };
  }, [curPlat]);

  const fileNames = useMemo(() => {
    const keys = Object.keys(filesMap);
    return keys.sort((a, b) => (a === "main.txt" ? -1 : b === "main.txt" ? 1 : a.localeCompare(b)));
  }, [filesMap]);

  return (
    <div className="cmo-editor-shell">
      {/* 顶部工程工具栏 */}
      <div className="bt-toolbar">
        <button onClick={onMenuNew}>新建</button>
        <select value={selectedExisting} onChange={(e) => setSelectedExisting(e.target.value)}>
          {knownProjects.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        <button onClick={handleLoadProject}>加载内置工程</button>
        <button onClick={onMenuOpenDir}>打开目录...</button>
        <button onClick={onMenuImportTxt}>导入 .txt...</button>

        <button disabled={!canUndo} onClick={onUndo} title="撤销 (Ctrl+Z)">↶ 撤销</button>
        <button disabled={!canRedo} onClick={onRedo} title="重做 (Ctrl+Y)">↷ 重做</button>

        <label className="muted-txt">
          工程名：
          <input
            value={project.config.projectName}
            onChange={(e) => updateConfig({ projectName: e.target.value })}
            style={{ width: 130 }}
          />
        </label>

        <label className="muted-txt">
          模式：
          <select
            value={project.config.exportMode}
            onChange={(e) => updateConfig({ exportMode: e.target.value as ExportMode })}
          >
            <option value="standalone_modular">独立模块化</option>
            <option value="external_library">外部库引用</option>
          </select>
        </label>

        <label className="muted-txt"><input type="checkbox" checked={showRadar} onChange={(e) => setShowRadar(e.target.checked)} /> 雷达</label>
        <label className="muted-txt"><input type="checkbox" checked={showWeaponRange} onChange={(e) => setShowWeaponRange(e.target.checked)} /> 射程</label>
        <label className="muted-txt"><input type="checkbox" checked={showC2} onChange={(e) => setShowC2(e.target.checked)} /> C2</label>
        <label className="muted-txt"><input type="checkbox" checked={showZones} onChange={(e) => setShowZones(e.target.checked)} /> 区域</label>

        <span style={{ marginLeft: "auto" }} />
        <button onClick={handleValidate}>WSF 校验</button>
        <button onClick={handleSaveModular}>保存</button>
        <button className="btn-primary" onClick={onMenuExportDir}>导出到目录...</button>
        <button onClick={onLaunchWarlock} title="保存当前工程并启动 AFSIM Warlock 进行实时可视化模拟">Warlock 模拟</button>
        <button onClick={onOpenRunner}>运行 →</button>
      </div>

      <div className="cmo-editor-flex">
        {!layout.showLeft && (
          <button
            className="collapse-restore-left"
            onClick={() => onChangeLayout({ ...layout, showLeft: true })}
            title="展开左侧装备资产面板"
          >
            » 装备库
          </button>
        )}
        {!layout.showRight && (
          <button
            className="collapse-restore-right"
            onClick={() => onChangeLayout({ ...layout, showRight: true })}
            title="展开右侧属性检查器"
          >
            « 属性面板
          </button>
        )}

        {/* 左栏：AFSIM 资产面板 */}
        {layout.showLeft && (
          <>
            <div className="cmo-palette" style={{ width: layout.leftWidth }}>
              <div className="panel-head-row">
                <b style={{ fontSize: 12 }}>AFSIM 装备库</b>
                <button
                  className="panel-collapse-btn"
                  onClick={() => onChangeLayout({ ...layout, showLeft: false })}
                  title="折叠左侧装备库"
                >
                  «
                </button>
              </div>
              <div className="editor-row" style={{ marginBottom: 8 }}>
            <button
              className={`side-pill blue ${placeSide === "blue" ? "active" : ""}`}
              style={{ flex: 1 }}
              onClick={() => setPlaceSide("blue")}
            >
              蓝方 (blue)
            </button>
            <button
              className={`side-pill red ${placeSide === "red" ? "active" : ""}`}
              style={{ flex: 1 }}
              onClick={() => setPlaceSide("red")}
            >
              红方 (red)
            </button>
            <button
              className={`side-pill neutral ${placeSide === "neutral" ? "active" : ""}`}
              onClick={() => setPlaceSide("neutral")}
            >
              中立
            </button>
          </div>

          <input
            placeholder="搜索 platform_type / 型号..."
            value={assetSearch}
            onChange={(e) => setAssetSearch(e.target.value)}
            style={{ width: "100%", marginBottom: 6 }}
          />

          <div className="cat-pills">
            {([
              ["all", "全部"],
              ["air", "空域"],
              ["support", "预警/加油"],
              ["sea", "水面"],
              ["sub", "潜艇"],
              ["land", "防空/基地"],
              ["library", `外部库(${libraryAssets.length})`],
            ] as const).map(([cat, label]) => (
              <button
                key={cat}
                className={assetCat === cat ? "tool-active" : ""}
                onClick={() => setAssetCat(cat)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="asset-list">
            {filteredAssets.map((a) => {
              const isSelected = activeAsset?.asset_id === a.asset_id && tool === "place";
              return (
                <div
                  key={a.asset_id}
                  className={`asset-card ${isSelected ? "selected" : ""}`}
                  onClick={() => {
                    setActiveAsset(a);
                    setTool("place");
                  }}
                >
                  <div className="editor-row" style={{ justifyContent: "space-between" }}>
                    <b style={{ fontSize: 12 }}>{a.display_name}</b>
                    <span className={a.asset_id.startsWith("lib::") ? "badge-amber" : "badge-ok"}>
                      {a.domain}
                    </span>
                  </div>
                  <div className="muted-txt mono">{a.platform_type}</div>
                  <div className="muted-txt" style={{ fontSize: 10 }}>
                    {a.role_tag} · {a.source}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, leftWidth: prev.leftWidth + dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT.leftWidth }))}
            />
          </>
        )}

        {/* 中栏：2D 地图主画布 + 底部平台快选条 */}
        <div className="cmo-map-col">
          {!layout.showBottom && (
            <button
              className="collapse-restore-bottom"
              onClick={() => onChangeLayout({ ...layout, showBottom: true })}
            >
              ▲ 兵力条
            </button>
          )}
          <SvarogMap2D
            platforms={project.platforms}
            zones={project.zones || []}
            selectedIdx={selectedPlatIdx}
            selectedZoneIdx={selectedZoneIdx}
            tool={tool}
            basemap={basemap}
            activeAsset={activeAsset}
            placeSide={placeSide}
            showRadar={showRadar}
            showWeaponRange={showWeaponRange}
            showCommandChain={showC2}
            showZones={showZones}
            focusTarget={focusTarget}
            onSelectPlatform={(i) => {
              onSelectPlatIdx(i);
              setRightTab("platform");
            }}
            onSelectZone={(zi) => {
              setSelectedZoneIdx(zi);
              setRightTab("zones");
            }}
            onDragStartCheckpoint={onDragStartCheckpoint}
            onMovePlatform={handleMovePlatform}
            onMoveWaypoint={handleMoveWaypoint}
            onPlaceAsset={handlePlaceAsset}
            onAppendWaypoint={handleAppendWaypoint}
            onInsertWaypointMidpoint={handleInsertWaypointMidpoint}
            onDeleteWaypoint={handleDeleteWaypoint}
            onReverseRoute={handleReverseRoute}
            onToggleLoopRoute={(idx) => {
              const p = project.platforms[idx];
              if (p) updatePlatform(idx, { loopRoute: !p.loopRoute });
            }}
            onClearRoute={(idx) => updatePlatform(idx, { waypoints: [], loopRoute: false })}
            onDuplicatePlatform={handleDuplicatePlatform}
            onDeletePlatform={handleDeletePlatform}
            onCreateFormation={handleCreateFormation}
            onCreateCircularZone={handleCreateCircularZone}
            onCreatePolygonZone={handleCreatePolygonZone}
            onChangeTool={setTool}
            onChangeBasemap={setBasemap}
          />
          {layout.showBottom && (
            <>
              <SplitHandle
                orientation="horizontal"
                onDrag={(dy) => onChangeLayout((prev) => ({ ...prev, bottomHeight: prev.bottomHeight - dy }))}
                onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, bottomHeight: DEFAULT_LAYOUT.bottomHeight }))}
              />
              <div className="cmo-unit-strip" style={{ height: layout.bottomHeight }}>
                <button
                  className="panel-collapse-btn"
                  onClick={() => onChangeLayout({ ...layout, showBottom: false })}
                  title="折叠底部兵力条"
                >
                  ▼
                </button>
                {project.platforms.map((p, idx) => (
                  <button
                    key={`${p.name}-${idx}`}
                    className={`strip-chip ${p.side} ${idx === selectedPlatIdx ? "selected" : ""}`}
                    onClick={() => {
                      onSelectPlatIdx(idx);
                      setFocusTarget({ lat: parseCoordDeg(p.lat), lon: parseCoordDeg(p.lon), seq: Date.now() });
                      setRightTab("platform");
                    }}
                  >
                    {p.name} ({p.waypoints.length} WP)
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* 右栏：平台与航线 / 编成OOB / 区域Zone / 工程配置 / 脚本 / 多文件 .txt */}
        {layout.showRight && (
          <>
            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, rightWidth: prev.rightWidth - dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, rightWidth: DEFAULT_LAYOUT.rightWidth }))}
            />
            <div className="cmo-inspector" style={{ width: layout.rightWidth }}>
              <div className="panel-head-row">
                <b style={{ fontSize: 12 }}>属性与源码检查器</b>
                <button
                  className="panel-collapse-btn"
                  onClick={() => onChangeLayout({ ...layout, showRight: false })}
                  title="折叠右侧检查器"
                >
                  »
                </button>
              </div>
          <div className="editor-subtabs">
            <button className={rightTab === "platform" ? "active" : ""} onClick={() => setRightTab("platform")}>
              平台
            </button>
            <button className={rightTab === "oob" ? "active" : ""} onClick={() => setRightTab("oob")}>
              编成 ({project.platforms.length})
            </button>
            <button className={rightTab === "zones" ? "active" : ""} onClick={() => setRightTab("zones")}>
              区域 ({(project.zones || []).length})
            </button>
            <button className={rightTab === "project" ? "active" : ""} onClick={() => setRightTab("project")}>
              工程
            </button>
            <button className={rightTab === "scripts" ? "active" : ""} onClick={() => setRightTab("scripts")}>
              脚本 ({project.scripts.length})
            </button>
            <button className={rightTab === "files" ? "active" : ""} onClick={() => setRightTab("files")}>
              .txt ({fileNames.length})
            </button>
          </div>
          {statusMsg && <div className="muted-txt" style={{ marginBottom: 6 }}>{statusMsg}</div>}

          {rightTab === "platform" && curPlat && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <b style={{ color: curPlat.side === "blue" ? "var(--blue)" : curPlat.side === "red" ? "var(--red)" : "var(--neutral)" }}>
                  {curPlat.name}
                </b>
                <div className="editor-row">
                  <button
                    onClick={() =>
                      setFocusTarget({
                        lat: parseCoordDeg(curPlat.lat),
                        lon: parseCoordDeg(curPlat.lon),
                        seq: Date.now(),
                      })
                    }
                  >
                    定位
                  </button>
                  <button onClick={() => handleDuplicatePlatform(selectedPlatIdx)}>复制</button>
                  <button onClick={() => handleDeletePlatform(selectedPlatIdx)}>删除</button>
                </div>
              </div>

              {/* 战术编队生成器 */}
              <div className="panel-card" style={{ padding: 7, marginBottom: 6 }}>
                <div className="editor-row" style={{ justifyContent: "space-between" }}>
                  <span className="muted-txt">编队生成（间距 {formationSpacingKm} km）：</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={formationSpacingKm}
                    onChange={(e) => setFormationSpacingKm(Math.max(1, Number(e.target.value) || 4))}
                    style={{ width: 52 }}
                  />
                  <select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      const [pat, cntStr] = val.split(":");
                      handleCreateFormation(selectedPlatIdx, pat as FormationPattern, Number(cntStr));
                    }}
                  >
                    <option value="">+ 生成编队僚机...</option>
                    <option value="pair:1">双机长僚机 (Pair +1)</option>
                    <option value="wedge:3">四机楔形编队 (Wedge +3)</option>
                    <option value="echelon_right:3">四机右梯队 (Echelon +3)</option>
                    <option value="line_abreast:3">四机横队 (Line +3)</option>
                  </select>
                </div>
              </div>

              <div className="editor-form">
                <label>平台名称 (name)<input value={curPlat.name} onChange={(e) => updatePlatform(selectedPlatIdx, { name: e.target.value })} /></label>
                <label>platform_type<input value={curPlat.platformType} onChange={(e) => updatePlatform(selectedPlatIdx, { platformType: e.target.value })} /></label>
                <label>
                  阵营 (side)
                  <select value={curPlat.side} onChange={(e) => updatePlatform(selectedPlatIdx, { side: e.target.value as SideType })}>
                    <option value="blue">blue</option>
                    <option value="red">red</option>
                    <option value="neutral">neutral</option>
                  </select>
                </label>
                <label>
                  空域类型 (spatial_domain)
                  <select value={curPlat.domain} onChange={(e) => updatePlatform(selectedPlatIdx, { domain: e.target.value as SpatialDomain })}>
                    {DOMAIN_OPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </label>
                <label>图标 (icon)<input value={curPlat.icon} onChange={(e) => updatePlatform(selectedPlatIdx, { icon: e.target.value })} /></label>
                <label>
                  图元分类 (kind)
                  <select value={curPlat.kind} onChange={(e) => updatePlatform(selectedPlatIdx, { kind: e.target.value })}>
                    {KIND_OPTIONS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </label>
                <label>纬度 (lat)<input value={curPlat.lat} onChange={(e) => updatePlatform(selectedPlatIdx, { lat: e.target.value })} /></label>
                <label>经度 (lon)<input value={curPlat.lon} onChange={(e) => updatePlatform(selectedPlatIdx, { lon: e.target.value })} /></label>
                <label>高度 (altitude)<input value={curPlat.alt} onChange={(e) => updatePlatform(selectedPlatIdx, { alt: e.target.value })} /></label>
                <label>
                  高度基准
                  <select value={curPlat.altRef} onChange={(e) => updatePlatform(selectedPlatIdx, { altRef: e.target.value as "msl" | "agl" })}>
                    <option value="msl">msl (海拔)</option>
                    <option value="agl">agl (离地)</option>
                  </select>
                </label>
                <label>速度 (speed)<input value={curPlat.speed} onChange={(e) => updatePlatform(selectedPlatIdx, { speed: e.target.value })} /></label>
                <label>航向 (heading deg)<input value={curPlat.heading} onChange={(e) => updatePlatform(selectedPlatIdx, { heading: e.target.value })} /></label>
                <label>
                  指挥官 (commander)
                  <select value={curPlat.commander} onChange={(e) => updatePlatform(selectedPlatIdx, { commander: e.target.value })}>
                    <option value="">(无 / SELF)</option>
                    {project.platforms
                      .filter((p) => p.name !== curPlat.name)
                      .map((p) => (
                        <option key={p.name} value={p.name}>{p.name}</option>
                      ))}
                  </select>
                </label>
                <label>通信网络 (comm)<input value={curPlat.commNet} onChange={(e) => updatePlatform(selectedPlatIdx, { commNet: e.target.value })} /></label>
                <label>雷达类型<input value={curPlat.radarType} onChange={(e) => updatePlatform(selectedPlatIdx, { radarType: e.target.value })} /></label>
                <label>雷达探测距离<input value={curPlat.radarRange} onChange={(e) => updatePlatform(selectedPlatIdx, { radarRange: e.target.value })} /></label>
                <label>武器类型<input value={curPlat.weaponType} onChange={(e) => updatePlatform(selectedPlatIdx, { weaponType: e.target.value })} /></label>
                <label>备弹量<input type="number" value={curPlat.weaponQty} onChange={(e) => updatePlatform(selectedPlatIdx, { weaponQty: Number(e.target.value) || 0 })} /></label>
                <label style={{ gridColumn: "1 / -1" }}>
                  行为树处理器 (behavior_tree)
                  <select value={curPlat.behaviorTree} onChange={(e) => updatePlatform(selectedPlatIdx, { behaviorTree: e.target.value })}>
                    <option value="">(不挂载行为树)</option>
                    {behaviorOptions.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </label>
                <div className="editor-checks">
                  <label>
                    <input
                      type="checkbox"
                      checked={curPlat.radarEnabled}
                      onChange={(e) => updatePlatform(selectedPlatIdx, { radarEnabled: e.target.checked })}
                    />
                    开启主雷达
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={curPlat.loopRoute}
                      onChange={(e) => updatePlatform(selectedPlatIdx, { loopRoute: e.target.checked })}
                    />
                    闭环巡逻 (goto START)
                  </label>
                </div>
              </div>

              {/* 多航路点编辑区 */}
              <div className="panel-card" style={{ marginTop: 10, padding: 8 }}>
                <div className="editor-row" style={{ justifyContent: "space-between" }}>
                  <b style={{ fontSize: 12 }}>
                    Route ({curPlat.waypoints.length} WP · {routeStats.distKm.toFixed(1)} km · {routeStats.etaStr})
                  </b>
                  <div className="editor-row">
                    <select
                      value={curPlat.endOfPath}
                      onChange={(e) =>
                        updatePlatform(selectedPlatIdx, {
                          endOfPath: e.target.value as "extrapolate" | "stop" | "remove",
                        })
                      }
                      title="end_of_path 策略"
                    >
                      <option value="extrapolate">extrapolate</option>
                      <option value="stop">stop</option>
                      <option value="remove">remove</option>
                    </select>
                    {curPlat.waypoints.length > 0 && (
                      <button onClick={() => handleReverseRoute(selectedPlatIdx)}>反转</button>
                    )}
                    <button
                      onClick={() =>
                        updatePlatform(selectedPlatIdx, {
                          waypoints: [
                            ...curPlat.waypoints,
                            {
                              lat: formatAfsimLat(parseCoordDeg(curPlat.lat) + 0.15),
                              lon: formatAfsimLon(parseCoordDeg(curPlat.lon) + 0.25),
                              alt: curPlat.alt,
                              altRef: curPlat.altRef,
                              speed: curPlat.speed,
                            },
                          ],
                        })
                      }
                    >
                      + 航点
                    </button>
                    {curPlat.waypoints.length > 0 && (
                      <button onClick={() => updatePlatform(selectedPlatIdx, { waypoints: [], loopRoute: false })}>清空</button>
                    )}
                  </div>
                </div>
                {curPlat.waypoints.length === 0 && (
                  <div className="muted-txt" style={{ marginTop: 4 }}>
                    按住 Shift 点击地图或在工具栏选「航路点 (3)」绘制多段航线。
                  </div>
                )}
                {curPlat.waypoints.map((w, wi) => (
                  <div key={wi} className="wp-card">
                    <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                      <span className="mono">WP{wi + 1}</span>
                      <div className="editor-row">
                        <button
                          disabled={wi === 0}
                          onClick={() => {
                            const arr = [...curPlat.waypoints];
                            [arr[wi - 1], arr[wi]] = [arr[wi], arr[wi - 1]];
                            updatePlatform(selectedPlatIdx, { waypoints: arr });
                          }}
                        >
                          ↑
                        </button>
                        <button
                          disabled={wi === curPlat.waypoints.length - 1}
                          onClick={() => {
                            const arr = [...curPlat.waypoints];
                            [arr[wi + 1], arr[wi]] = [arr[wi], arr[wi + 1]];
                            updatePlatform(selectedPlatIdx, { waypoints: arr });
                          }}
                        >
                          ↓
                        </button>
                        <button onClick={() => handleInsertWaypointMidpoint(selectedPlatIdx, wi)}>+中点</button>
                        <button onClick={() => handleDeleteWaypoint(selectedPlatIdx, wi)}>删</button>
                      </div>
                    </div>
                    <div className="editor-form" style={{ marginTop: 2 }}>
                      <label>
                        纬度
                        <input
                          value={w.lat}
                          onChange={(e) =>
                            updatePlatform(selectedPlatIdx, {
                              waypoints: curPlat.waypoints.map((x, j) => (j === wi ? { ...x, lat: e.target.value } : x)),
                            })
                          }
                        />
                      </label>
                      <label>
                        经度
                        <input
                          value={w.lon}
                          onChange={(e) =>
                            updatePlatform(selectedPlatIdx, {
                              waypoints: curPlat.waypoints.map((x, j) => (j === wi ? { ...x, lon: e.target.value } : x)),
                            })
                          }
                        />
                      </label>
                      <label>
                        高度
                        <input
                          value={w.alt}
                          onChange={(e) =>
                            updatePlatform(selectedPlatIdx, {
                              waypoints: curPlat.waypoints.map((x, j) => (j === wi ? { ...x, alt: e.target.value } : x)),
                            })
                          }
                        />
                      </label>
                      <label>
                        速度
                        <input
                          value={w.speed}
                          onChange={(e) =>
                            updatePlatform(selectedPlatIdx, {
                              waypoints: curPlat.waypoints.map((x, j) => (j === wi ? { ...x, speed: e.target.value } : x)),
                            })
                          }
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="editor-kv" style={{ marginTop: 8 }}>
                <label>
                  平台原始 WSF 透传行 (rawLines)
                  <textarea
                    rows={3}
                    className="mono"
                    value={curPlat.rawLines}
                    onChange={(e) => updatePlatform(selectedPlatIdx, { rawLines: e.target.value })}
                    placeholder="例如: aux_data\n   string tag = &quot;alpha&quot;\nend_aux_data"
                  />
                </label>
              </div>
            </div>
          )}

          {rightTab === "platform" && !curPlat && (
            <div className="muted-txt" style={{ padding: 12 }}>
              当前暂无选中平台。请在左侧点击装备模板，并在地图上点击放置，或按 Ctrl+O 打开已有工程。
            </div>
          )}

          {/* 编成 OOB 与批量操作 */}
          {rightTab === "oob" && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              <div className="batch-bar">
                <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <b>批量编辑 ({batchSelectedNames.size} 已选)</b>
                  <div className="editor-row">
                    <button onClick={() => setBatchSelectedNames(new Set(project.platforms.map((p) => p.name)))}>
                      全选
                    </button>
                    <button onClick={() => setBatchSelectedNames(new Set())}>清空</button>
                  </div>
                </div>
                <div className="editor-row" style={{ marginBottom: 5 }}>
                  <button disabled={batchSelectedNames.size === 0} onClick={() => applyBatchPatch((p) => ({ ...p, radarEnabled: true }), "开启雷达")}>
                    批量开雷达
                  </button>
                  <button disabled={batchSelectedNames.size === 0} onClick={() => applyBatchPatch((p) => ({ ...p, radarEnabled: false }), "雷达静默")}>
                    批量静默
                  </button>
                  <button
                    disabled={batchSelectedNames.size === 0}
                    style={{ color: "var(--red)" }}
                    onClick={() => {
                      const next = project.platforms.filter((p) => !batchSelectedNames.has(p.name));
                      onChangeProject({ ...project, platforms: next });
                      setBatchSelectedNames(new Set());
                      onSelectPlatIdx(next.length > 0 ? 0 : -1);
                    }}
                  >
                    批量删除
                  </button>
                </div>
                <div className="editor-form" style={{ marginTop: 4 }}>
                  <label>
                    批量设指挥官
                    <div className="editor-row">
                      <select style={{ flex: 1 }} value={batchCommander} onChange={(e) => setBatchCommander(e.target.value)}>
                        <option value="">(清空)</option>
                        {project.platforms.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                      </select>
                      <button disabled={batchSelectedNames.size === 0} onClick={() => applyBatchPatch((p) => ({ ...p, commander: p.name === batchCommander ? "" : batchCommander }), `指派指挥官 ${batchCommander || "无"}`)}>
                        应用
                      </button>
                    </div>
                  </label>
                  <label>
                    批量指派行为树
                    <div className="editor-row">
                      <select style={{ flex: 1 }} value={batchBehavior} onChange={(e) => setBatchBehavior(e.target.value)}>
                        <option value="">(无)</option>
                        {behaviorOptions.map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                      <button disabled={batchSelectedNames.size === 0} onClick={() => applyBatchPatch((p) => ({ ...p, behaviorTree: batchBehavior }), `挂载行为树 ${batchBehavior || "无"}`)}>
                        应用
                      </button>
                    </div>
                  </label>
                  <label style={{ gridColumn: "1 / -1" }}>
                    批量设定高度 (如 9000 m)
                    <div className="editor-row">
                      <input style={{ flex: 1 }} value={batchAlt} onChange={(e) => setBatchAlt(e.target.value)} placeholder="9000 m" />
                      <button disabled={batchSelectedNames.size === 0 || !batchAlt.trim()} onClick={() => applyBatchPatch((p) => ({ ...p, alt: batchAlt.trim() }), `高度设为 ${batchAlt.trim()}`)}>
                        应用高度
                      </button>
                    </div>
                  </label>
                </div>
              </div>

              {(["blue", "red", "neutral"] as const).map((side) => {
                const list = project.platforms
                  .map((p, idx) => ({ p, idx }))
                  .filter(({ p }) => p.side === side);
                if (list.length === 0) return null;
                return (
                  <div key={side} className="oob-group">
                    <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                      <b style={{ color: side === "blue" ? "var(--blue)" : side === "red" ? "var(--red)" : "var(--neutral)" }}>
                        {side.toUpperCase()} ({list.length})
                      </b>
                      <button
                        onClick={() => {
                          const next = new Set(batchSelectedNames);
                          list.forEach(({ p }) => next.add(p.name));
                          setBatchSelectedNames(next);
                        }}
                      >
                        全选本方
                      </button>
                    </div>
                    {list.map(({ p, idx }) => (
                      <div
                        key={`${p.name}-${idx}`}
                        className={`oob-row ${idx === selectedPlatIdx ? "selected" : ""}`}
                        onClick={() => {
                          onSelectPlatIdx(idx);
                          setFocusTarget({ lat: parseCoordDeg(p.lat), lon: parseCoordDeg(p.lon), seq: Date.now() });
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={batchSelectedNames.has(p.name)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(batchSelectedNames);
                            if (e.target.checked) next.add(p.name);
                            else next.delete(p.name);
                            setBatchSelectedNames(next);
                          }}
                        />
                        <span className="mono" style={{ flex: 1, fontSize: 11 }}>{p.name}</span>
                        <span className="muted-txt" style={{ fontSize: 10 }}>
                          {p.commander ? `→${p.commander}` : p.platformType}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {/* 战术区域 Zone 管理 */}
          {rightTab === "zones" && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              <div className="editor-row" style={{ marginBottom: 8 }}>
                <button onClick={() => setTool("zone_circle")}>+ 地图绘制圆形区</button>
                <button onClick={() => setTool("zone_poly")}>+ 地图绘制多边形区</button>
                <button onClick={() => handleCreateCircularZone(24.35, 119.35, 45)}>+ 默认圆形区</button>
              </div>
              {(project.zones || []).length === 0 && (
                <div className="muted-txt">
                  暂无战术区域。点击上方「+ 地图绘制圆形区」或右键空白地图创建，导出时将生成 zones/zones.txt。
                </div>
              )}
              {(project.zones || []).map((z, zi) => (
                <div
                  key={`${z.name}-${zi}`}
                  className={`zone-card ${zi === selectedZoneIdx ? "selected" : ""}`}
                  onClick={() => setSelectedZoneIdx(zi)}
                >
                  <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                    <b className="mono" style={{ color: z.color }}>{z.name}</b>
                    <div className="editor-row">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setFocusTarget({
                            lat: parseCoordDeg(z.centerLat),
                            lon: parseCoordDeg(z.centerLon),
                            seq: Date.now(),
                          });
                        }}
                      >
                        定位
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeProject({
                            ...project,
                            zones: (project.zones || []).filter((_, j) => j !== zi),
                          });
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                  <div className="editor-form" style={{ marginTop: 2 }}>
                    <label>区域名<input value={z.name} onChange={(e) => updateZone(zi, { name: e.target.value })} /></label>
                    <label>
                      阵营
                      <select
                        value={z.side}
                        onChange={(e) => {
                          const s = e.target.value as SideType;
                          updateZone(zi, {
                            side: s,
                            color: s === "red" ? "#f87171" : s === "neutral" ? "#a3e635" : "#38bdf8",
                          });
                        }}
                      >
                        <option value="blue">blue</option>
                        <option value="red">red</option>
                        <option value="neutral">neutral</option>
                      </select>
                    </label>
                    {z.shape === "circular" ? (
                      <>
                        <label>圆心纬度<input value={z.centerLat} onChange={(e) => updateZone(zi, { centerLat: e.target.value })} /></label>
                        <label>圆心经度<input value={z.centerLon} onChange={(e) => updateZone(zi, { centerLon: e.target.value })} /></label>
                        <label>半径 (km)<input type="number" min={1} value={z.radiusKm} onChange={(e) => updateZone(zi, { radiusKm: Math.max(1, Number(e.target.value) || 10) })} /></label>
                      </>
                    ) : (
                      <div className="muted-txt" style={{ gridColumn: "1 / -1" }}>
                        多边形顶点: {z.points.length} 个
                      </div>
                    )}
                    <label>最低高度<input value={z.minAlt} onChange={(e) => updateZone(zi, { minAlt: e.target.value })} /></label>
                    <label>最高高度<input value={z.maxAlt} onChange={(e) => updateZone(zi, { maxAlt: e.target.value })} /></label>
                  </div>
                </div>
              ))}
            </div>
          )}

          {rightTab === "project" && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              <div className="editor-form">
                <label>开始日期 (start_date)<input value={project.config.startDate} onChange={(e) => updateConfig({ startDate: e.target.value })} /></label>
                <label>开始时间 (start_time)<input value={project.config.startTime} onChange={(e) => updateConfig({ startTime: e.target.value })} /></label>
                <label>结束时间 (end_time)<input value={project.config.endTime} onChange={(e) => updateConfig({ endTime: e.target.value })} /></label>
                <label>随机种子 (random_seed)<input type="number" value={project.config.randomSeed} onChange={(e) => updateConfig({ randomSeed: Number(e.target.value) || 42 })} /></label>
                <label style={{ gridColumn: "1 / -1" }}>
                  自定义导出根目录 (留空则使用当前工程目录或 Svarog/projects/&lt;工程名&gt;/)
                  <div className="editor-row" style={{ marginTop: 2 }}>
                    <input
                      style={{ flex: 1 }}
                      value={customOutputDir}
                      onChange={(e) => setCustomOutputDir(e.target.value)}
                      placeholder={currentProjectDir || "例如: D:\\AFSIM_Scenarios"}
                    />
                    <button onClick={() => void handleBrowseCustomOutputDir()}>浏览目录...</button>
                  </div>
                </label>
                <div className="editor-checks">
                  <label>
                    <input type="checkbox" checked={project.config.enableEventPipe} onChange={(e) => updateConfig({ enableEventPipe: e.target.checked })} />
                    输出 Mystic 回放 (event_pipe .aer)
                  </label>
                  <label>
                    <input type="checkbox" checked={project.config.enableEventOutput} onChange={(e) => updateConfig({ enableEventOutput: e.target.checked })} />
                    输出事件日志 (event_output .evt)
                  </label>
                </div>
                {project.config.enableEventPipe && (
                  <label style={{ gridColumn: "1 / -1" }}>
                    event_pipe 文件路径
                    <input value={project.config.eventPipeFile} onChange={(e) => updateConfig({ eventPipeFile: e.target.value })} />
                  </label>
                )}
                {project.config.enableEventOutput && (
                  <label style={{ gridColumn: "1 / -1" }}>
                    event_output 文件路径
                    <input value={project.config.eventOutputFile} onChange={(e) => updateConfig({ eventOutputFile: e.target.value })} />
                  </label>
                )}
              </div>

              <div className="editor-kv" style={{ marginTop: 10 }}>
                <label>
                  <div className="editor-row" style={{ justifyContent: "space-between" }}>
                    <span>外部 file_path 目录列表（每行一个）</span>
                    <button onClick={() => void handleBrowseExternalFilePath()}>+ 浏览添加目录...</button>
                  </div>
                  <textarea
                    rows={3}
                    className="mono"
                    value={project.config.externalFilePaths.join("\n")}
                    onChange={(e) =>
                      updateConfig({
                        externalFilePaths: e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                      })
                    }
                    placeholder="例如: ../afsim_common_types"
                  />
                </label>
                <label>
                  <div className="editor-row" style={{ justifyContent: "space-between" }}>
                    <span>外部 include_once 文件列表（每行一个）</span>
                    <button onClick={() => void handleBrowseExternalIncludeTxt()}>+ 浏览添加 .txt 文件...</button>
                  </div>
                  <textarea
                    rows={3}
                    className="mono"
                    value={project.config.externalIncludes.join("\n")}
                    onChange={(e) =>
                      updateConfig({
                        externalIncludes: e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                      })
                    }
                    placeholder="例如: platforms/f16c_block52.txt"
                  />
                </label>
              </div>
            </div>
          )}

          {rightTab === "scripts" && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              <div className="panel-card" style={{ marginBottom: 8, padding: 8 }}>
                <div className="editor-row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <b style={{ fontSize: 12 }}>可视化触发器流 (Triggers)</b>
                    <div className="muted-txt">
                      触发源: {(project.triggerGraph?.nodes || []).filter((n) => n.category === "trigger").length} 条 · 总节点: {(project.triggerGraph?.nodes || []).length}
                    </div>
                  </div>
                  <button className="btn-primary" onClick={onOpenTriggers}>
                    打开可视化触发器画布 →
                  </button>
                </div>
              </div>

              <div className="editor-row" style={{ marginBottom: 8 }}>
                <button
                  onClick={() =>
                    onChangeProject({
                      ...project,
                      scripts: [
                        ...project.scripts,
                        {
                          id: `scr_${Date.now()}`,
                          mode: "at_time",
                          timeExpr: "30 sec",
                          timeMode: "absolute",
                          observerEvent: "WEAPON_FIRED",
                          title: "新建定时脚本",
                          body: 'writeln("Svarog trigger at ", TIME_NOW);',
                        },
                      ],
                    })
                  }
                >
                  + 定时 execute
                </button>
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = WSF_SCRIPT_TEMPLATES.find((t) => t.label === e.target.value);
                    if (!tpl) return;
                    onChangeProject({
                      ...project,
                      scripts: [
                        ...project.scripts,
                        {
                          id: `scr_${Date.now()}`,
                          mode: "at_time",
                          timeExpr: "20 sec",
                          timeMode: "absolute",
                          observerEvent: "WEAPON_FIRED",
                          title: tpl.title,
                          body: tpl.body,
                        },
                      ],
                    });
                  }}
                >
                  <option value="">插入 AFSIM WSF 模板...</option>
                  {WSF_SCRIPT_TEMPLATES.map((t) => (
                    <option key={t.label} value={t.label}>{t.label}</option>
                  ))}
                </select>
              </div>

              {project.scripts.map((s, idx) => (
                <div key={s.id} className="panel-card" style={{ marginBottom: 8, padding: 8 }}>
                  <div className="editor-form" style={{ marginTop: 0 }}>
                    <label>
                      模式
                      <select
                        value={s.mode}
                        onChange={(e) =>
                          onChangeProject({
                            ...project,
                            scripts: project.scripts.map((x, j) =>
                              j === idx ? { ...x, mode: e.target.value as "at_time" | "observer" | "raw" } : x
                            ),
                          })
                        }
                      >
                        <option value="at_time">execute at_time</option>
                        <option value="observer">observer 事件</option>
                        <option value="raw">原始 WSF 块</option>
                      </select>
                    </label>
                    <label>
                      备注标题
                      <input
                        value={s.title}
                        onChange={(e) =>
                          onChangeProject({
                            ...project,
                            scripts: project.scripts.map((x, j) => (j === idx ? { ...x, title: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    {s.mode === "at_time" && (
                      <>
                        <label>
                          触发时刻
                          <input
                            value={s.timeExpr}
                            onChange={(e) =>
                              onChangeProject({
                                ...project,
                                scripts: project.scripts.map((x, j) =>
                                  j === idx ? { ...x, timeExpr: e.target.value } : x
                                ),
                              })
                            }
                          />
                        </label>
                        <label>
                          时间基准
                          <select
                            value={s.timeMode}
                            onChange={(e) =>
                              onChangeProject({
                                ...project,
                                scripts: project.scripts.map((x, j) =>
                                  j === idx ? { ...x, timeMode: e.target.value as "absolute" | "relative" } : x
                                ),
                              })
                            }
                          >
                            <option value="absolute">absolute</option>
                            <option value="relative">relative</option>
                          </select>
                        </label>
                      </>
                    )}
                    {s.mode === "observer" && (
                      <label style={{ gridColumn: "1 / -1" }}>
                        监听事件名
                        <input
                          value={s.observerEvent}
                          onChange={(e) =>
                            onChangeProject({
                              ...project,
                              scripts: project.scripts.map((x, j) =>
                                j === idx ? { ...x, observerEvent: e.target.value } : x
                              ),
                            })
                          }
                        />
                      </label>
                    )}
                    <label style={{ gridColumn: "1 / -1" }}>
                      WSF 脚本内容
                      <textarea
                        rows={3}
                        className="mono"
                        value={s.body}
                        onChange={(e) =>
                          onChangeProject({
                            ...project,
                            scripts: project.scripts.map((x, j) => (j === idx ? { ...x, body: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                  </div>
                  <button
                    style={{ marginTop: 6 }}
                    onClick={() =>
                      onChangeProject({
                        ...project,
                        scripts: project.scripts.filter((_, j) => j !== idx),
                      })
                    }
                  >
                    移除
                  </button>
                </div>
              ))}

              <div className="editor-kv">
                <label>
                  全局透传 WSF 代码块 (@svarog-raw，原样保留至 scripts/events.txt)
                  <textarea
                    rows={4}
                    className="mono"
                    value={project.rawPassthrough}
                    onChange={(e) => onChangeProject({ ...project, rawPassthrough: e.target.value })}
                  />
                </label>
              </div>
            </div>
          )}

          {rightTab === "files" && (
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
              <div className="file-pills">
                {fileNames.map((fn) => (
                  <button
                    key={fn}
                    className={selectedFile === fn ? "active" : ""}
                    onClick={() => setSelectedFile(fn)}
                  >
                    {fn}
                  </button>
                ))}
              </div>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <span className="muted-txt mono">
                  {selectedFile} ({(filesMap[selectedFile] || "").split(/\r?\n/).length} 行)
                </span>
                <div className="editor-row">
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(filesMap[selectedFile] || "");
                      setStatusMsg(`已复制 ${selectedFile} 到剪贴板`);
                    }}
                  >
                    复制
                  </button>
                  <button
                    onClick={() => {
                      setFilesMap(generateAfsimProjectFiles(project));
                      setStatusMsg("已重置为自动生成的 .txt");
                    }}
                  >
                    重置
                  </button>
                  <button onClick={handleApplySourceToMap}>反向刷新地图</button>
                </div>
              </div>
              <textarea
                className="yaml-textarea"
                value={filesMap[selectedFile] || ""}
                onChange={(e) => setFilesMap({ ...filesMap, [selectedFile]: e.target.value })}
                spellCheck={false}
              />
              {validation && (
                <div className="panel-card" style={{ marginTop: 8, maxHeight: 160, overflowY: "auto" }}>
                  <div>
                    {validation.ok ? <span className="badge-ok">PASS</span> : <span className="badge-priv">FAIL</span>}
                    <span className="muted-txt" style={{ marginLeft: 8 }}>
                      文件: {validation.file_count} | 平台: {validation.platform_count} | 区域: {validation.zone_count ?? 0} | 航线: {validation.route_count}
                    </span>
                  </div>
                  {validation.errors.map((e, i) => <div key={i} className="warn-txt">• {e}</div>)}
                  {validation.warnings.map((w, i) => <div key={i} className="muted-txt">! {w}</div>)}
                </div>
              )}
            </div>
          )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
