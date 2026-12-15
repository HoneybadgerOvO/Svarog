import { parseCoordDeg, sanitizeAfsimIdent } from "./coords";
import type {
  AfsimPlatformDraft,
  AfsimScriptTrigger,
  AfsimTriggerGraph,
  AfsimTriggerNode,
  AfsimZoneDraft,
  TriggerNodeCategory,
} from "./types";

export interface TriggerKindDef {
  category: TriggerNodeCategory;
  kind: string;
  label: string;
  defaultParams: Record<string, string>;
}

export const TRIGGER_NODE_KINDS: TriggerKindDef[] = [
  {
    category: "trigger",
    kind: "at_time",
    label: "定时触发 (at_time)",
    defaultParams: { timeExpr: "15 sec", timeMode: "absolute" },
  },
  {
    category: "trigger",
    kind: "interval",
    label: "周期触发 (interval)",
    defaultParams: { intervalExpr: "5 sec" },
  },
  {
    category: "trigger",
    kind: "observer",
    label: "事件监听 (observer)",
    defaultParams: { observerEvent: "WEAPON_FIRED" },
  },
];

export const CONDITION_NODE_KINDS: TriggerKindDef[] = [
  {
    category: "condition",
    kind: "platform_alive",
    label: "平台存活",
    defaultParams: { platform: "Blue_F16C_Lead" },
  },
  {
    category: "condition",
    kind: "platform_in_zone",
    label: "平台进入区域 (Zone)",
    defaultParams: { platform: "Blue_F16C_Lead", zone: "SAM_MEZ_Red" },
  },
  {
    category: "condition",
    kind: "platform_distance_lt",
    label: "两平台距离 < 阈值",
    defaultParams: { platform: "Blue_F16C_Lead", targetPlatform: "Red_SA10_Battery", distanceKm: "80" },
  },
  {
    category: "condition",
    kind: "ammo_gt",
    label: "剩余弹药 > N",
    defaultParams: { platform: "Blue_F16C_Lead", minAmmo: "0" },
  },
  {
    category: "condition",
    kind: "time_gt",
    label: "仿真时间 > T (秒)",
    defaultParams: { timeSec: "30" },
  },
  {
    category: "condition",
    kind: "custom_cond",
    label: "自定义 WSF 条件",
    defaultParams: { customScript: "TIME_NOW > 10.0" },
  },
];

export const LOGIC_NODE_KINDS: TriggerKindDef[] = [
  {
    category: "logic",
    kind: "once_gate",
    label: "仅触发一次 (Once)",
    defaultParams: {},
  },
  {
    category: "logic",
    kind: "delay",
    label: "延时执行 (Delay)",
    defaultParams: { delaySec: "5" },
  },
];

export const ACTION_NODE_KINDS: TriggerKindDef[] = [
  {
    category: "action",
    kind: "sensor_on",
    label: "开启主雷达",
    defaultParams: { platform: "Red_EW_North" },
  },
  {
    category: "action",
    kind: "sensor_off",
    label: "关闭主雷达 (EMCON)",
    defaultParams: { platform: "Red_SA10_Battery" },
  },
  {
    category: "action",
    kind: "turn_heading",
    label: "改变航向",
    defaultParams: { platform: "Blue_F16C_Lead", headingDeg: "120" },
  },
  {
    category: "action",
    kind: "go_to_location",
    label: "飞往指定坐标",
    defaultParams: { platform: "Blue_F16C_Lead", lat: "24.50n", lon: "119.60e", altM: "8500" },
  },
  {
    category: "action",
    kind: "set_speed",
    label: "修改速度",
    defaultParams: { platform: "Blue_F16C_Lead", speedMps: "290" },
  },
  {
    category: "action",
    kind: "fire_weapon",
    label: "向主航迹发射武器",
    defaultParams: { platform: "Red_SA10_Battery" },
  },
  {
    category: "action",
    kind: "follow_route",
    label: "切换至预设航线",
    defaultParams: { platform: "Blue_F16C_Lead", routeName: "RT_Blue_F16C_Lead" },
  },
  {
    category: "action",
    kind: "delete_platform",
    label: "移除平台",
    defaultParams: { platform: "Red_EW_North" },
  },
  {
    category: "action",
    kind: "log_message",
    label: "打印日志消息",
    defaultParams: { message: "Trigger executed" },
  },
  {
    category: "action",
    kind: "custom_action",
    label: "自定义 WSF 动作",
    defaultParams: { customScript: 'writeln("[Svarog] custom action at ", TIME_NOW);' },
  },
];

