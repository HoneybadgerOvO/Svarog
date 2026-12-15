import { sanitizeAfsimIdent } from "./coords";
import type { AfsimBtGraph, AfsimBtNode } from "./types";

export const AFSIM_CONDITION_TEMPLATES: {
  key: string;
  label: string;
  script: string;
}[] = [
  {
    key: "rwr_launch_or_lock",
    label: "RWR 发射/锁定告警",
    script: "return PLATFORM.AuxDataBool(\"rwr_threat_active\");",
  },
  {
    key: "rwr_arm_inbound",
    label: "RWR 反辐射来袭告警",
    script: "return PLATFORM.AuxDataBool(\"arm_inbound\");",
  },
  {
    key: "has_ammo",
    label: "武器备弹 > 0",
    script: "return (PLATFORM.WeaponCount() > 0 && PLATFORM.WeaponEntry(0).QuantityRemaining() > 0);",
  },
  {
    key: "has_confirmed_hostile_in_dlz",
    label: "DLZ 内确认敌目标",
    script: "WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) return true; } return false;",
  },
  {
    key: "has_subsurface_track",
    label: "水下潜艇航迹",
    script: "WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) return true; } return false;",
  },
  {
    key: "has_missile_in_flight",
    label: "本机导弹在飞中",
    script: "return PLATFORM.AuxDataInt(\"active_missiles\") > 0;",
  },
  {
    key: "has_threat_within_mar",
    label: "威胁进入 MAR (<45km)",
    script: "WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) return true; } return false;",
  },
  {
    key: "has_cec_track",
    label: "存在共享火控航迹",
    script: "WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) return true; } return false;",
  },
  {
    key: "has_mald_ammo",
    label: "诱饵/干扰余量 > 0",
    script: "return PLATFORM.AuxDataInt(\"decoy_qty\") > 0;",
  },
];

export const AFSIM_ACTION_TEMPLATES: {
  key: string;
  label: string;
  script: string;
}[] = [
  {
    key: "execute_notch_and_chaff",
    label: "Notch + 抛箔条规避",
    script: "PLATFORM.TurnToHeading(PLATFORM.Heading() + 90.0);",
  },
  {
    key: "execute_emcon_shutdown",
    label: "EMCON 雷达关机",
    script: "if (PLATFORM.SensorCount() > 0) { PLATFORM.SensorEntry(0).TurnOff(); }",
  },
  {
    key: "execute_crank",
    label: "45° Crank 偏置机动",
    script: "PLATFORM.TurnToHeading(PLATFORM.Heading() + 45.0);",
  },
  {
    key: "execute_drag",
    label: "180° Drag 拖带撤离",
    script: "PLATFORM.TurnToHeading(PLATFORM.Heading() + 180.0);",
  },
  {
    key: "release_mald_screen",
    label: "释放诱饵/压制干扰",
    script: "if (PLATFORM.WeaponCount() > 1) { PLATFORM.WeaponEntry(1).TurnOn(); }",
  },
  {
    key: "fire_torpedo_best_sub",
    label: "发射反潜鱼雷",
    script: "if (PLATFORM.WeaponCount() > 0 && PLATFORM.WeaponEntry(0).QuantityRemaining() > 0) { WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) { PLATFORM.WeaponEntry(0).Fire(t); break; } } }",
  },
  {
    key: "fire_best_hostile",
    label: "向最优航迹开火",
    script: "if (PLATFORM.WeaponCount() > 0 && PLATFORM.WeaponEntry(0).QuantityRemaining() > 0) { WsfLocalTrackList tl = PLATFORM.MasterTrackList(); for (int i = 0; i < tl.Count(); i += 1) { WsfLocalTrack t = tl.Entry(i); if (t.SideValid() && t.Side() != PLATFORM.Side() && (!t.Target().IsValid() || t.Target().Icon() != \"missile\")) { PLATFORM.WeaponEntry(0).Fire(t); break; } } }",
  },
  {
    key: "drop_sonobuoy_screen",
    label: "展开声呐探测",
    script: "if (PLATFORM.SensorCount() > 0) { PLATFORM.SensorEntry(0).TurnOn(); }",
  },
  {
    key: "follow_cap_route",
    label: "保持预设航线巡航",
    script: "PLATFORM.FollowRoute(PLATFORM.Route());",
  },
];

