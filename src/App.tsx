import React, { useCallback, useEffect, useRef, useState } from "react";
import { formatAfsimLat, parseCoordDeg } from "./afsim/coords";
import { createBlankAfsimProject, createDefaultAfsimProject } from "./afsim/defaults";
import { generateAfsimProjectFiles } from "./afsim/generator";
import { parseAfsimProjectFiles } from "./afsim/parser";
import type {
  AfsimBtGraph,
  AfsimLibraryItem,
  AfsimProject,
  AfsimValidationResult,
  SvarogConfig,
} from "./afsim/types";
import { SvarogBehaviorTreeWorkspace } from "./components/SvarogBehaviorTreeWorkspace";
import { SvarogDoeWorkspace } from "./components/SvarogDoeWorkspace";
import { SvarogLibraryWorkspace } from "./components/SvarogLibraryWorkspace";
import { SvarogMenuBar } from "./components/SvarogMenuBar";
import {
  clampLayout,
  LAYOUT_PRESETS,
  type LayoutPresetId,
  type LayoutState,
  type LayoutUpdater,
  loadLayoutState,
  saveLayoutState,
} from "./components/ResizableLayout";
import { SvarogRunnerWorkspace } from "./components/SvarogRunnerWorkspace";
import { SvarogScenarioWorkspace } from "./components/SvarogScenarioWorkspace";
import { SvarogTriggerWorkspace } from "./components/SvarogTriggerWorkspace";
import {
  isTauriRuntime,
  openInExplorer,
  pickFile,
  pickFolder,
  tauriInvoke,
} from "./tauriBridge";

type ActiveTab = "scenario" | "triggers" | "bt" | "library" | "doe" | "runner";

interface LoadedAfsimProject {
  project_name: string;
  project_dir: string;
  files: Record<string, string>;
}

interface SaveProjectResult {
  saved_dir: string;
  message: string;
}

const MAX_HISTORY = 60;