export const ALL_TRIGGER_KIND_DEFS: TriggerKindDef[] = [
  ...TRIGGER_NODE_KINDS,
  ...CONDITION_NODE_KINDS,
  ...LOGIC_NODE_KINDS,
  ...ACTION_NODE_KINDS,
];

export function autoLayoutTriggerNodes(nodes: AfsimTriggerNode[]): AfsimTriggerNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roots = nodes.filter((n) => n.category === "trigger");
  const pos = new Map<string, { x: number; y: number }>();
  let nextRow = 0;

  function placeDfs(id: string, col: number, guard: Set<string>) {
    if (guard.has(id)) return;
    const node = byId.get(id);
    if (!node) return;
    guard.add(id);

    if (!pos.has(id)) {
      pos.set(id, { x: 26 + col * 228, y: 26 + nextRow * 102 });
    }
    if (node.next.length === 0) {
      nextRow++;
      return;
    }
    node.next.forEach((cid, idx) => {
      if (idx > 0 && !pos.has(cid)) {
        // Branch starts on subsequent row
      }
      placeDfs(cid, col + 1, new Set(guard));
    });
  }

  for (const r of roots) {
    const startRow = nextRow;
    placeDfs(r.id, 0, new Set());
    if (nextRow === startRow) nextRow++;
  }

  // Orphans (not reachable from trigger roots)
  for (const n of nodes) {
    if (!pos.has(n.id)) {
      pos.set(n.id, { x: 26, y: 26 + nextRow * 102 });
      nextRow++;
    }
  }

  return nodes.map((n) => ({
    ...n,
    x: pos.get(n.id)?.x ?? n.x,
    y: pos.get(n.id)?.y ?? n.y,
  }));
}

