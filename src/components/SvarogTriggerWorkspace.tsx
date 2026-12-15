import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ACTION_NODE_KINDS,
  ALL_TRIGGER_KIND_DEFS,
  autoLayoutTriggerNodes,
  CONDITION_NODE_KINDS,
  generateAfsimTriggerEventsTxt,
  LOGIC_NODE_KINDS,
  makeTriggerTemplate,
  parseAfsimTriggerGraph,
  TRIGGER_NODE_KINDS,
  type TriggerKindDef,
} from "../afsim/triggerGenerator";
import type { AfsimProject, AfsimTriggerNode } from "../afsim/types";
import { isTauriRuntime, pickFile, saveFileDialog, tauriInvoke } from "../tauriBridge";
import { clampLayout, DEFAULT_LAYOUT, type LayoutState, type LayoutUpdater, SplitHandle } from "./ResizableLayout";

const NODE_W = 186;
const NODE_H = 66;

type DryStatus = "Pass" | "Blocked" | "Unvisited";

interface DrySandbox {
  platformAlive: boolean;
  inZone: boolean;
  distanceLt: boolean;
  hasAmmo: boolean;
  timeReached: boolean;
}

interface Props {
  project: AfsimProject;
  layout: LayoutState;
  onChangeLayout: (next: LayoutUpdater) => void;
  onChangeProject: (next: AfsimProject, recordHistory?: boolean) => void;
}

