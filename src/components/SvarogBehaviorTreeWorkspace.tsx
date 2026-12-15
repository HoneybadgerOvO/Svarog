import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AFSIM_ACTION_TEMPLATES,
  AFSIM_CONDITION_TEMPLATES,
  autoLayoutBtNodes,
  generateSingleAfsimBehaviorTxt,
  makeAfsimBtTemplate,
  parseAfsimBehaviorsTxt,
} from "../afsim/btGenerator";
import type { AfsimBtGraph, AfsimBtNode, BtNodeType } from "../afsim/types";
import { isTauriRuntime, pickFile, saveFileDialog, tauriInvoke } from "../tauriBridge";
import { clampLayout, DEFAULT_LAYOUT, type LayoutState, type LayoutUpdater, SplitHandle } from "./ResizableLayout";

type EvalStatus = "Success" | "Failure" | "Unvisited";

interface SandboxState {
  rwrAlert: "None" | "Search" | "Lock" | "Launch" | "ArmInbound";
  hasAmmo: boolean;
  hostileInDlz: boolean;
  threatWithinMar: boolean;
  missileInFlight: boolean;
  hasCecTrack: boolean;
  hasSubsurfaceTrack: boolean;
  hasMaldAmmo: boolean;
}

const NODE_W = 166;
const NODE_H = 62;

interface Props {
  behaviorFiles: string[];
  projectTrees: AfsimBtGraph[];
  layout: LayoutState;
  onChangeLayout: (next: LayoutUpdater) => void;
  onSavedBehaviorFile: (fileName: string) => void;
  onSyncTreeToProject: (tree: AfsimBtGraph) => void;
}