export function makeTriggerTemplate(
  tpl: string,
  platforms: AfsimPlatformDraft[] = [],
  zones: AfsimZoneDraft[] = []
): AfsimTriggerGraph {
  const blue0 = platforms.find((p) => p.side === "blue")?.name || "Blue_F16C_Lead";
  const redSam = platforms.find((p) => p.side === "red" && p.kind === "sam")?.name || "Red_SA10_Battery";
  const redEw = platforms.find((p) => p.side === "red" && p.kind === "ew_radar")?.name || "Red_EW_North";
  const zone0 = zones.find((z) => z.side === "red")?.name || zones[0]?.name || "SAM_MEZ_Red";

  if (tpl === "zone_ambush") {
    return {
      nodes: autoLayoutTriggerNodes([
        { id: "tr_1", category: "trigger", kind: "interval", label: "每 5 秒检查", x: 0, y: 0, next: ["c_1"], params: { intervalExpr: "5 sec" } },
        { id: "c_1", category: "condition", kind: "platform_in_zone", label: `${blue0} 进入 ${zone0}`, x: 0, y: 0, next: ["l_1"], params: { platform: blue0, zone: zone0 } },
        { id: "l_1", category: "logic", kind: "once_gate", label: "仅触发一次", x: 0, y: 0, next: ["a_1", "a_2"], params: {} },
        { id: "a_1", category: "action", kind: "sensor_on", label: `${redSam} 雷达开机`, x: 0, y: 0, next: [], params: { platform: redSam } },
        { id: "a_2", category: "action", kind: "fire_weapon", label: `${redSam} 发射防空弹`, x: 0, y: 0, next: [], params: { platform: redSam } },
      ]),
    };
  }

  if (tpl === "bvr_reposition") {
    return {
      nodes: autoLayoutTriggerNodes([
        { id: "tr_1", category: "trigger", kind: "at_time", label: "t = 45 秒", x: 0, y: 0, next: ["c_1"], params: { timeExpr: "45 sec", timeMode: "absolute" } },
        { id: "c_1", category: "condition", kind: "platform_alive", label: `${blue0} 存活`, x: 0, y: 0, next: ["a_1", "a_2"], params: { platform: blue0 } },
        { id: "a_1", category: "action", kind: "turn_heading", label: "转向 115°", x: 0, y: 0, next: [], params: { platform: blue0, headingDeg: "115" } },
        { id: "a_2", category: "action", kind: "set_speed", label: "加速至 290 m/s", x: 0, y: 0, next: [], params: { platform: blue0, speedMps: "290" } },
      ]),
    };
  }

  if (tpl === "low_ammo_rtb") {
    return {
      nodes: autoLayoutTriggerNodes([
        { id: "tr_1", category: "trigger", kind: "interval", label: "每 10 秒检查", x: 0, y: 0, next: ["c_1"], params: { intervalExpr: "10 sec" } },
        {
          id: "c_1",
          category: "condition",
          kind: "custom_cond",
          label: `${blue0} 弹药耗尽`,
          x: 0,
          y: 0,
          next: ["l_1"],
          params: { customScript: `(WsfSimulation.FindPlatform("${blue0}").IsValid() && WsfSimulation.FindPlatform("${blue0}").WeaponCount() > 0 && WsfSimulation.FindPlatform("${blue0}").WeaponEntry(0).QuantityRemaining() <= 0)` },
        },
        { id: "l_1", category: "logic", kind: "once_gate", label: "仅触发一次", x: 0, y: 0, next: ["a_1", "a_2"], params: {} },
        { id: "a_1", category: "action", kind: "turn_heading", label: "返航航向 270°", x: 0, y: 0, next: [], params: { platform: blue0, headingDeg: "270" } },
        { id: "a_2", category: "action", kind: "log_message", label: "记录 Winchester", x: 0, y: 0, next: [], params: { message: `${blue0} Winchester RTB` } },
      ]),
    };
  }

  // Default: ew_and_emcon
  return {
    nodes: autoLayoutTriggerNodes([
      { id: "tr_ew", category: "trigger", kind: "at_time", label: "t = 15 秒开机", x: 0, y: 0, next: ["c_ew"], params: { timeExpr: "15 sec", timeMode: "absolute" } },
      { id: "c_ew", category: "condition", kind: "platform_alive", label: `${redEw} 存活`, x: 0, y: 0, next: ["a_ew"], params: { platform: redEw } },
      { id: "a_ew", category: "action", kind: "sensor_on", label: "前出预警雷达开机", x: 0, y: 0, next: [], params: { platform: redEw } },
      { id: "tr_obs", category: "trigger", kind: "observer", label: "武器发射事件", x: 0, y: 0, next: ["l_once"], params: { observerEvent: "WEAPON_FIRED" } },
      { id: "l_once", category: "logic", kind: "once_gate", label: "仅触发一次", x: 0, y: 0, next: ["l_delay"], params: {} },
      { id: "l_delay", category: "logic", kind: "delay", label: "延时 5 秒抗毁", x: 0, y: 0, next: ["a_emcon", "a_log"], params: { delaySec: "5" } },
      { id: "a_emcon", category: "action", kind: "sensor_off", label: `${redSam} EMCON 静默`, x: 0, y: 0, next: [], params: { platform: redSam } },
      { id: "a_log", category: "action", kind: "log_message", label: "记录发射规避", x: 0, y: 0, next: [], params: { message: "WEAPON_FIRED -> SA10 EMCON" } },
    ]),
  };
}

const OBSERVER_CALLBACK_SIGNATURES: Record<string, string> = {
  WEAPON_FIRED: "WsfWeaponEngagement aWeaponEngagement, WsfTrack aTargetTrack",
  WEAPON_HIT: "WsfWeaponEngagement aWeaponEngagement, WsfPlatform aTargetPlatform",
  WEAPON_MISSED: "WsfWeaponEngagement aWeaponEngagement, WsfPlatform aTargetPlatform",
  WEAPON_TERMINATED: "WsfWeaponEngagement aWeaponEngagement",
  PLATFORM_ADDED: "WsfPlatform aPlatform",
  PLATFORM_DELETED: "WsfPlatform aPlatform",
  PLATFORM_INITIALIZED: "WsfPlatform aPlatform",
  SENSOR_TRACK_INITIATED: "WsfPlatform aPlatform, WsfSensor aSensor, WsfTrack aTrack",
  SENSOR_TRACK_UPDATED: "WsfPlatform aPlatform, WsfSensor aSensor, WsfTrack aTrack",
  SENSOR_TRACK_DROPPED: "WsfPlatform aPlatform, WsfSensor aSensor, WsfTrack aTrack",
  SENSOR_DETECTION_ATTEMPT: "WsfPlatform aPlatform, WsfSensor aSensor, WsfPlatform aTarget, WsfSensorInteraction aResult",
  SIMULATION_COMPLETE: "",
  SIMULATION_INITIALIZING: "",
  SIMULATION_STARTING: "",
};