const COND_SCRIPT_MAP = new Map(AFSIM_CONDITION_TEMPLATES.map((c) => [c.key, c.script]));
const ACT_SCRIPT_MAP = new Map(AFSIM_ACTION_TEMPLATES.map((a) => [a.key, a.script]));

export function makeAfsimBtTemplate(tpl: string): AfsimBtGraph {
  if (tpl === "sead_wild_weasel") {
    return {
      name: "sead_wild_weasel",
      rootId: "n_root",
      nodes: [
        { id: "n_root", type: "selector", label: "SEAD 顶层决策", x: 340, y: 24, children: ["n_def", "n_atk", "n_route"] },
        { id: "n_def", type: "sequence", label: "防空威胁规避", x: 60, y: 150, children: ["n_rwr", "n_notch"] },
        { id: "n_rwr", type: "condition", key: "rwr_launch_or_lock", label: "RWR 锁定/发射", x: 10, y: 290, children: [] },
        { id: "n_notch", type: "action", key: "execute_notch_and_chaff", label: "Notch + 抛箔条", x: 195, y: 290, children: [] },
        { id: "n_atk", type: "sequence", label: "HARM 反辐射打击", x: 340, y: 150, children: ["n_dlz", "n_ammo", "n_fire"] },
        { id: "n_dlz", type: "condition", key: "has_confirmed_hostile_in_dlz", label: "射程内辐射源", x: 380, y: 290, children: [] },
        { id: "n_ammo", type: "condition", key: "has_ammo", label: "尚有 HARM", x: 560, y: 290, children: [] },
        { id: "n_fire", type: "action", key: "fire_best_hostile", label: "发射 HARM", x: 740, y: 290, children: [] },
        { id: "n_route", type: "action", key: "follow_cap_route", label: "按航线突防", x: 640, y: 150, children: [] },
      ],
    };
  }
  if (tpl === "iads_defend") {
    return {
      name: "iads_defend",
      rootId: "i_root",
      nodes: [
        { id: "i_root", type: "selector", label: "IADS 防空阵地", x: 260, y: 30, children: ["i_emcon", "i_fire_seq"] },
        { id: "i_emcon", type: "sequence", label: "反 ARM 抗毁静默", x: 80, y: 170, children: ["i_arm", "i_off"] },
        { id: "i_arm", type: "condition", key: "rwr_arm_inbound", label: "ARM 来袭告警", x: 20, y: 320, children: [] },
        { id: "i_off", type: "action", key: "execute_emcon_shutdown", label: "EMCON 关机", x: 200, y: 320, children: [] },
        { id: "i_fire_seq", type: "sequence", label: "拦截来袭目标", x: 440, y: 170, children: ["i_dlz", "i_ammo", "i_fire"] },
        { id: "i_dlz", type: "condition", key: "has_confirmed_hostile_in_dlz", label: "DLZ 内确认目标", x: 390, y: 320, children: [] },
        { id: "i_ammo", type: "condition", key: "has_ammo", label: "尚有防空弹", x: 570, y: 320, children: [] },
        { id: "i_fire", type: "action", key: "fire_best_hostile", label: "发射防空弹", x: 750, y: 320, children: [] },
      ],
    };
  }
  if (tpl === "aaw_cec_escort") {
    return {
      name: "aaw_cec_escort",
      rootId: "c_root",
      nodes: [
        { id: "c_root", type: "selector", label: "舰艇防空护航", x: 260, y: 30, children: ["c_loc", "c_nav"] },
        { id: "c_loc", type: "sequence", label: "雷达航迹拦截", x: 140, y: 170, children: ["c_dlz", "c_ammo", "c_fire"] },
        { id: "c_dlz", type: "condition", key: "has_confirmed_hostile_in_dlz", label: "射程内空中目标", x: 20, y: 320, children: [] },
        { id: "c_ammo", type: "condition", key: "has_ammo", label: "VLS 备弹充足", x: 200, y: 320, children: [] },
        { id: "c_fire", type: "action", key: "fire_best_hostile", label: "发射防空弹", x: 380, y: 320, children: [] },
        { id: "c_nav", type: "action", key: "follow_cap_route", label: "按编队航线机动", x: 480, y: 170, children: [] },
      ],
    };
  }
  if (tpl === "asw_hunter_killer") {
    return {
      name: "asw_hunter_killer",
      rootId: "s_root",
      nodes: [
        { id: "s_root", type: "selector", label: "潜艇猎杀决策", x: 250, y: 30, children: ["s_atk", "s_patrol"] },
        { id: "s_atk", type: "sequence", label: "鱼雷攻击水下/水面目标", x: 110, y: 170, children: ["s_sub", "s_ammo", "s_torp"] },
        { id: "s_sub", type: "condition", key: "has_subsurface_track", label: "声呐接触航迹", x: 10, y: 320, children: [] },
        { id: "s_ammo", type: "condition", key: "has_ammo", label: "尚有鱼雷", x: 190, y: 320, children: [] },
        { id: "s_torp", type: "action", key: "fire_torpedo_best_sub", label: "发射 MK-48 鱼雷", x: 370, y: 320, children: [] },
        { id: "s_patrol", type: "action", key: "follow_cap_route", label: "静默巡逻", x: 460, y: 170, children: [] },
      ],
    };
  }
  // Default: bvr_crank_drag
  return {
    name: "bvr_crank_drag",
    rootId: "b_root",
    nodes: [
      { id: "b_root", type: "selector", label: "BVR 战斗机条令", x: 330, y: 24, children: ["b_def", "b_crk", "b_atk", "b_cap"] },
      { id: "b_def", type: "sequence", label: "导弹告警规避", x: 40, y: 150, children: ["b_rwr", "b_notch"] },
      { id: "b_rwr", type: "condition", key: "rwr_launch_or_lock", label: "RWR 发射告警", x: 10, y: 295, children: [] },
      { id: "b_notch", type: "action", key: "execute_notch_and_chaff", label: "Notch + 抛箔条", x: 185, y: 295, children: [] },
      { id: "b_crk", type: "sequence", label: "Crank 雷达维持", x: 265, y: 150, children: ["b_mif", "b_not_mar", "b_crank"] },
      { id: "b_mif", type: "condition", key: "has_missile_in_flight", label: "本机导弹在飞", x: 240, y: 425, children: [] },
      { id: "b_not_mar", type: "inverter", label: "未进 MAR", x: 420, y: 295, children: ["b_mar"] },
      { id: "b_mar", type: "condition", key: "has_threat_within_mar", label: "威胁进 MAR", x: 420, y: 425, children: [] },
      { id: "b_crank", type: "action", key: "execute_crank", label: "45° Crank", x: 605, y: 295, children: [] },
      { id: "b_atk", type: "sequence", label: "中距迎敌发射", x: 515, y: 150, children: ["b_dlz", "b_ammo", "b_fire"] },
      { id: "b_dlz", type: "condition", key: "has_confirmed_hostile_in_dlz", label: "DLZ 内敌机", x: 645, y: 425, children: [] },
      { id: "b_ammo", type: "condition", key: "has_ammo", label: "尚有中距弹", x: 825, y: 425, children: [] },
      { id: "b_fire", type: "action", key: "fire_best_hostile", label: "发射 AIM-120", x: 1000, y: 425, children: [] },
      { id: "b_cap", type: "action", key: "follow_cap_route", label: "巡航警戒", x: 760, y: 150, children: [] },
    ],
  };
}