export const App: React.FC = () => {
  const [tab, setTab] = useState<ActiveTab>("scenario");
  const [project, setProject] = useState<AfsimProject>(() => createDefaultAfsimProject());
  const [past, setPast] = useState<AfsimProject[]>([]);
  const [future, setFuture] = useState<AfsimProject[]>([]);
  const [selectedPlatIdx, setSelectedPlatIdx] = useState<number>(0);

  const [currentProjectDir, setCurrentProjectDir] = useState<string | null>(null);
  const [autoReloadEnabled, setAutoReloadEnabled] = useState<boolean>(true);
  const [layout, setLayout] = useState<LayoutState>(() => loadLayoutState());
  const [globalStatus, setGlobalStatus] = useState("");
  const [knownProjects, setKnownProjects] = useState<string[]>(["strait_air_defense_demo"]);
  const [behaviorFiles, setBehaviorFiles] = useState<string[]>(["bvr_crank_drag.txt", "sead_wild_weasel.txt"]);
  const [libraryItems, setLibraryItems] = useState<AfsimLibraryItem[]>([]);
  const [svarogConfig, setSvarogConfig] = useState<SvarogConfig>({
    mission_exe_path: "",
    warlock_exe_path: "",
    library_paths: [],
    last_output_dir: "",
    recent_projects: [],
  });

  const projectRef = useRef(project);
  projectRef.current = project;
  const lastFingerprintRef = useRef<string>("");

  const syncDirFingerprint = useCallback(async (dir: string | null) => {
    if (!dir || !isTauriRuntime()) {
      lastFingerprintRef.current = "";
      return;
    }
    try {
      const fp = await tauriInvoke<string>("get_project_dir_fingerprint", { dirPath: dir });
      lastFingerprintRef.current = fp;
    } catch {
      // Ignore fingerprint errors
    }
  }, []);

  const commitProject = useCallback((next: AfsimProject, recordHistory = true) => {
    if (recordHistory) {
      setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), projectRef.current]);
      setFuture([]);
    }
    setProject(next);
  }, []);

  const pushUndoCheckpoint = useCallback(() => {
    setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), projectRef.current]);
    setFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [projectRef.current, ...f.slice(0, MAX_HISTORY - 1)]);
      setProject(previous);
      setGlobalStatus("已撤销上一步操作");
      return prevPast.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), projectRef.current]);
      setProject(next);
      setGlobalStatus("已重做操作");
      return prevFuture.slice(1);
    });
  }, []);

  const recordRecentProject = useCallback((dir: string) => {
    if (!dir) return;
    setSvarogConfig((prev) => {
      const existing = prev.recent_projects || [];
      const updated = [dir, ...existing.filter((x) => x !== dir)].slice(0, 8);
      const nextCfg = { ...prev, recent_projects: updated };
      if (isTauriRuntime()) {
        tauriInvoke("save_svarog_config", { config: nextCfg }).catch(() => {});
      }
      return nextCfg;
    });
  }, []);

  const refreshProjects = useCallback(() => {
    if (!isTauriRuntime()) return;
    tauriInvoke<string[]>("list_afsim_projects")
      .then((list) => {
        if (list.length > 0) setKnownProjects(list);
      })
      .catch(() => {});
  }, []);

  const refreshBehaviors = useCallback(() => {
    if (!isTauriRuntime()) return;
    tauriInvoke<string[]>("list_behavior_library")
      .then((list) => {
        if (list.length > 0) setBehaviorFiles(list);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    refreshProjects();
    refreshBehaviors();
    tauriInvoke<SvarogConfig>("get_svarog_config")
      .then((cfg) => {
        setSvarogConfig({ recent_projects: [], ...cfg });
        return tauriInvoke<AfsimLibraryItem[]>("scan_afsim_library", {
          extraDirs: cfg.library_paths || [],
        });
      })
      .then((items) => setLibraryItems(items))
      .catch(() => {});
  }, [refreshProjects, refreshBehaviors]);

  const loadProjectFromDirPath = useCallback(
    async (dir: string) => {
      const loaded = await tauriInvoke<LoadedAfsimProject>("load_afsim_project_dir", {
        dirPath: dir,
      });
      const parsed = parseAfsimProjectFiles(loaded.files, loaded.project_name);
      setPast([]);
      setFuture([]);
      setProject(parsed);
      setSelectedPlatIdx(parsed.platforms.length > 0 ? 0 : -1);
      setCurrentProjectDir(loaded.project_dir);
      void syncDirFingerprint(loaded.project_dir);
      recordRecentProject(loaded.project_dir);
      setTab("scenario");
      setGlobalStatus(`已打开工程 ${loaded.project_name} (${Object.keys(loaded.files).length} 个 .txt)`);
    },
    [recordRecentProject, syncDirFingerprint]
  );

  const handleNewProject = useCallback(() => {
    commitProject(createBlankAfsimProject("new_afsim_scenario"));
    setSelectedPlatIdx(-1);
    setCurrentProjectDir(null);
    lastFingerprintRef.current = "";
    setTab("scenario");
    setGlobalStatus("已新建空白 AFSIM 工程 (new_afsim_scenario)");
  }, [commitProject]);

  const handleOpenProjectDir = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("浏览器预览模式下无法弹出 Windows 资源管理器");
      return;
    }
    try {
      const dir = await pickFolder("选择 AFSIM 工程目录（包含 main.txt）", currentProjectDir || undefined);
      if (!dir) return;
      await loadProjectFromDirPath(dir);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [currentProjectDir, loadProjectFromDirPath]);

  const handleImportEntryTxt = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("浏览器预览模式下无法弹出 Windows 资源管理器");
      return;
    }
    try {
      const file = await pickFile(
        "导入 AFSIM 入口脚本 (.txt)",
        "AFSIM 脚本文件 (*.txt)",
        "*.txt",
        currentProjectDir || undefined
      );
      if (!file) return;
      const loaded = await tauriInvoke<LoadedAfsimProject>("load_external_afsim_entry", {
        entryPath: file,
      });
      const parsed = parseAfsimProjectFiles(loaded.files, loaded.project_name);
      setPast([]);
      setFuture([]);
      setProject(parsed);
      setSelectedPlatIdx(parsed.platforms.length > 0 ? 0 : -1);
      setCurrentProjectDir(loaded.project_dir);
      void syncDirFingerprint(loaded.project_dir);
      recordRecentProject(loaded.project_dir);
      setTab("scenario");
      setGlobalStatus(`已导入 ${file} (${Object.keys(loaded.files).length} 个关联文件)`);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [currentProjectDir, recordRecentProject, syncDirFingerprint]);

  const handleSaveProject = useCallback(async () => {
    const filesMap = generateAfsimProjectFiles(project);
    if (!isTauriRuntime()) {
      const blob = new Blob([filesMap["main.txt"] || ""], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.config.projectName || "svarog"}_main.txt`;
      a.click();
      URL.revokeObjectURL(url);
      setGlobalStatus("浏览器模式下已下载 main.txt 预览");
      return;
    }
    try {
      const val = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      if (!val.ok) {
        setGlobalStatus(`保存已中止：存在 ${val.errors.length} 个 WSF 校验错误（${val.errors[0]}）`);
        setTab("runner");
        return;
      }
      const res = await tauriInvoke<SaveProjectResult>("save_afsim_project", {
        projectName: project.config.projectName,
        files: filesMap,
        customDir: currentProjectDir,
      });
      setCurrentProjectDir(res.saved_dir);
      void syncDirFingerprint(res.saved_dir);
      recordRecentProject(res.saved_dir);
      setGlobalStatus(res.message);
      refreshProjects();
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [project, currentProjectDir, refreshProjects, recordRecentProject, syncDirFingerprint]);

  const handleExportProjectToDir = useCallback(async () => {
    const filesMap = generateAfsimProjectFiles(project);
    if (!isTauriRuntime()) {
      const blob = new Blob([filesMap["main.txt"] || ""], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.config.projectName || "svarog"}_main.txt`;
      a.click();
      URL.revokeObjectURL(url);
      setGlobalStatus("浏览器模式下已下载 main.txt 预览");
      return;
    }
    try {
      const val = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      if (!val.ok) {
        setGlobalStatus(`导出已中止：存在 ${val.errors.length} 个 WSF 校验错误（${val.errors[0]}）`);
        setTab("runner");
        return;
      }
      const dir = await pickFolder(
        "选择导出模块化 AFSIM .txt 工程的目标文件夹",
        svarogConfig.last_output_dir || currentProjectDir || undefined
      );
      if (!dir) return;
      const res = await tauriInvoke<SaveProjectResult>("export_afsim_project_to_dir", {
        projectName: project.config.projectName,
        targetDir: dir,
        files: filesMap,
      });
      setCurrentProjectDir(res.saved_dir);
      void syncDirFingerprint(res.saved_dir);
      const existing = svarogConfig.recent_projects || [];
      const nextCfg = {
        ...svarogConfig,
        last_output_dir: dir,
        recent_projects: [res.saved_dir, ...existing.filter((x) => x !== res.saved_dir)].slice(0, 8),
      };
      setSvarogConfig(nextCfg);
      tauriInvoke("save_svarog_config", { config: nextCfg }).catch(() => {});
      setGlobalStatus(res.message);
      refreshProjects();
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [project, svarogConfig, currentProjectDir, refreshProjects]);

  const handleOpenInExplorer = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("仅 Tauri 桌面端支持打开 Windows 资源管理器");
      return;
    }
    try {
      await openInExplorer(currentProjectDir || `projects/${project.config.projectName}`);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [currentProjectDir, project.config.projectName]);

  const handleDuplicateSelected = useCallback(() => {
    const cur = project.platforms[selectedPlatIdx];
    if (!cur) return;
    let suffix = 2;
    const names = new Set(project.platforms.map((p) => p.name));
    while (names.has(`${cur.name}_copy${suffix}`)) suffix++;
    const dup = {
      ...cur,
      name: `${cur.name}_copy${suffix}`,
      lat: formatAfsimLat(parseCoordDeg(cur.lat) + 0.08),
      waypoints: cur.waypoints.map((w) => ({ ...w })),
    };
    const next = [...project.platforms, dup];
    commitProject({ ...project, platforms: next });
    setSelectedPlatIdx(next.length - 1);
    setGlobalStatus(`已复制平台 ${dup.name}`);
  }, [project, selectedPlatIdx, commitProject]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedPlatIdx < 0 || !project.platforms[selectedPlatIdx]) return;
    const removed = project.platforms[selectedPlatIdx].name;
    const next = project.platforms.filter((_, i) => i !== selectedPlatIdx);
    commitProject({ ...project, platforms: next });
    setSelectedPlatIdx(next.length > 0 ? Math.min(selectedPlatIdx, next.length - 1) : -1);
    setGlobalStatus(`已删除平台 ${removed}`);
  }, [project, selectedPlatIdx, commitProject]);

  const handleReverseSelectedRoute = useCallback(() => {
    const cur = project.platforms[selectedPlatIdx];
    if (!cur || cur.waypoints.length === 0) return;
    const allPts = [
      { lat: cur.lat, lon: cur.lon, alt: cur.alt, altRef: cur.altRef, speed: cur.speed },
      ...cur.waypoints,
    ].reverse();
    const next = project.platforms.map((p, i) =>
      i === selectedPlatIdx
        ? { ...p, lat: allPts[0].lat, lon: allPts[0].lon, waypoints: allPts.slice(1) }
        : p
    );
    commitProject({ ...project, platforms: next });
    setGlobalStatus(`已反转 ${cur.name} 的航线`);
  }, [project, selectedPlatIdx, commitProject]);

  const handleClearSelectedRoute = useCallback(() => {
    const cur = project.platforms[selectedPlatIdx];
    if (!cur || cur.waypoints.length === 0) return;
    const next = project.platforms.map((p, i) =>
      i === selectedPlatIdx ? { ...p, waypoints: [], loopRoute: false } : p
    );
    commitProject({ ...project, platforms: next });
    setGlobalStatus(`已清空 ${cur.name} 的航线`);
  }, [project, selectedPlatIdx, commitProject]);

  const handlePickMissionExe = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("仅 Tauri 桌面端支持调用 Windows 资源管理器选择 mission.exe");
      return;
    }
    try {
      const initialDir = svarogConfig.mission_exe_path
        ? svarogConfig.mission_exe_path.replace(/[\\/][^\\/]+$/, "")
        : undefined;
      const chosen = await pickFile(
        "选择本机 AFSIM mission.exe",
        "AFSIM 可执行程序 (*.exe)",
        "*.exe",
        initialDir
      );
      if (!chosen) return;
      const nextCfg = { ...svarogConfig, mission_exe_path: chosen };
      setSvarogConfig(nextCfg);
      await tauriInvoke("save_svarog_config", { config: nextCfg });
      setTab("runner");
      setGlobalStatus(`已配置 mission.exe: ${chosen}`);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [svarogConfig]);

  const handlePickWarlockExe = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("仅 Tauri 桌面端支持调用 Windows 资源管理器选择 warlock.exe");
      return;
    }
    try {
      const refPath = svarogConfig.warlock_exe_path || svarogConfig.mission_exe_path || "";
      const initialDir = refPath ? refPath.replace(/[\\/][^\\/]+$/, "") : undefined;
      const chosen = await pickFile(
        "选择本机 AFSIM warlock.exe",
        "AFSIM 可执行程序 (*.exe)",
        "*.exe",
        initialDir
      );
      if (!chosen) return;
      const nextCfg = { ...svarogConfig, warlock_exe_path: chosen };
      setSvarogConfig(nextCfg);
      await tauriInvoke("save_svarog_config", { config: nextCfg });
      setGlobalStatus(`已配置 warlock.exe: ${chosen}`);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [svarogConfig]);

  const handleLaunchWarlock = useCallback(
    async (saveFirst = true) => {
      if (!isTauriRuntime()) {
        setGlobalStatus("仅 Tauri 桌面端支持启动本地 AFSIM Warlock");
        return;
      }
      try {
        let targetDir = currentProjectDir;
        if (saveFirst) {
          const filesMap = generateAfsimProjectFiles(project);
          const val = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
            files: filesMap,
            externalPaths: project.config.externalFilePaths,
            exportMode: project.config.exportMode,
          });
          if (!val.ok) {
            setGlobalStatus(`启动 Warlock 已中止：存在 ${val.errors.length} 个 WSF 校验错误（${val.errors[0]}）`);
            setTab("runner");
            return;
          }
          const saveRes = await tauriInvoke<SaveProjectResult>("save_afsim_project", {
            projectName: project.config.projectName,
            files: filesMap,
            customDir: currentProjectDir,
          });
          targetDir = saveRes.saved_dir;
          setCurrentProjectDir(saveRes.saved_dir);
          void syncDirFingerprint(saveRes.saved_dir);
          recordRecentProject(saveRes.saved_dir);
          refreshProjects();
        }
        const launchRes = await tauriInvoke<{ ok: boolean; pid: number; command: string; message: string }>(
          "launch_afsim_warlock",
          {
            projectName: project.config.projectName,
            warlockExe: svarogConfig.warlock_exe_path || "",
            missionExe: svarogConfig.mission_exe_path || "",
            projectDir: targetDir,
          }
        );
        setGlobalStatus(launchRes.message);
      } catch (e) {
        setGlobalStatus(String(e));
      }
    },
    [project, currentProjectDir, svarogConfig, syncDirFingerprint, recordRecentProject, refreshProjects]
  );

  const handleAddLibraryDir = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("仅 Tauri 桌面端支持浏览本地类型库目录");
      return;
    }
    try {
      const dir = await pickFolder("选择 AFSIM 类型库目录（包含 .txt 定义）");
      if (!dir) return;
      const nextPaths = svarogConfig.library_paths.includes(dir)
        ? svarogConfig.library_paths
        : [...svarogConfig.library_paths, dir];
      const nextCfg = { ...svarogConfig, library_paths: nextPaths };
      setSvarogConfig(nextCfg);
      await tauriInvoke("save_svarog_config", { config: nextCfg });
      const items = await tauriInvoke<AfsimLibraryItem[]>("scan_afsim_library", {
        extraDirs: nextPaths,
      });
      setLibraryItems(items);
      setTab("library");
      setGlobalStatus(`已添加类型库目录 ${dir}，共扫描到 ${items.length} 条定义`);
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [svarogConfig]);

  const handleRunValidation = useCallback(async () => {
    if (!isTauriRuntime()) {
      setGlobalStatus("仅 Tauri 桌面端支持 Rust WSF 静态校验");
      return;
    }
    try {
      const filesMap = generateAfsimProjectFiles(project);
      const val = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      setGlobalStatus(
        val.ok
          ? `WSF 校验通过 (${val.file_count} 文件 / ${val.platform_count} 平台 / ${val.route_count} 航线)`
          : `发现 ${val.errors.length} 个 WSF 校验错误`
      );
      setTab("runner");
    } catch (e) {
      setGlobalStatus(String(e));
    }
  }, [project]);

  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      const target = ev.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

      if (ev.ctrlKey) {
        const k = ev.key.toLowerCase();
        if (k === "n") {
          ev.preventDefault();
          handleNewProject();
        } else if (k === "o") {
          ev.preventDefault();
          void handleOpenProjectDir();
        } else if (k === "i") {
          ev.preventDefault();
          void handleImportEntryTxt();
        } else if (k === "s") {
          ev.preventDefault();
          void handleSaveProject();
        } else if (ev.shiftKey && k === "e") {
          ev.preventDefault();
          void handleExportProjectToDir();
        } else if (k === "z" && !ev.shiftKey && !isTyping) {
          ev.preventDefault();
          handleUndo();
        } else if ((k === "y" || (k === "z" && ev.shiftKey)) && !isTyping) {
          ev.preventDefault();
          handleRedo();
        } else if (k === "d" && !isTyping && tab === "scenario") {
          ev.preventDefault();
          handleDuplicateSelected();
        }
      } else if (ev.key === "Delete" && !isTyping && tab === "scenario") {
        handleDeleteSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    tab,
    handleNewProject,
    handleOpenProjectDir,
    handleImportEntryTxt,
    handleSaveProject,
    handleExportProjectToDir,
    handleUndo,
    handleRedo,
    handleDuplicateSelected,
    handleDeleteSelected,
  ]);

  const handleChangeLayout = useCallback((updater: LayoutUpdater) => {
    setLayout((prev) => {
      const raw = typeof updater === "function" ? updater(prev) : updater;
      const next = clampLayout(raw);
      saveLayoutState(next);
      return next;
    });
    window.setTimeout(() => window.dispatchEvent(new Event("resize")), 16);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime() || !autoReloadEnabled || !currentProjectDir) return;
    let active = true;
    const timer = window.setInterval(async () => {
      if (!active) return;
      try {
        const fp = await tauriInvoke<string>("get_project_dir_fingerprint", {
          dirPath: currentProjectDir,
        });
        if (!active) return;
        if (!lastFingerprintRef.current) {
          lastFingerprintRef.current = fp;
          return;
        }
        if (fp !== lastFingerprintRef.current) {
          lastFingerprintRef.current = fp;
          const loaded = await tauriInvoke<LoadedAfsimProject>("load_afsim_project_dir", {
            dirPath: currentProjectDir,
          });
          if (!active) return;
          const parsed = parseAfsimProjectFiles(loaded.files, loaded.project_name);
          commitProject(parsed, true);
          setGlobalStatus("检测到外部/MCP 改动，已自动热重载当前工程（Ctrl+Z 可撤销）");
        }
      } catch {
        // Ignore transient read errors while external process writes files
      }
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [autoReloadEnabled, currentProjectDir, commitProject]);

  const handleApplyLayoutPreset = useCallback(
    (pid: LayoutPresetId) => {
      const next = { ...LAYOUT_PRESETS[pid].state };
      handleChangeLayout(next);
      setGlobalStatus(`已切换布局预设: ${LAYOUT_PRESETS[pid].label}`);
    },
    [handleChangeLayout]
  );

  function handleSyncTreeToProject(tree: AfsimBtGraph) {
    const idx = project.behaviorTrees.findIndex((t) => t.name === tree.name);
    const nextTrees =
      idx >= 0
        ? project.behaviorTrees.map((t, i) => (i === idx ? tree : t))
        : [...project.behaviorTrees, tree];
    commitProject({ ...project, behaviorTrees: nextTrees });
  }

  function handleMountDirectoryToProject(dirPath: string) {
    if (project.config.externalFilePaths.includes(dirPath)) return;
    commitProject({
      ...project,
      config: {
        ...project.config,
        externalFilePaths: [...project.config.externalFilePaths, dirPath],
      },
    });
  }

  return (
    <div className="app-shell">
      <SvarogMenuBar
        activeTab={tab}
        projectName={project.config.projectName}
        currentProjectDir={currentProjectDir}
        globalStatus={globalStatus}
        recentProjects={svarogConfig.recent_projects || []}
        layout={layout}
        autoReloadEnabled={autoReloadEnabled}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        hasSelectedPlatform={selectedPlatIdx >= 0 && Boolean(project.platforms[selectedPlatIdx])}
        onNewProject={handleNewProject}
        onOpenProjectDir={() => void handleOpenProjectDir()}
        onOpenRecentProject={(dir) => {
          void loadProjectFromDirPath(dir).catch((e) => setGlobalStatus(String(e)));
        }}
        onImportEntryTxt={() => void handleImportEntryTxt()}
        onSaveProject={() => void handleSaveProject()}
        onExportProjectToDir={() => void handleExportProjectToDir()}
        onOpenInExplorer={() => void handleOpenInExplorer()}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onDuplicateSelected={handleDuplicateSelected}
        onDeleteSelected={handleDeleteSelected}
        onReverseSelectedRoute={handleReverseSelectedRoute}
        onClearSelectedRoute={handleClearSelectedRoute}
        onSwitchTab={setTab}
        onChangeLayout={handleChangeLayout}
        onApplyLayoutPreset={handleApplyLayoutPreset}
        onToggleAutoReload={() => {
          setAutoReloadEnabled((prev) => {
            const next = !prev;
            setGlobalStatus(next ? "已开启外部/MCP 文件自动热重载" : "已关闭外部/MCP 自动热重载");
            return next;
          });
        }}
        onResetDemoProject={() => {
          commitProject(createDefaultAfsimProject());
          setSelectedPlatIdx(0);
          setCurrentProjectDir(null);
          setTab("scenario");
          setGlobalStatus("已重新载入海峡防空示范工程");
        }}
        onPickMissionExe={() => void handlePickMissionExe()}
        onPickWarlockExe={() => void handlePickWarlockExe()}
        onLaunchWarlock={() => void handleLaunchWarlock(true)}
        onAddLibraryDir={() => void handleAddLibraryDir()}
        onRunValidation={() => void handleRunValidation()}
      />

      <header className="top-bar">
        <div className="brand">
          Svarog
          <span className="brand-sub">AFSIM 2.9 可视化编辑器</span>
        </div>

        <nav className="nav-tabs">
          <button className={tab === "scenario" ? "active" : ""} onClick={() => setTab("scenario")}>
            场景可视化编辑
          </button>
          <button className={tab === "triggers" ? "active" : ""} onClick={() => setTab("triggers")}>
            触发器编排 ({(project.triggerGraph?.nodes || []).length})
          </button>
          <button className={tab === "bt" ? "active" : ""} onClick={() => setTab("bt")}>
            行为树编排 (BT)
          </button>
          <button className={tab === "library" ? "active" : ""} onClick={() => setTab("library")}>
            AFSIM 类型库 ({libraryItems.length})
          </button>
          <button className={tab === "doe" ? "active" : ""} onClick={() => setTab("doe")}>
            实验设计 (DOE)
          </button>
          <button className={tab === "runner" ? "active" : ""} onClick={() => setTab("runner")}>
            校验与运行
          </button>
        </nav>

        <div className="top-actions">
          <span className="muted-txt mono">
            工程: {project.config.projectName} · 平台: {project.platforms.length} · 区域: {(project.zones || []).length}
          </span>
        </div>
      </header>

      {tab === "scenario" ? (
        <SvarogScenarioWorkspace
          project={project}
          currentProjectDir={currentProjectDir}
          layout={layout}
          onChangeLayout={handleChangeLayout}
          selectedPlatIdx={selectedPlatIdx}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onSelectPlatIdx={setSelectedPlatIdx}
          onChangeProject={commitProject}
          onDragStartCheckpoint={pushUndoCheckpoint}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onChangeProjectDir={(dir) => {
            setCurrentProjectDir(dir);
            void syncDirFingerprint(dir);
            if (dir) recordRecentProject(dir);
          }}
          knownProjects={knownProjects}
          libraryItems={libraryItems}
          behaviorLibrary={behaviorFiles}
          onRefreshProjects={refreshProjects}
          onOpenRunner={() => setTab("runner")}
          onOpenTriggers={() => setTab("triggers")}
          onLaunchWarlock={() => void handleLaunchWarlock(true)}
          onMenuNew={handleNewProject}
          onMenuOpenDir={() => void handleOpenProjectDir()}
          onMenuImportTxt={() => void handleImportEntryTxt()}
          onMenuExportDir={() => void handleExportProjectToDir()}
        />
      ) : tab === "triggers" ? (
        <SvarogTriggerWorkspace
          project={project}
          layout={layout}
          onChangeLayout={handleChangeLayout}
          onChangeProject={commitProject}
        />
      ) : tab === "bt" ? (
        <SvarogBehaviorTreeWorkspace
          behaviorFiles={behaviorFiles}
          projectTrees={project.behaviorTrees}
          layout={layout}
          onChangeLayout={handleChangeLayout}
          onSavedBehaviorFile={() => refreshBehaviors()}
          onSyncTreeToProject={handleSyncTreeToProject}
        />
      ) : tab === "library" ? (
        <SvarogLibraryWorkspace
          libraryItems={libraryItems}
          libraryPaths={svarogConfig.library_paths}
          onChangeLibraryPaths={(paths) => {
            const next = { ...svarogConfig, library_paths: paths };
            setSvarogConfig(next);
            if (isTauriRuntime()) {
              tauriInvoke("save_svarog_config", { config: next }).catch(() => {});
            }
          }}
          onUpdateItems={setLibraryItems}
          onMountDirectoryToProject={handleMountDirectoryToProject}
        />
      ) : tab === "doe" ? (
        <SvarogDoeWorkspace
          project={project}
          currentProjectDir={currentProjectDir}
          svarogConfig={svarogConfig}
          layout={layout}
          onChangeLayout={handleChangeLayout}
          onPickMissionExe={() => void handlePickMissionExe()}
        />
      ) : (
        <SvarogRunnerWorkspace
          project={project}
          currentProjectDir={currentProjectDir}
          svarogConfig={svarogConfig}
          onChangeConfig={setSvarogConfig}
          onPickMissionExe={() => void handlePickMissionExe()}
          onPickWarlockExe={() => void handlePickWarlockExe()}
          onLaunchWarlock={(saveFirst) => handleLaunchWarlock(saveFirst)}
          onSavedProject={(dir) => {
            if (dir) {
              setCurrentProjectDir(dir);
              void syncDirFingerprint(dir);
              recordRecentProject(dir);
            }
            refreshProjects();
          }}
        />
      )}
    </div>
  );
};