function escapeWsfStr(s: string): string {
  return (s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function compileConditionExpr(node: AfsimTriggerNode): string {
  const p = node.params || {};
  const plat = escapeWsfStr(p.platform || "Blue_F16C_Lead");
  switch (node.kind) {
    case "platform_alive":
      return `WsfSimulation.FindPlatform("${plat}").IsValid()`;
    case "platform_in_zone": {
      const z = escapeWsfStr(p.zone || "SAM_MEZ_Red");
      return `(WsfSimulation.FindPlatform("${plat}").IsValid() && WsfSimulation.FindPlatform("${plat}").WithinZone("${z}"))`;
    }
    case "platform_distance_lt": {
      const tgt = escapeWsfStr(p.targetPlatform || "Red_SA10_Battery");
      const km = parseFloat(p.distanceKm || "80") || 80;
      return `(WsfSimulation.FindPlatform("${plat}").IsValid() && WsfSimulation.FindPlatform("${tgt}").IsValid() && WsfSimulation.FindPlatform("${plat}").GroundRangeTo(WsfSimulation.FindPlatform("${tgt}")) < ${(km * 1000).toFixed(1)})`;
    }
    case "ammo_gt": {
      const minA = parseInt(p.minAmmo || "0", 10) || 0;
      return `(WsfSimulation.FindPlatform("${plat}").IsValid() && WsfSimulation.FindPlatform("${plat}").WeaponCount() > 0 && WsfSimulation.FindPlatform("${plat}").WeaponEntry(0).QuantityRemaining() > ${minA})`;
    }
    case "time_gt": {
      const sec = parseFloat(p.timeSec || "30") || 30;
      return `(TIME_NOW > ${sec.toFixed(1)})`;
    }
    case "custom_cond":
      return (p.customScript || "true").trim() || "true";
    default:
      return "true";
  }
}

function compileActionStmts(node: AfsimTriggerNode): string[] {
  const p = node.params || {};
  const plat = escapeWsfStr(p.platform || "Blue_F16C_Lead");
  const varName = `p_${sanitizeAfsimIdent(node.id, "u")}`;
  switch (node.kind) {
    case "sensor_on":
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid() && ${varName}.SensorCount() > 0) { ${varName}.SensorEntry(0).TurnOn(); }`,
      ];
    case "sensor_off":
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid() && ${varName}.SensorCount() > 0) { ${varName}.SensorEntry(0).TurnOff(); }`,
      ];
    case "turn_heading": {
      const hdg = parseFloat(p.headingDeg || "90") || 0;
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid()) { ${varName}.TurnToHeading(${hdg.toFixed(1)}); }`,
      ];
    }
    case "go_to_location": {
      const lat = parseCoordDeg(p.lat || "24.50n");
      const lon = parseCoordDeg(p.lon || "119.60e");
      const alt = parseFloat(p.altM || "8500") || 8500;
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid()) { ${varName}.GoToLocation(${lat.toFixed(4)}, ${lon.toFixed(4)}, ${alt.toFixed(1)}); }`,
      ];
    }
    case "set_speed": {
      const spd = parseFloat(p.speedMps || "260") || 260;
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid()) { ${varName}.GoToSpeed(${spd.toFixed(1)}); }`,
      ];
    }
    case "fire_weapon":
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid() && ${varName}.MasterTrackList().Count() > 0 && ${varName}.WeaponCount() > 0) {`,
        `   ${varName}.WeaponEntry(0).Fire(${varName}.MasterTrackList().Entry(0));`,
        `}`,
      ];
    case "follow_route": {
      const rName = escapeWsfStr(p.routeName || `RT_${plat}`);
      return [
        `WsfPlatform ${varName} = WsfSimulation.FindPlatform("${plat}");`,
        `if (${varName}.IsValid()) { ${varName}.FollowRoute("${rName}"); }`,
      ];
    }
    case "delete_platform":
      return [`WsfSimulation.DeletePlatform("${plat}");`];
    case "log_message":
      return [`writeln("[Svarog] ", "${escapeWsfStr(p.message || "Trigger executed")}", " t=", TIME_NOW);`];
    case "custom_action":
      return (p.customScript || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    default:
      return [];
  }
}