export const SvarogTriggerWorkspace: React.FC<Props> = ({
  project,
  layout,
  onChangeLayout,
  onChangeProject,
}) => {
  const nodes = project.triggerGraph?.nodes || [];
  const [selectedNodeId, setSelectedNodeId] = useState<string>(nodes[0]?.id || "");
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [eventsTxt, setEventsTxt] = useState("");

  const [sandbox, setSandbox] = useState<DrySandbox>({
    platformAlive: true,
    inZone: true,
    distanceLt: true,
    hasAmmo: true,
    timeReached: true,
  });
  const [dryStatuses, setDryStatuses] = useState<Record<string, DryStatus>>({});
  const [dryEdges, setDryEdges] = useState<Set<string>>(new Set());
  const [dryLogs, setDryLogs] = useState<string[]>([]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);

  useEffect(() => {
    setEventsTxt(
      generateAfsimTriggerEventsTxt(
        project.triggerGraph || { nodes: [] },
        project.scripts,
        project.rawPassthrough
      )
    );
  }, [project.triggerGraph, project.scripts, project.rawPassthrough]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = nodeMap.get(selectedNodeId) || null;

  const platformNames = useMemo(
    () => project.platforms.map((p) => p.name),
    [project.platforms]
  );
  const zoneNames = useMemo(
    () => (project.zones || []).map((z) => z.name),
    [project.zones]
  );
  const routeNames = useMemo(
    () => project.platforms.filter((p) => p.waypoints.length > 0).map((p) => `RT_${p.name}`),
    [project.platforms]
  );

  function setNodes(nextNodes: AfsimTriggerNode[], recordHistory = true) {
    onChangeProject(
      {
        ...project,
        triggerGraph: { nodes: nextNodes },
      },
      recordHistory
    );
  }

  function addNode(def: TriggerKindDef) {
    const id = `${def.category.slice(0, 2)}_${Math.random().toString(36).slice(2, 7)}`;
    const params = { ...def.defaultParams };
    if ("platform" in params && platformNames.length > 0 && !platformNames.includes(params.platform)) {
      params.platform = platformNames[0];
    }
    if ("targetPlatform" in params && platformNames.length > 1) {
      params.targetPlatform = platformNames[1];
    }
    if ("zone" in params && zoneNames.length > 0 && !zoneNames.includes(params.zone)) {
      params.zone = zoneNames[0];
    }
    if ("routeName" in params && routeNames.length > 0) {
      params.routeName = routeNames[0];
    }

    const colOffset =
      def.category === "trigger"
        ? 30
        : def.category === "condition"
          ? 260
          : def.category === "logic"
            ? 490
            : 720;
    const rowOffset = 30 + (nodes.filter((n) => n.category === def.category).length % 6) * 92;

    const created: AfsimTriggerNode = {
      id,
      category: def.category,
      kind: def.kind,
      label: def.label,
      x: colOffset,
      y: rowOffset,
      next: [],
      params,
    };
    setNodes([...nodes, created]);
    setSelectedNodeId(id);
  }

  function deleteNode(id: string) {
    setNodes(
      nodes
        .filter((n) => n.id !== id)
        .map((n) => ({ ...n, next: n.next.filter((c) => c !== id) }))
    );
    if (selectedNodeId === id) setSelectedNodeId("");
  }

  function wouldCreateCycle(parentId: string, childId: string): boolean {
    if (parentId === childId) return true;
    const stack = [childId];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === parentId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const n = nodeMap.get(cur);
      if (n) stack.push(...n.next);
    }
    return false;
  }

  function handlePortConnect(targetId: string) {
    if (!connectFromId) return;
    const target = nodeMap.get(targetId);
    if (!target || target.category === "trigger") {
      setStatusMsg("触发源节点 (trigger) 不能作为下游子节点");
      setConnectFromId(null);
      return;
    }
    if (wouldCreateCycle(connectFromId, targetId)) {
      setStatusMsg("拒绝连线：检测到环路 (DAG 约束)");
      setConnectFromId(null);
      return;
    }
    setNodes(
      nodes.map((n) =>
        n.id === connectFromId && !n.next.includes(targetId)
          ? { ...n, next: [...n.next, targetId] }
          : n
      )
    );
    setConnectFromId(null);
  }

  function removeEdge(parentId: string, childId: string) {
    setNodes(
      nodes.map((n) =>
        n.id === parentId ? { ...n, next: n.next.filter((c) => c !== childId) } : n
      )
    );
  }

  function moveChildOrder(parentId: string, idx: number, dir: -1 | 1) {
    setNodes(
      nodes.map((n) => {
        if (n.id !== parentId) return n;
        const arr = [...n.next];
        const nxt = idx + dir;
        if (nxt < 0 || nxt >= arr.length) return n;
        [arr[idx], arr[nxt]] = [arr[nxt], arr[idx]];
        return { ...n, next: arr };
      })
    );
  }

  function updateSelectedNode(patch: Partial<AfsimTriggerNode>) {
    if (!selectedNode) return;
    setNodes(nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)));
  }

  function updateSelectedParam(key: string, val: string) {
    if (!selectedNode) return;
    updateSelectedNode({ params: { ...selectedNode.params, [key]: val } });
  }

  function runDrySandbox() {
    const statuses: Record<string, DryStatus> = {};
    const activeEdges = new Set<string>();
    const logs: string[] = [];

    function evalCondition(n: AfsimTriggerNode): boolean {
      switch (n.kind) {
        case "platform_alive":
          return sandbox.platformAlive;
        case "platform_in_zone":
          return sandbox.inZone;
        case "platform_distance_lt":
          return sandbox.distanceLt;
        case "ammo_gt":
          return sandbox.hasAmmo;
        case "time_gt":
          return sandbox.timeReached;
        default:
          return true;
      }
    }

    function walk(id: string, guard: Set<string>) {
      if (guard.has(id)) return;
      const n = nodeMap.get(id);
      if (!n) return;
      guard.add(id);

      if (n.category === "condition") {
        const ok = evalCondition(n);
        statuses[id] = ok ? "Pass" : "Blocked";
        if (!ok) return;
      } else {
        statuses[id] = "Pass";
        if (n.category === "action") {
          logs.push(`${n.label} [${n.kind}]`);
        }
      }
      for (const cid of n.next) {
        activeEdges.add(`${id}->${cid}`);
        walk(cid, new Set(guard));
      }
    }

    for (const root of nodes.filter((n) => n.category === "trigger")) {
      walk(root.id, new Set());
    }

    setDryStatuses(statuses);
    setDryEdges(activeEdges);
    setDryLogs(logs);
    setStatusMsg(`沙箱试跑完成：激活 ${logs.length} 个动作`);
  }

  function loadTemplate(tpl: string) {
    const g = makeTriggerTemplate(tpl, project.platforms, project.zones || []);
    setNodes(g.nodes);
    setSelectedNodeId(g.nodes[0]?.id || "");
    setDryStatuses({});
    setDryEdges(new Set());
    setStatusMsg(`已载入触发器模板 ${tpl}`);
  }

  async function handleBrowseImportTxt() {
    if (!isTauriRuntime()) {
      setStatusMsg("仅桌面端支持弹出资源管理器导入 .txt");
      return;
    }
    try {
      const path = await pickFile("导入触发器脚本 (.txt)", "AFSIM 脚本 (*.txt)", "*.txt");
      if (!path) return;
      const txt = await tauriInvoke<string>("read_external_txt_file", { filePath: path });
      const parsed = parseAfsimTriggerGraph(txt);
      setNodes(parsed.nodes);
      setSelectedNodeId(parsed.nodes[0]?.id || "");
      setStatusMsg(`已导入触发器 (${parsed.nodes.length} 节点)`);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleBrowseExportTxt() {
    if (!isTauriRuntime()) {
      setStatusMsg("仅桌面端支持弹出资源管理器导出 .txt");
      return;
    }
    try {
      const path = await saveFileDialog("导出触发器脚本 (.txt)", "events.txt", "AFSIM 脚本 (*.txt)", "*.txt");
      if (!path) return;
      const msg = await tauriInvoke<string>("write_external_txt_file", {
        filePath: path,
        content: eventsTxt,
      });
      setStatusMsg(msg);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  function onNodeMouseDown(e: React.MouseEvent, n: AfsimTriggerNode) {
    if (connectFromId) return;
    e.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    const scrollL = canvasRef.current?.scrollLeft || 0;
    const scrollT = canvasRef.current?.scrollTop || 0;
    const mx = e.clientX - (rect?.left || 0) + scrollL;
    const my = e.clientY - (rect?.top || 0) + scrollT;
    dragRef.current = { id: n.id, dx: mx - n.x, dy: my - n.y };
    setSelectedNodeId(n.id);
  }

  function onCanvasMouseMove(e: React.MouseEvent) {
    if (!dragRef.current) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    const scrollL = canvasRef.current?.scrollLeft || 0;
    const scrollT = canvasRef.current?.scrollTop || 0;
    const nx = Math.max(12, Math.round(e.clientX - (rect?.left || 0) + scrollL - dragRef.current.dx));
    const ny = Math.max(12, Math.round(e.clientY - (rect?.top || 0) + scrollT - dragRef.current.dy));
    const id = dragRef.current.id;
    setNodes(
      nodes.map((n) => (n.id === id ? { ...n, x: nx, y: ny } : n)),
      false
    );
  }

  const canvasW = Math.max(1150, ...nodes.map((n) => n.x + NODE_W + 90));
  const canvasH = Math.max(660, ...nodes.map((n) => n.y + NODE_H + 90));

  function renderNodeParamsEditor(n: AfsimTriggerNode) {
    const p = n.params || {};
    const platSelect = (key: string, label: string) => (
      <label key={key}>
        {label}
        <select value={p[key] || ""} onChange={(e) => updateSelectedParam(key, e.target.value)}>
          {p[key] && !platformNames.includes(p[key]) && <option value={p[key]}>{p[key]}</option>}
          {platformNames.map((pn) => (
            <option key={pn} value={pn}>{pn}</option>
          ))}
        </select>
      </label>
    );

    switch (n.kind) {
      case "at_time":
        return (
          <>
            <label>触发时刻 (如 15 sec)<input value={p.timeExpr || "15 sec"} onChange={(e) => updateSelectedParam("timeExpr", e.target.value)} /></label>
            <label>
              时间基准
              <select value={p.timeMode || "absolute"} onChange={(e) => updateSelectedParam("timeMode", e.target.value)}>
                <option value="absolute">absolute</option>
                <option value="relative">relative</option>
              </select>
            </label>
          </>
        );
      case "interval":
        return (
          <label>检查周期 (如 5 sec)<input value={p.intervalExpr || "5 sec"} onChange={(e) => updateSelectedParam("intervalExpr", e.target.value)} /></label>
        );
      case "observer":
        return (
          <label>
            AFSIM 观察事件
            <select value={p.observerEvent || "WEAPON_FIRED"} onChange={(e) => updateSelectedParam("observerEvent", e.target.value)}>
              <option value="WEAPON_FIRED">WEAPON_FIRED (武器发射)</option>
              <option value="WEAPON_HIT">WEAPON_HIT (武器命中)</option>
              <option value="WEAPON_MISSED">WEAPON_MISSED (武器脱靶)</option>
              <option value="SENSOR_TRACK_INITIATED">SENSOR_TRACK_INITIATED (建立航迹)</option>
              <option value="SENSOR_TRACK_DROPPED">SENSOR_TRACK_DROPPED (航迹丢失)</option>
              <option value="PLATFORM_DELETED">PLATFORM_DELETED (平台被摧毁/删除)</option>
              <option value="PLATFORM_ADDED">PLATFORM_ADDED (平台进入)</option>
            </select>
          </label>
        );
      case "platform_alive":
      case "sensor_on":
      case "sensor_off":
      case "fire_weapon":
      case "delete_platform":
        return platSelect("platform", "目标平台");
      case "platform_in_zone":
        return (
          <>
            {platSelect("platform", "监测平台")}
            <label>
              战术区域 (Zone)
              <select value={p.zone || ""} onChange={(e) => updateSelectedParam("zone", e.target.value)}>
                {p.zone && !zoneNames.includes(p.zone) && <option value={p.zone}>{p.zone}</option>}
                {zoneNames.map((zn) => (
                  <option key={zn} value={zn}>{zn}</option>
                ))}
              </select>
            </label>
          </>
        );
      case "platform_distance_lt":
        return (
          <>
            {platSelect("platform", "平台 A")}
            {platSelect("targetPlatform", "平台 B")}
            <label>距离阈值 (km)<input type="number" value={p.distanceKm || "80"} onChange={(e) => updateSelectedParam("distanceKm", e.target.value)} /></label>
          </>
        );
      case "ammo_gt":
        return (
          <>
            {platSelect("platform", "监测平台")}
            <label>最低备弹数<input type="number" value={p.minAmmo || "0"} onChange={(e) => updateSelectedParam("minAmmo", e.target.value)} /></label>
          </>
        );
      case "time_gt":
        return <label>时间阈值 (秒)<input type="number" value={p.timeSec || "30"} onChange={(e) => updateSelectedParam("timeSec", e.target.value)} /></label>;
      case "delay":
        return <label>延迟秒数 (sec)<input type="number" min="0.1" step="0.5" value={p.delaySec || "5"} onChange={(e) => updateSelectedParam("delaySec", e.target.value)} /></label>;
      case "turn_heading":
        return (
          <>
            {platSelect("platform", "目标平台")}
            <label>新航向 (deg)<input type="number" value={p.headingDeg || "90"} onChange={(e) => updateSelectedParam("headingDeg", e.target.value)} /></label>
          </>
        );
      case "set_speed":
        return (
          <>
            {platSelect("platform", "目标平台")}
            <label>目标速度 (m/s)<input type="number" value={p.speedMps || "260"} onChange={(e) => updateSelectedParam("speedMps", e.target.value)} /></label>
          </>
        );
      case "go_to_location":
        return (
          <>
            {platSelect("platform", "目标平台")}
            <label>纬度<input value={p.lat || "24.50n"} onChange={(e) => updateSelectedParam("lat", e.target.value)} /></label>
            <label>经度<input value={p.lon || "119.60e"} onChange={(e) => updateSelectedParam("lon", e.target.value)} /></label>
            <label>高度 (m)<input type="number" value={p.altM || "8500"} onChange={(e) => updateSelectedParam("altM", e.target.value)} /></label>
          </>
        );
      case "follow_route":
        return (
          <>
            {platSelect("platform", "目标平台")}
            <label>
              航线名 (Route)
              <select value={p.routeName || ""} onChange={(e) => updateSelectedParam("routeName", e.target.value)}>
                {p.routeName && !routeNames.includes(p.routeName) && <option value={p.routeName}>{p.routeName}</option>}
                {routeNames.map((rn) => (
                  <option key={rn} value={rn}>{rn}</option>
                ))}
              </select>
            </label>
          </>
        );
      case "log_message":
        return <label>日志内容<input value={p.message || ""} onChange={(e) => updateSelectedParam("message", e.target.value)} /></label>;
      case "custom_cond":
      case "custom_action":
        return (
          <label>
            自定义 WSF 代码
            <textarea
              rows={3}
              className="mono"
              value={p.customScript || ""}
              onChange={(e) => updateSelectedParam("customScript", e.target.value)}
            />
          </label>
        );
      default:
        return <div className="muted-txt">该逻辑节点无需额外参数。</div>;
    }
  }

  return (
    <div className="bt-shell" onMouseUp={() => { dragRef.current = null; }}>
      <div className="bt-toolbar">
        <select value="" onChange={(e) => { if (e.target.value) loadTemplate(e.target.value); }}>
          <option value="">载入战术触发模板...</option>
          <option value="ew_and_emcon">预警开机 + 遭袭抗毁静默</option>
          <option value="zone_ambush">闯入防空区伏击 (Zone Ambush)</option>
          <option value="bvr_reposition">BVR 定时转向加速</option>
          <option value="low_ammo_rtb">弹药耗尽自动返航 (Winchester)</option>
        </select>
        <button onClick={() => setNodes(autoLayoutTriggerNodes(nodes))}>自动流式排布</button>
        <button onClick={() => setNodes([])}>清空画布</button>
        <button onClick={() => void handleBrowseImportTxt()}>浏览导入 .txt...</button>
        <button onClick={() => void handleBrowseExportTxt()}>导出触发器 .txt...</button>
        <span style={{ marginLeft: "auto" }} />
        <span className="badge-ok">已实时同步至 scripts/events.txt</span>
      </div>

      {connectFromId && (
        <div className="bt-banner">
          正在从 <b>{connectFromId}</b> 连线：请点击下游节点的左侧输入端口（点击画布空白取消）
        </div>
      )}

      <div className="bt-flex">
        {!layout.showLeft && (
          <button
            className="collapse-restore-left"
            onClick={() => onChangeLayout({ ...layout, showLeft: true })}
          >
            » 触发节点库
          </button>
        )}
        {!layout.showRight && (
          <button
            className="collapse-restore-right"
            onClick={() => onChangeLayout({ ...layout, showRight: true })}
          >
            « 属性与源码
          </button>
        )}

        {/* 左栏：节点库 + 沙箱 Dry-Run */}
        {layout.showLeft && (
          <>
            <div className="bt-left" style={{ width: layout.leftWidth }}>
              <div className="panel-head-row">
                <b style={{ fontSize: 12 }}>触发节点库</b>
                <button className="panel-collapse-btn" onClick={() => onChangeLayout({ ...layout, showLeft: false })}>«</button>
              </div>
          <h3>触发源 (When)</h3>
          <div className="bt-btn-col">
            {TRIGGER_NODE_KINDS.map((d) => (
              <button key={d.kind} onClick={() => addNode(d)}>+ {d.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 12 }}>条件守卫 (If)</h3>
          <div className="bt-btn-col">
            {CONDITION_NODE_KINDS.map((d) => (
              <button key={d.kind} onClick={() => addNode(d)}>+ {d.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 12 }}>流控与延时 (Logic)</h3>
          <div className="bt-btn-col">
            {LOGIC_NODE_KINDS.map((d) => (
              <button key={d.kind} onClick={() => addNode(d)}>+ {d.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 12 }}>执行动作 (Then)</h3>
          <div className="bt-btn-col">
            {ACTION_NODE_KINDS.map((d) => (
              <button key={d.kind} onClick={() => addNode(d)}>+ {d.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 14 }}>触发流沙箱 Dry-Run</h3>
          <div className="panel-card" style={{ padding: 8 }}>
            <div className="bt-sandbox-checks">
              <label><input type="checkbox" checked={sandbox.platformAlive} onChange={(e) => setSandbox({ ...sandbox, platformAlive: e.target.checked })} /> 目标平台存活</label>
              <label><input type="checkbox" checked={sandbox.inZone} onChange={(e) => setSandbox({ ...sandbox, inZone: e.target.checked })} /> 平台进入区域 Zone</label>
              <label><input type="checkbox" checked={sandbox.distanceLt} onChange={(e) => setSandbox({ ...sandbox, distanceLt: e.target.checked })} /> 距离小于阈值</label>
              <label><input type="checkbox" checked={sandbox.hasAmmo} onChange={(e) => setSandbox({ ...sandbox, hasAmmo: e.target.checked })} /> 剩余弹药充足</label>
              <label><input type="checkbox" checked={sandbox.timeReached} onChange={(e) => setSandbox({ ...sandbox, timeReached: e.target.checked })} /> 满足时间条件</label>
            </div>
            <button onClick={runDrySandbox} style={{ width: "100%", marginTop: 8 }}>模拟全部触发流</button>
            {dryLogs.length > 0 && (
              <div className="muted-txt" style={{ marginTop: 6 }}>
                触发动作: {dryLogs.join(" | ")}
              </div>
            )}
          </div>
            </div>
            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, leftWidth: prev.leftWidth + dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT.leftWidth }))}
            />
          </>
        )}

        {/* 中栏：从左向右连线画布 */}
        <div
          ref={canvasRef}
          className="bt-canvas"
          onMouseMove={onCanvasMouseMove}
          onClick={() => { if (connectFromId) setConnectFromId(null); }}
        >
          <div style={{ position: "relative", width: canvasW, height: canvasH }}>
            <svg width={canvasW} height={canvasH} className="bt-svg-layer">
              {nodes.flatMap((parent) =>
                parent.next.map((cid, cIdx) => {
                  const child = nodeMap.get(cid);
                  if (!child) return null;
                  const x1 = parent.x + NODE_W;
                  const y1 = parent.y + NODE_H / 2;
                  const x2 = child.x;
                  const y2 = child.y + NODE_H / 2;
                  const dx = Math.max(45, Math.abs(x2 - x1) * 0.5);
                  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                  const active = dryEdges.has(`${parent.id}->${cid}`);
                  const mx = (x1 + x2) / 2;
                  const my = (y1 + y2) / 2;
                  return (
                    <g
                      key={`${parent.id}->${cid}`}
                      style={{ pointerEvents: "all", cursor: "pointer" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeEdge(parent.id, cid);
                      }}
                    >
                      <path d={d} stroke="transparent" strokeWidth={12} fill="none" />
                      <path d={d} stroke={active ? "#4ade80" : "#64748b"} strokeWidth={active ? 3 : 2} fill="none" />
                      <circle cx={mx} cy={my} r={10} fill="#0f1720" stroke={active ? "#4ade80" : "#475569"} />
                      <text x={mx} y={my + 4} textAnchor="middle" fill="#cbd5e1" fontSize="10">{cIdx + 1}</text>
                    </g>
                  );
                })
              )}
            </svg>

            {nodes.map((n) => {
              const st = dryStatuses[n.id];
              const isSel = n.id === selectedNodeId;
              return (
                <div
                  key={n.id}
                  className={`tr-node tr-${n.category} ${isSel ? "selected" : ""} ${st ? `eval-${st}` : ""}`}
                  style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
                  onMouseDown={(e) => onNodeMouseDown(e, n)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (connectFromId) handlePortConnect(n.id);
                    else setSelectedNodeId(n.id);
                  }}
                >
                  {n.category !== "trigger" && (
                    <div
                      className={`tr-port tr-port-in ${connectFromId && connectFromId !== n.id ? "pulse" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (connectFromId) handlePortConnect(n.id);
                      }}
                    />
                  )}
                  <div className="bt-node-head">
                    <span className="bt-type-tag">{n.category.toUpperCase()}</span>
                    <span className="muted-txt mono">{n.kind}</span>
                    {st && st !== "Unvisited" && (
                      <span className={`bt-eval-tag ${st === "Pass" ? "Success" : "Failure"}`}>
                        {st === "Pass" ? "✓" : "✗"}
                      </span>
                    )}
                  </div>
                  <div className="bt-node-label" title={n.label}>{n.label}</div>
                  <div
                    className={`tr-port tr-port-out ${connectFromId === n.id ? "active" : ""}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConnectFromId(n.id);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* 右栏：节点参数配置与 scripts/events.txt 预览 */}
        {layout.showRight && (
          <>
            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, rightWidth: prev.rightWidth - dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, rightWidth: DEFAULT_LAYOUT.rightWidth }))}
            />
            <div className="bt-right" style={{ width: layout.rightWidth }}>
              <div className="panel-head-row">
                <h3 style={{ margin: 0 }}>触发节点属性与 WSF 生成</h3>
                <button className="panel-collapse-btn" onClick={() => onChangeLayout({ ...layout, showRight: false })}>»</button>
              </div>
          {selectedNode ? (
            <div className="panel-card" style={{ marginTop: 4 }}>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <b>{selectedNode.id} ({selectedNode.category})</b>
                <button onClick={() => deleteNode(selectedNode.id)}>删除节点</button>
              </div>
              <div className="editor-kv">
                <label>
                  节点显示名称
                  <input value={selectedNode.label} onChange={(e) => updateSelectedNode({ label: e.target.value })} />
                </label>
                <label>
                  节点类型
                  <select
                    value={selectedNode.kind}
                    onChange={(e) => {
                      const def = ALL_TRIGGER_KIND_DEFS.find((d) => d.kind === e.target.value);
                      if (!def) return;
                      updateSelectedNode({
                        category: def.category,
                        kind: def.kind,
                        label: def.label,
                        params: { ...def.defaultParams },
                      });
                    }}
                  >
                    {ALL_TRIGGER_KIND_DEFS.filter((d) => d.category === selectedNode.category).map((d) => (
                      <option key={d.kind} value={d.kind}>{d.label}</option>
                    ))}
                  </select>
                </label>
                {renderNodeParamsEditor(selectedNode)}
              </div>

              <div style={{ marginTop: 8 }}>
                <div className="muted-txt" style={{ marginBottom: 4 }}>下游节点顺序（点击连线可断开）：</div>
                {selectedNode.next.map((cid, idx) => (
                  <div key={cid} className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                    <span className="mono">#{idx + 1} {nodeMap.get(cid)?.label || cid}</span>
                    <div className="editor-row">
                      <button onClick={() => moveChildOrder(selectedNode.id, idx, -1)}>↑</button>
                      <button onClick={() => moveChildOrder(selectedNode.id, idx, 1)}>↓</button>
                      <button onClick={() => removeEdge(selectedNode.id, cid)}>断开</button>
                    </div>
                  </div>
                ))}
                <button style={{ marginTop: 4 }} onClick={() => setConnectFromId(selectedNode.id)}>
                  + 连向下游节点
                </button>
              </div>
            </div>
          ) : (
            <div className="muted-txt" style={{ margin: "6px 0" }}>
              点击画布中的节点进行配置，或从左侧添加触发源/条件/动作。
            </div>
          )}

          <div className="editor-row" style={{ justifyContent: "space-between", marginTop: 10 }}>
            <b style={{ fontSize: 12 }}>scripts/events.txt 源码</b>
            <div className="editor-row">
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(eventsTxt);
                  setStatusMsg("已复制 scripts/events.txt 到剪贴板");
                }}
              >
                复制
              </button>
              <button
                onClick={() => {
                  const parsed = parseAfsimTriggerGraph(eventsTxt);
                  setNodes(parsed.nodes);
                  setStatusMsg("已从源码刷新触发器画布");
                }}
              >
                从源码刷新画布
              </button>
            </div>
          </div>
          {statusMsg && <div className="muted-txt" style={{ margin: "4px 0" }}>{statusMsg}</div>}
          <textarea
            className="yaml-textarea"
            style={{ minHeight: 220 }}
            value={eventsTxt}
            onChange={(e) => setEventsTxt(e.target.value)}
            spellCheck={false}
          />
            </div>
          </>
        )}
      </div>
    </div>
  );
};