export function autoLayoutBtNodes(rootId: string, nodes: AfsimBtNode[]): AfsimBtNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depthMap = new Map<string, number>();
  const visited = new Set<string>();
  const queue: { id: string; depth: number }[] = [{ id: rootId, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    depthMap.set(cur.id, cur.depth);
    const node = byId.get(cur.id);
    if (node) {
      for (const cid of node.children) queue.push({ id: cid, depth: cur.depth + 1 });
    }
  }
  const byDepth = new Map<number, AfsimBtNode[]>();
  for (const n of nodes) {
    const d = depthMap.get(n.id) ?? 0;
    const arr = byDepth.get(d) || [];
    arr.push(n);
    byDepth.set(d, arr);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, arr] of byDepth.entries()) {
    arr.forEach((n, idx) => {
      pos.set(n.id, { x: 24 + idx * 195, y: 24 + d * 136 });
    });
  }
  return nodes.map((n) => ({
    ...n,
    x: pos.get(n.id)?.x ?? n.x,
    y: pos.get(n.id)?.y ?? n.y,
  }));
}

function getLeafBehaviorName(treePrefix: string, node: AfsimBtNode): string {
  return `${treePrefix}__${sanitizeAfsimIdent(node.id, "node")}`;
}

export function generateSingleAfsimBehaviorTxt(tree: AfsimBtGraph): string {
  const safeTree = sanitizeAfsimIdent(tree.name, "custom_bt");
  const nodeMap = new Map(tree.nodes.map((n) => [n.id, n]));
  const leafDefs: string[] = [];

  for (const n of tree.nodes) {
    if (n.type !== "condition" && n.type !== "action") continue;
    const bName = getLeafBehaviorName(safeTree, n);
    if (n.type === "condition") {
      const scriptBody =
        (n.customConditionScript || "").trim() ||
        COND_SCRIPT_MAP.get(n.key || "") ||
        "return true;";
      leafDefs.push(
        `behavior ${bName}`,
        `   // ${n.label} (condition: ${n.key || "custom"})`,
        `   precondition`,
        `      ${scriptBody}`,
        `   end_precondition`,
        `   execute`,
        `   end_execute`,
        `end_behavior`,
        ``
      );
    } else {
      const scriptBody =
        (n.customActionScript || "").trim() ||
        ACT_SCRIPT_MAP.get(n.key || "") ||
        "// no-op";
      leafDefs.push(
        `behavior ${bName}`,
        `   // ${n.label} (action: ${n.key || "custom"})`,
        `   precondition`,
        `      return true;`,
        `   end_precondition`,
        `   execute`,
        `      ${scriptBody}`,
        `   end_execute`,
        `end_behavior`,
        ``
      );
    }
  }

  const visited = new Set<string>();
  function emitTreeNode(nodeId: string, indent: string): string[] {
    if (visited.has(nodeId)) {
      return [`${indent}// cycle guard skipped ${nodeId}`];
    }
    const n = nodeMap.get(nodeId);
    if (!n) return [`${indent}// missing node ${nodeId}`];
    visited.add(nodeId);

    if (n.type === "condition" || n.type === "action") {
      return [`${indent}behavior_node ${getLeafBehaviorName(safeTree, n)}`];
    }
    const lines: string[] = [];
    if (n.type === "selector") {
      lines.push(`${indent}selector`);
      for (const cid of n.children) lines.push(...emitTreeNode(cid, `${indent}   `));
      lines.push(`${indent}end_selector`);
    } else if (n.type === "sequence") {
      lines.push(`${indent}sequence`);
      for (const cid of n.children) lines.push(...emitTreeNode(cid, `${indent}   `));
      lines.push(`${indent}end_sequence`);
    } else if (n.type === "inverter") {
      lines.push(`${indent}sequence // inverter: ${n.label}`);
      for (const cid of n.children.slice(0, 1)) {
        lines.push(...emitTreeNode(cid, `${indent}   `));
      }
      lines.push(`${indent}end_sequence`);
    }
    return lines;
  }

  const metaJson = JSON.stringify({
    name: safeTree,
    rootId: tree.rootId,
    nodes: tree.nodes,
  });

  const treeLines = emitTreeNode(tree.rootId, "      ");
  return [
    `// ============================================================================`,
    `// Behavior Tree: ${safeTree}`,
    `// @svarog-bt-meta ${metaJson}`,
    `// ============================================================================`,
    ...leafDefs,
    `processor ${safeTree}_PROC WSF_SCRIPT_PROCESSOR`,
    `   update_interval 1.0 sec`,
    `   behavior_tree`,
    ...treeLines,
    `   end_behavior_tree`,
    `end_processor`,
    ``,
  ].join("\n");
}