export function generateAfsimTriggerEventsTxt(
  graph: AfsimTriggerGraph,
  legacyScripts: AfsimScriptTrigger[] = [],
  rawPassthrough = ""
): string {
  const nodes = graph?.nodes || [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const onceVars: string[] = [];
  const delayScripts: string[] = [];
  const seenDelayScripts = new Set<string>();

  function emitChain(nodeId: string, indent: string, guard: Set<string>): string[] {
    if (guard.has(nodeId)) return [`${indent}// cycle guard skipped ${nodeId}`];
    const node = nodeMap.get(nodeId);
    if (!node) return [];
    const nextGuard = new Set(guard);
    nextGuard.add(nodeId);

    const out: string[] = [];
    if (node.category === "condition") {
      const expr = compileConditionExpr(node);
      out.push(`${indent}if (${expr}) {`);
      for (const cid of node.next) {
        out.push(...emitChain(cid, `${indent}   `, nextGuard));
      }
      out.push(`${indent}}`);
      return out;
    }

    if (node.category === "logic" && node.kind === "once_gate") {
      const vName = `_svarog_once_${sanitizeAfsimIdent(node.id, "g")}`;
      if (!onceVars.includes(vName)) onceVars.push(vName);
      out.push(`${indent}if (!${vName}) {`);
      out.push(`${indent}   ${vName} = true;`);
      for (const cid of node.next) {
        out.push(...emitChain(cid, `${indent}   `, nextGuard));
      }
      out.push(`${indent}}`);
      return out;
    }

    if (node.category === "logic" && node.kind === "delay") {
      const fnName = `svarog_delay_${sanitizeAfsimIdent(node.id, "d")}`;
      const sec = Math.max(0.1, parseFloat(node.params.delaySec || "5") || 5);
      if (!seenDelayScripts.has(fnName)) {
        seenDelayScripts.add(fnName);
        const bodyLines: string[] = [];
        for (const cid of node.next) {
          bodyLines.push(...emitChain(cid, "   ", nextGuard));
        }
        delayScripts.push(
          `script void ${fnName}()`,
          ...(bodyLines.length ? bodyLines : ["   // empty delay target"]),
          `end_script`,
          ``
        );
      }
      out.push(`${indent}WsfSimulation.ExecuteAtTime(TIME_NOW + ${sec.toFixed(1)}, "${fnName}");`);
      return out;
    }

    if (node.category === "action") {
      out.push(`${indent}// ${node.label}`);
      for (const stmt of compileActionStmts(node)) {
        out.push(`${indent}${stmt}`);
      }
      for (const cid of node.next) {
        out.push(...emitChain(cid, indent, nextGuard));
      }
      return out;
    }

    // Trigger root falls through to children
    for (const cid of node.next) {
      out.push(...emitChain(cid, indent, nextGuard));
    }
    return out;
  }

  const triggerBlocks: string[] = [];
  const observerEvents = new Map<string, string[]>();

  for (const root of nodes.filter((n) => n.category === "trigger")) {
    const bodyLines = emitChain(root.id, "   ", new Set());
    if (root.kind === "at_time") {
      const tExpr = root.params.timeExpr || "10 sec";
      const tMode = root.params.timeMode === "relative" ? "relative" : "absolute";
      triggerBlocks.push(
        `// Trigger: ${root.label}`,
        `execute at_time ${tExpr} ${tMode}`,
        ...(bodyLines.length ? bodyLines : ["   // no action connected"]),
        `end_execute`,
        ``
      );
    } else if (root.kind === "interval") {
      const iExpr = root.params.intervalExpr || "5 sec";
      triggerBlocks.push(
        `// Trigger: ${root.label}`,
        `execute at_interval_of ${iExpr}`,
        ...(bodyLines.length ? bodyLines : ["   // no action connected"]),
        `end_execute`,
        ``
      );
    } else if (root.kind === "observer") {
      const evName = sanitizeAfsimIdent(root.params.observerEvent || "WEAPON_FIRED", "WEAPON_FIRED");
      const fnName = `svarog_on_${evName}_${sanitizeAfsimIdent(root.id, "t")}`;
      const sig = OBSERVER_CALLBACK_SIGNATURES[evName.toUpperCase()] ?? "";
      if (!observerEvents.has(evName)) observerEvents.set(evName, []);
      observerEvents.get(evName)!.push(fnName);
      delayScripts.push(
        `// Observer handler for ${evName}: ${root.label}`,
        `script void ${fnName}(${sig})`,
        ...(bodyLines.length ? bodyLines : ["   // no action connected"]),
        `end_script`,
        ``
      );
    }
  }

  const lines: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Trigger Flows & Scripts (scripts/events.txt)`,
    `// @svarog-triggers-meta ${JSON.stringify({ nodes })}`,
    `// ============================================================================`,
    ``,
  ];

  if (onceVars.length > 0) {
    lines.push(`script_variables`);
    for (const v of onceVars) {
      lines.push(`   bool ${v} = false;`);
    }
    lines.push(`end_script_variables`, ``);
  }

  if (delayScripts.length > 0) {
    lines.push(...delayScripts);
  }

  if (observerEvents.size > 0) {
    lines.push(`observer`);
    for (const [evName, fns] of observerEvents.entries()) {
      for (const fn of fns) {
        lines.push(`   enable ${evName} ${fn}`);
      }
    }
    lines.push(`end_observer`, ``);
  }

  if (triggerBlocks.length > 0) {
    lines.push(...triggerBlocks);
  }

  // Append any manual legacy scripts if present
  for (const s of legacyScripts) {
    if (s.title) lines.push(`// ${s.title}`);
    if (s.mode === "at_time") {
      lines.push(`execute at_time ${s.timeExpr || "10 sec"} ${s.timeMode || "absolute"}`);
      for (const bl of (s.body || "").split(/\r?\n/)) {
        if (bl.trim()) lines.push(`   ${bl.trim()}`);
      }
      lines.push(`end_execute`, ``);
    } else if (s.mode === "observer") {
      lines.push(`observer`);
      lines.push(`   enable ${s.observerEvent || "WEAPON_FIRED"}`);
      lines.push(`end_observer`, ``);
    } else if (s.body.trim()) {
      lines.push(s.body.trim(), ``);
    }
  }

  if (nodes.length === 0 && legacyScripts.length === 0) {
    lines.push(`// (当前场景暂无触发器流或脚本)`, ``);
  }

  if (rawPassthrough && rawPassthrough.trim()) {
    lines.push(`// @svarog-raw-begin`, rawPassthrough.trim(), `// @svarog-raw-end`, ``);
  }

  return lines.join("\n");
}