export const SvarogBehaviorTreeWorkspace: React.FC<Props> = ({
  behaviorFiles,
  projectTrees,
  layout,
  onChangeLayout,
  onSavedBehaviorFile,
  onSyncTreeToProject,
}) => {
  const initial = useMemo(
    () => projectTrees[0] || makeAfsimBtTemplate("bvr_crank_drag"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [treeName, setTreeName] = useState(initial.name);
  const [fileName, setFileName] = useState(`${initial.name}.txt`);
  const [selectedExisting, setSelectedExisting] = useState(behaviorFiles[0] || "");
  const [rootId, setRootId] = useState(initial.rootId);
  const [nodes, setNodes] = useState<AfsimBtNode[]>(initial.nodes);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(initial.rootId);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);

  const [txtPreview, setTxtPreview] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const [sandbox, setSandbox] = useState<SandboxState>({
    rwrAlert: "None",
    hasAmmo: true,
    hostileInDlz: true,
    threatWithinMar: false,
    missileInFlight: false,
    hasCecTrack: false,
    hasSubsurfaceTrack: false,
    hasMaldAmmo: true,
  });
  const [dryStatuses, setDryStatuses] = useState<Record<string, EvalStatus>>({});
  const [dryEdges, setDryEdges] = useState<Set<string>>(new Set());
  const [dryCommands, setDryCommands] = useState<string[]>([]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);

  useEffect(() => {
    setTxtPreview(generateSingleAfsimBehaviorTxt({ name: treeName, rootId, nodes }));
  }, [treeName, rootId, nodes]);

  useEffect(() => {
    if (behaviorFiles.length > 0 && !behaviorFiles.includes(selectedExisting)) {
      setSelectedExisting(behaviorFiles[0]);
    }
  }, [behaviorFiles, selectedExisting]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = nodeMap.get(selectedNodeId) || null;

  function loadTemplate(tpl: string) {
    const g = makeAfsimBtTemplate(tpl);
    setTreeName(g.name);
    setFileName(`${g.name}.txt`);
    setRootId(g.rootId);
    setNodes(g.nodes);
    setSelectedNodeId(g.rootId);
    setConnectFromId(null);
    setDryStatuses({});
    setDryEdges(new Set());
    setStatusMsg(`已载入 AFSIM 模板 ${tpl}`);
  }

  function loadFromProjectTree(name: string) {
    const found = projectTrees.find((t) => t.name === name);
    if (!found) return;
    setTreeName(found.name);
    setFileName(`${found.name}.txt`);
    setRootId(found.rootId);
    setNodes(found.nodes);
    setSelectedNodeId(found.rootId);
    setStatusMsg(`已从当前场景加载行为树 ${found.name}`);
  }

  function addNode(type: BtNodeType, key?: string, label?: string) {
    const id = `n_${Math.random().toString(36).slice(2, 7)}`;
    const offset = (nodes.length % 6) * 28;
    const newNode: AfsimBtNode = {
      id,
      type,
      key,
      label: label || (type === "selector" ? "Selector (?)" : type === "sequence" ? "Sequence (→)" : "Inverter (!)"),
      x: 120 + offset,
      y: 120 + offset,
      children: [],
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
  }

  function deleteNode(id: string) {
    setNodes((prev) =>
      prev
        .filter((n) => n.id !== id)
        .map((n) => ({ ...n, children: n.children.filter((c) => c !== id) }))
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
      if (n) stack.push(...n.children);
    }
    return false;
  }

  function handlePortConnect(targetId: string) {
    if (!connectFromId) return;
    const src = nodeMap.get(connectFromId);
    if (!src || (src.type !== "selector" && src.type !== "sequence" && src.type !== "inverter")) {
      setConnectFromId(null);
      return;
    }
    if (wouldCreateCycle(connectFromId, targetId)) {
      setStatusMsg("拒绝连线：检测到环路 (DAG 约束)");
      setConnectFromId(null);
      return;
    }
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== connectFromId) return n;
        if (n.type === "inverter") return { ...n, children: [targetId] };
        if (n.children.includes(targetId)) return n;
        return { ...n, children: [...n.children, targetId] };
      })
    );
    setConnectFromId(null);
  }

  function removeEdge(parentId: string, childId: string) {
    setNodes((prev) =>
      prev.map((n) => (n.id === parentId ? { ...n, children: n.children.filter((c) => c !== childId) } : n))
    );
  }

  function moveChildOrder(parentId: string, idx: number, dir: -1 | 1) {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== parentId) return n;
        const arr = [...n.children];
        const next = idx + dir;
        if (next < 0 || next >= arr.length) return n;
        [arr[idx], arr[next]] = [arr[next], arr[idx]];
        return { ...n, children: arr };
      })
    );
  }

  function runDrySandbox() {
    const statuses: Record<string, EvalStatus> = {};
    const activeEdges = new Set<string>();
    const cmds: string[] = [];

    function evalCond(key: string): boolean {
      switch (key) {
        case "rwr_launch_or_lock":
          return sandbox.rwrAlert === "Lock" || sandbox.rwrAlert === "Launch" || sandbox.rwrAlert === "ArmInbound";
        case "rwr_arm_inbound":
          return sandbox.rwrAlert === "ArmInbound";
        case "has_ammo":
          return sandbox.hasAmmo;
        case "has_confirmed_hostile_in_dlz":
          return sandbox.hostileInDlz;
        case "has_threat_within_mar":
          return sandbox.threatWithinMar;
        case "has_missile_in_flight":
          return sandbox.missileInFlight;
        case "has_cec_track":
          return sandbox.hasCecTrack;
        case "has_subsurface_track":
          return sandbox.hasSubsurfaceTrack;
        case "has_mald_ammo":
          return sandbox.hasMaldAmmo;
        default:
          return false;
      }
    }

    function tick(id: string, guard: Set<string>): EvalStatus {
      if (guard.has(id)) return "Failure";
      const n = nodeMap.get(id);
      if (!n) return "Failure";
      guard.add(id);

      let res: EvalStatus = "Failure";
      if (n.type === "condition") {
        res = evalCond(n.key || "") ? "Success" : "Failure";
      } else if (n.type === "action") {
        cmds.push(n.key || n.label);
        res = "Success";
      } else if (n.type === "inverter") {
        const cid = n.children[0];
        if (cid) {
          activeEdges.add(`${id}->${cid}`);
          const cr = tick(cid, new Set(guard));
          res = cr === "Success" ? "Failure" : "Success";
        }
      } else if (n.type === "selector") {
        for (const cid of n.children) {
          activeEdges.add(`${id}->${cid}`);
          if (tick(cid, new Set(guard)) === "Success") {
            res = "Success";
            break;
          }
        }
      } else if (n.type === "sequence") {
        res = n.children.length > 0 ? "Success" : "Failure";
        for (const cid of n.children) {
          activeEdges.add(`${id}->${cid}`);
          if (tick(cid, new Set(guard)) !== "Success") {
            res = "Failure";
            break;
          }
        }
      }
      statuses[id] = res;
      return res;
    }

    tick(rootId, new Set());
    setDryStatuses(statuses);
    setDryEdges(activeEdges);
    setDryCommands(cmds);
    setStatusMsg(`沙箱试跑完成 -> 输出动作: ${cmds.join(", ") || "无动作"}`);
  }

  async function handleLoadFile() {
    if (!selectedExisting) return;
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法读取 behaviors/*.txt");
      return;
    }
    try {
      const txt = await tauriInvoke<string>("read_behavior_file", { fileName: selectedExisting });
      const parsed = parseAfsimBehaviorsTxt(txt);
      if (parsed.length > 0) {
        const g = parsed[0];
        setTreeName(g.name);
        setFileName(selectedExisting);
        setRootId(g.rootId);
        setNodes(g.nodes);
        setSelectedNodeId(g.rootId);
        setStatusMsg(`已加载行为树 ${selectedExisting}`);
      } else {
        setTxtPreview(txt);
        setStatusMsg("未能识别 behavior_tree 结构，已显示源码");
      }
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleBrowseImportTxt() {
    if (!isTauriRuntime()) {
      setStatusMsg("仅桌面端支持通过资源管理器导入外部 .txt");
      return;
    }
    try {
      const path = await pickFile("导入 AFSIM 行为树 (.txt)", "AFSIM 行为树 (*.txt)", "*.txt");
      if (!path) return;
      const txt = await tauriInvoke<string>("read_external_txt_file", { filePath: path });
      const parsed = parseAfsimBehaviorsTxt(txt);
      if (parsed.length > 0) {
        const g = parsed[0];
        setTreeName(g.name);
        setFileName(path.split(/[\\/]/).pop() || `${g.name}.txt`);
        setRootId(g.rootId);
        setNodes(g.nodes);
        setSelectedNodeId(g.rootId);
        setStatusMsg(`已从 ${path} 导入行为树 ${g.name}`);
      } else {
        setTxtPreview(txt);
        setStatusMsg("未解析到 behavior_tree 结构，已载入源码");
      }
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleBrowseExportTxt() {
    if (!isTauriRuntime()) {
      setStatusMsg("仅桌面端支持通过资源管理器另存为 .txt");
      return;
    }
    try {
      const path = await saveFileDialog(
        "导出 AFSIM 行为树 (.txt)",
        fileName || `${treeName}.txt`,
        "AFSIM 行为树 (*.txt)",
        "*.txt"
      );
      if (!path) return;
      const msg = await tauriInvoke<string>("write_external_txt_file", {
        filePath: path,
        content: txtPreview,
      });
      setStatusMsg(msg);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleSaveFile() {
    if (!fileName.endsWith(".txt")) {
      setStatusMsg("文件名必须以 .txt 结尾");
      return;
    }
    const curGraph: AfsimBtGraph = { name: treeName, rootId, nodes };
    onSyncTreeToProject(curGraph);
    if (!isTauriRuntime()) {
      setStatusMsg(`已同步行为树 ${treeName} 到当前场景（桌面端可写入 behaviors/${fileName}）`);
      return;
    }
    try {
      const msg = await tauriInvoke<string>("save_behavior_file", {
        fileName,
        content: txtPreview,
      });
      setStatusMsg(`${msg}，并已同步至当前场景`);
      onSavedBehaviorFile(fileName);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  function onNodeMouseDown(e: React.MouseEvent, n: AfsimBtNode) {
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
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, x: nx, y: ny } : n)));
  }

  const canvasW = Math.max(1240, ...nodes.map((n) => n.x + NODE_W + 80));
  const canvasH = Math.max(660, ...nodes.map((n) => n.y + NODE_H + 80));

  return (
    <div className="bt-shell" onMouseUp={() => { dragRef.current = null; }}>
      <div className="bt-toolbar">
        <select value={selectedExisting} onChange={(e) => setSelectedExisting(e.target.value)}>
          {behaviorFiles.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <button onClick={handleLoadFile}>读取行为树文件</button>
        <button onClick={() => void handleBrowseImportTxt()}>浏览导入 .txt...</button>

        <select value="" onChange={(e) => { if (e.target.value) loadFromProjectTree(e.target.value); }}>
          <option value="">从当前场景载入...</option>
          {projectTrees.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>

        <select value="" onChange={(e) => { if (e.target.value) loadTemplate(e.target.value); }}>
          <option value="">展开战术模板...</option>
          <option value="bvr_crank_drag">BVR Crank/Drag</option>
          <option value="sead_wild_weasel">SEAD 野鼬鼠</option>
          <option value="iads_defend">IADS 防空反辐射</option>
          <option value="aaw_cec_escort">舰艇防空护航</option>
          <option value="asw_hunter_killer">潜艇反潜猎杀</option>
        </select>

        <button onClick={() => setNodes((p) => autoLayoutBtNodes(rootId, p))}>自动树形排布</button>
        <label className="muted-txt">
          文件名：<input value={fileName} onChange={(e) => setFileName(e.target.value)} style={{ width: 155 }} />
        </label>
        <span style={{ marginLeft: "auto" }} />
        <button onClick={() => {
          onSyncTreeToProject({ name: treeName, rootId, nodes });
          setStatusMsg(`已同步 ${treeName} 到当前场景 behaviors/behaviors.txt`);
        }}>
          同步至当前场景
        </button>
        <button onClick={() => void handleBrowseExportTxt()}>另存为 .txt...</button>
        <button className="btn-primary" onClick={handleSaveFile}>保存至库</button>
      </div>

      {connectFromId && (
        <div className="bt-banner">
          正在从 <b>{connectFromId}</b> 连线：请点击目标子节点的顶部端口（点击空白取消）
        </div>
      )}

      <div className="bt-flex">
        {!layout.showLeft && (
          <button
            className="collapse-restore-left"
            onClick={() => onChangeLayout({ ...layout, showLeft: true })}
          >
            » 节点库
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

        {layout.showLeft && (
          <>
            <div className="bt-left" style={{ width: layout.leftWidth }}>
              <div className="panel-head-row">
                <b style={{ fontSize: 12 }}>BT 组件库</b>
                <button className="panel-collapse-btn" onClick={() => onChangeLayout({ ...layout, showLeft: false })}>«</button>
              </div>
          <h3>控制流节点</h3>
          <div className="bt-btn-col">
            <button onClick={() => addNode("selector")}>+ Selector 选择器 (?)</button>
            <button onClick={() => addNode("sequence")}>+ Sequence 顺序器 (→)</button>
            <button onClick={() => addNode("inverter")}>+ Inverter 取反器 (!)</button>
          </div>

          <h3 style={{ marginTop: 12 }}>条件节点 (precondition)</h3>
          <div className="bt-btn-col">
            {AFSIM_CONDITION_TEMPLATES.map((c) => (
              <button key={c.key} onClick={() => addNode("condition", c.key, c.label)}>+ {c.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 12 }}>动作节点 (execute)</h3>
          <div className="bt-btn-col">
            {AFSIM_ACTION_TEMPLATES.map((a) => (
              <button key={a.key} onClick={() => addNode("action", a.key, a.label)}>+ {a.label}</button>
            ))}
          </div>

          <h3 style={{ marginTop: 12 }}>黑板沙箱 Dry-Run</h3>
          <div className="panel-card" style={{ padding: 8 }}>
            <label className="muted-txt" style={{ display: "block", marginBottom: 6 }}>
              RWR 告警：
              <select
                value={sandbox.rwrAlert}
                onChange={(e) => setSandbox({ ...sandbox, rwrAlert: e.target.value as SandboxState["rwrAlert"] })}
                style={{ width: "100%", marginTop: 3 }}
              >
                <option value="None">None</option>
                <option value="Search">Search</option>
                <option value="Lock">Lock</option>
                <option value="Launch">Launch</option>
                <option value="ArmInbound">ArmInbound</option>
              </select>
            </label>
            <div className="bt-sandbox-checks">
              <label><input type="checkbox" checked={sandbox.hasAmmo} onChange={(e) => setSandbox({ ...sandbox, hasAmmo: e.target.checked })} /> has_ammo</label>
              <label><input type="checkbox" checked={sandbox.hostileInDlz} onChange={(e) => setSandbox({ ...sandbox, hostileInDlz: e.target.checked })} /> hostile_in_dlz</label>
              <label><input type="checkbox" checked={sandbox.threatWithinMar} onChange={(e) => setSandbox({ ...sandbox, threatWithinMar: e.target.checked })} /> threat_within_mar</label>
              <label><input type="checkbox" checked={sandbox.missileInFlight} onChange={(e) => setSandbox({ ...sandbox, missileInFlight: e.target.checked })} /> missile_in_flight</label>
              <label><input type="checkbox" checked={sandbox.hasSubsurfaceTrack} onChange={(e) => setSandbox({ ...sandbox, hasSubsurfaceTrack: e.target.checked })} /> subsurface_track</label>
            </div>
            <button onClick={runDrySandbox} style={{ width: "100%", marginTop: 8 }}>单步试跑</button>
            {dryCommands.length > 0 && (
              <div className="badge-ok" style={{ marginTop: 6, display: "inline-block" }}>
                动作: {dryCommands.join(", ")}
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

        <div
          ref={canvasRef}
          className="bt-canvas"
          onMouseMove={onCanvasMouseMove}
          onClick={() => { if (connectFromId) setConnectFromId(null); }}
        >
          <div style={{ position: "relative", width: canvasW, height: canvasH }}>
            <svg width={canvasW} height={canvasH} className="bt-svg-layer">
              {nodes.flatMap((parent) =>
                parent.children.map((cid, cIdx) => {
                  const child = nodeMap.get(cid);
                  if (!child) return null;
                  const x1 = parent.x + NODE_W / 2;
                  const y1 = parent.y + NODE_H;
                  const x2 = child.x + NODE_W / 2;
                  const y2 = child.y;
                  const dy = Math.max(40, Math.abs(y2 - y1) * 0.55);
                  const d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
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
              const isRoot = n.id === rootId;
              const isSel = n.id === selectedNodeId;
              const canHaveChildren = n.type === "selector" || n.type === "sequence" || n.type === "inverter";
              return (
                <div
                  key={n.id}
                  className={`bt-node bt-${n.type} ${isSel ? "selected" : ""} ${st ? `eval-${st}` : ""}`}
                  style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
                  onMouseDown={(e) => onNodeMouseDown(e, n)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (connectFromId) handlePortConnect(n.id);
                    else setSelectedNodeId(n.id);
                  }}
                >
                  <div
                    className={`bt-port bt-port-in ${connectFromId && connectFromId !== n.id ? "pulse" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (connectFromId) handlePortConnect(n.id);
                    }}
                  />
                  <div className="bt-node-head">
                    <span className="bt-type-tag">{n.type.toUpperCase()}</span>
                    {isRoot && <span className="bt-root-tag">ROOT</span>}
                    {st && st !== "Unvisited" && <span className={`bt-eval-tag ${st}`}>{st === "Success" ? "✓" : "✗"}</span>}
                  </div>
                  <div className="bt-node-label" title={n.key || n.id}>{n.label}</div>
                  {canHaveChildren && (
                    <div
                      className={`bt-port bt-port-out ${connectFromId === n.id ? "active" : ""}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConnectFromId(n.id);
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {layout.showRight && (
          <>
            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, rightWidth: prev.rightWidth - dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, rightWidth: DEFAULT_LAYOUT.rightWidth }))}
            />
            <div className="bt-right" style={{ width: layout.rightWidth }}>
              <div className="panel-head-row">
                <h3 style={{ margin: 0 }}>AFSIM 行为树属性与源码</h3>
                <button className="panel-collapse-btn" onClick={() => onChangeLayout({ ...layout, showRight: false })}>»</button>
              </div>
          <div className="editor-kv">
            <label>行为树名称 (processor &lt;name&gt;_PROC)<input value={treeName} onChange={(e) => setTreeName(e.target.value)} /></label>
          </div>
          {selectedNode && (
            <div className="panel-card" style={{ marginTop: 8 }}>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <b>节点: {selectedNode.id}</b>
                <div className="editor-row">
                  <button onClick={() => setRootId(selectedNode.id)}>设为根</button>
                  <button onClick={() => deleteNode(selectedNode.id)}>删除</button>
                </div>
              </div>
              <div className="editor-kv">
                <label>
                  显示名称
                  <input
                    value={selectedNode.label}
                    onChange={(e) =>
                      setNodes((p) => p.map((x) => (x.id === selectedNode.id ? { ...x, label: e.target.value } : x)))
                    }
                  />
                </label>
                {(selectedNode.type === "condition" || selectedNode.type === "action") && (
                  <>
                    <label>
                      模板键名
                      <select
                        value={selectedNode.key || ""}
                        onChange={(e) =>
                          setNodes((p) => p.map((x) => (x.id === selectedNode.id ? { ...x, key: e.target.value } : x)))
                        }
                      >
                        {(selectedNode.type === "condition" ? AFSIM_CONDITION_TEMPLATES : AFSIM_ACTION_TEMPLATES).map((k) => (
                          <option key={k.key} value={k.key}>{k.key} ({k.label})</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      自定义 WSF 脚本覆盖 (可选)
                      <textarea
                        rows={2}
                        className="mono"
                        value={
                          selectedNode.type === "condition"
                            ? selectedNode.customConditionScript || ""
                            : selectedNode.customActionScript || ""
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          setNodes((p) =>
                            p.map((x) =>
                              x.id === selectedNode.id
                                ? selectedNode.type === "condition"
                                  ? { ...x, customConditionScript: val }
                                  : { ...x, customActionScript: val }
                                : x
                            )
                          );
                        }}
                        placeholder="留空则使用默认 WSF 脚本映射"
                      />
                    </label>
                  </>
                )}
              </div>

              {(selectedNode.type === "selector" || selectedNode.type === "sequence" || selectedNode.type === "inverter") && (
                <div style={{ marginTop: 8 }}>
                  <div className="muted-txt" style={{ marginBottom: 4 }}>子节点执行顺序：</div>
                  {selectedNode.children.map((cid, idx) => (
                    <div key={cid} className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                      <span className="mono">#{idx + 1} {cid}</span>
                      <div className="editor-row">
                        <button onClick={() => moveChildOrder(selectedNode.id, idx, -1)}>↑</button>
                        <button onClick={() => moveChildOrder(selectedNode.id, idx, 1)}>↓</button>
                        <button onClick={() => removeEdge(selectedNode.id, cid)}>断开</button>
                      </div>
                    </div>
                  ))}
                  <button style={{ marginTop: 4 }} onClick={() => setConnectFromId(selectedNode.id)}>+ 从画布连向子节点</button>
                </div>
              )}
            </div>
          )}

          <div className="editor-row" style={{ justifyContent: "space-between", marginTop: 10 }}>
            <b style={{ fontSize: 12 }}>AFSIM behavior_tree .txt 源码</b>
            <button
              onClick={() => {
                const parsed = parseAfsimBehaviorsTxt(txtPreview);
                if (parsed.length > 0) {
                  const g = parsed[0];
                  setTreeName(g.name);
                  setRootId(g.rootId);
                  setNodes(g.nodes);
                  setStatusMsg("已从 .txt 源码反向刷新节点画布");
                }
              }}
            >
              从源码刷新画布
            </button>
          </div>
          {statusMsg && <div className="muted-txt" style={{ margin: "4px 0" }}>{statusMsg}</div>}
          <textarea
            className="yaml-textarea"
            style={{ minHeight: 220 }}
            value={txtPreview}
            onChange={(e) => setTxtPreview(e.target.value)}
            spellCheck={false}
          />
            </div>
          </>
        )}
      </div>
    </div>
  );
};