export function generateAfsimBehaviorsTxt(trees: AfsimBtGraph[]): string {
  const header = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Behavior Trees (behaviors/behaviors.txt)`,
    `// ============================================================================`,
    ``,
  ];
  if (trees.length === 0) {
    return [...header, `// (当前场景暂无自定义行为树定义)`, ``].join("\n");
  }
  return [...header, ...trees.map((t) => generateSingleAfsimBehaviorTxt(t))].join("\n");
}

export function parseAfsimBehaviorsTxt(txt: string): AfsimBtGraph[] {
  const results: AfsimBtGraph[] = [];
  const metaRegex = /^\/\/\s*@svarog-bt-meta\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(txt)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as AfsimBtGraph;
      if (parsed && parsed.name && Array.isArray(parsed.nodes)) {
        results.push(parsed);
      }
    } catch {
      // Ignore malformed metadata line and continue
    }
  }
  if (results.length > 0) return results;

  // Fallback structural parse when user writes raw AFSIM behavior_tree without Svarog metadata
  const lines = txt.split(/\r?\n/);
  let i = 0;
  let seq = 1;
  while (i < lines.length) {
    const clean = lines[i].replace(/\/\/.*$/, "").replace(/#.*$/, "").trim();
    const procMatch = clean.match(/^processor\s+([A-Za-z0-9_]+)/i);
    const procName = procMatch ? procMatch[1].replace(/_PROC$/i, "") : `parsed_bt_${seq}`;
    if (clean.toLowerCase() === "behavior_tree") {
      const nodes: AfsimBtNode[] = [];
      const stack: string[] = [];
      let rootId = "";
      let nid = 1;
      i++;
      while (i < lines.length) {
        const inner = lines[i].replace(/\/\/.*$/, "").replace(/#.*$/, "").trim();
        const low = inner.toLowerCase();
        if (low === "end_behavior_tree") break;
        if (low.startsWith("selector") || low.startsWith("sequence")) {
          const type = low.startsWith("selector") ? "selector" : "sequence";
          const id = `n_${nid++}`;
          const node: AfsimBtNode = {
            id,
            type,
            label: type === "selector" ? "Selector (?)" : "Sequence (→)",
            x: 100,
            y: 40,
            children: [],
          };
          nodes.push(node);
          if (!rootId) rootId = id;
          if (stack.length > 0) {
            const parent = nodes.find((x) => x.id === stack[stack.length - 1]);
            parent?.children.push(id);
          }
          stack.push(id);
        } else if (low === "end_selector" || low === "end_sequence") {
          stack.pop();
        } else if (low.startsWith("behavior_node")) {
          const toks = inner.split(/\s+/);
          const bname = toks[1] || `behavior_${nid}`;
          const id = `n_${nid++}`;
          const node: AfsimBtNode = {
            id,
            type: "action",
            key: "fire_best_hostile",
            label: bname,
            x: 100,
            y: 220,
            children: [],
          };
          nodes.push(node);
          if (!rootId) rootId = id;
          if (stack.length > 0) {
            const parent = nodes.find((x) => x.id === stack[stack.length - 1]);
            parent?.children.push(id);
          }
        }
        i++;
      }
      if (nodes.length > 0) {
        results.push({
          name: procName,
          rootId,
          nodes: autoLayoutBtNodes(rootId, nodes),
        });
        seq++;
      }
    }
    i++;
  }
  return results;
}