export function hasSvarogTriggersMeta(eventsTxt: string): boolean {
  return /^\/\/\s*@svarog-triggers-meta\s+/m.test(eventsTxt || "");
}

export function parseAfsimTriggerGraph(
  eventsTxt: string,
  fallbackScripts: AfsimScriptTrigger[] = []
): AfsimTriggerGraph {
  const m = (eventsTxt || "").match(/^\/\/\s*@svarog-triggers-meta\s+(.+)$/m);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]) as AfsimTriggerGraph;
      if (parsed && Array.isArray(parsed.nodes)) {
        return parsed;
      }
    } catch {
      // Fallback to structural construction below
    }
  }

  if (fallbackScripts.length === 0) {
    return { nodes: [] };
  }

  const nodes: AfsimTriggerNode[] = [];
  fallbackScripts.forEach((s, idx) => {
    const trId = `tr_imp_${idx + 1}`;
    const actId = `act_imp_${idx + 1}`;
    if (s.mode === "at_time") {
      nodes.push({
        id: trId,
        category: "trigger",
        kind: "at_time",
        label: s.title || `t = ${s.timeExpr}`,
        x: 0,
        y: 0,
        next: [actId],
        params: { timeExpr: s.timeExpr, timeMode: s.timeMode },
      });
    } else {
      nodes.push({
        id: trId,
        category: "trigger",
        kind: "observer",
        label: s.title || s.observerEvent,
        x: 0,
        y: 0,
        next: [actId],
        params: { observerEvent: s.observerEvent },
      });
    }
    nodes.push({
      id: actId,
      category: "action",
      kind: "custom_action",
      label: s.title || "导入脚本动作",
      x: 0,
      y: 0,
      next: [],
      params: { customScript: s.body },
    });
  });

  return { nodes: autoLayoutTriggerNodes(nodes) };
}
