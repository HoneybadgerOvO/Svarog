import { sanitizeAfsimIdent } from "./coords";
import type { AfsimProject } from "./types";

export type DoeMethod = "monte_carlo" | "ofat" | "full_factorial" | "lhs" | "taguchi";

export type DoeTargetKind =
  | "platform_speed_mps"
  | "platform_alt_m"
  | "platform_radar_range_km"
  | "platform_radar_power_kw"
  | "platform_weapon_qty"
  | "platform_heading_deg"
  | "platform_behavior"
  | "platform_radar_enabled"
  | "zone_radius_km"
  | "trigger_delay_sec"
  | "sim_end_time_sec";

export interface DoeFactor {
  id: string;
  label: string;
  targetKind: DoeTargetKind;
  targetName: string;
  valueType: "numeric" | "discrete";
  minVal: number;
  maxVal: number;
  steps: number;
  discreteValues: string[];
}

export interface DoeExperimentConfig {
  experimentName: string;
  method: DoeMethod;
  replicates: number;
  baseSeed: number;
  lhsSamples: number;
  maxConcurrency: number;
  factors: DoeFactor[];
}

export interface DoeCaseSpec {
  caseIndex: number;
  caseId: string;
  seed: number;
  factorValues: Record<string, string | number>;
}

export interface EvtKpiSummary {
  blue_losses: number;
  red_losses: number;
  weapon_fired: number;
  weapon_hits: number;
  weapon_missed: number;
  pk_rate: number;
  first_detect_sec: number | null;
  total_events: number;
}

export interface DoeCaseResult {
  case_id: string;
  case_index: number;
  seed: number;
  ok: boolean;
  exit_code: number;
  duration_ms: number;
  kpis: EvtKpiSummary;
  error?: string;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function factorLevels(f: DoeFactor): (string | number)[] {
  if (f.valueType === "discrete") {
    return f.discreteValues.length > 0 ? f.discreteValues : ["default"];
  }
  const count = Math.max(2, Math.min(25, Math.round(f.steps || 3)));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const val = f.minVal + t * (f.maxVal - f.minVal);
    out.push(Number(val.toFixed(2)));
  }
  return out;
}

function factorMidpoint(f: DoeFactor): string | number {
  const lvls = factorLevels(f);
  return lvls[Math.floor(lvls.length / 2)];
}

// Taguchi standard orthogonal arrays (0-indexed level indices)
const OA_L4_2: number[][] = [
  [0, 0, 0],
  [0, 1, 1],
  [1, 0, 1],
  [1, 1, 0],
];

const OA_L8_2: number[][] = [
  [0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 1, 1, 1],
  [0, 1, 1, 0, 0, 1, 1],
  [0, 1, 1, 1, 1, 0, 0],
  [1, 0, 1, 0, 1, 0, 1],
  [1, 0, 1, 1, 0, 1, 0],
  [1, 1, 0, 0, 1, 1, 0],
  [1, 1, 0, 1, 0, 0, 1],
];

const OA_L9_3: number[][] = [
  [0, 0, 0, 0],
  [0, 1, 1, 1],
  [0, 2, 2, 2],
  [1, 0, 1, 2],
  [1, 1, 2, 0],
  [1, 2, 0, 1],
  [2, 0, 2, 1],
  [2, 1, 0, 2],
  [2, 2, 1, 0],
];

const OA_L16_2: number[][] = Array.from({ length: 16 }, (_, r) =>
  Array.from({ length: 15 }, (_, c) => {
    const mask = c + 1;
    let parity = 0;
    for (let b = 0; b < 4; b++) {
      if ((mask & (1 << b)) !== 0 && (r & (1 << b)) !== 0) parity ^= 1;
    }
    return parity;
  })
);

function selectTaguchiArray(factors: DoeFactor[]): number[][] {
  if (factors.length === 0) return [[]];
  const maxLevels = Math.max(...factors.map((f) => factorLevels(f).length));
  if (maxLevels >= 3 && factors.length <= 4) return OA_L9_3;
  if (factors.length <= 3) return OA_L4_2;
  if (factors.length <= 7) return OA_L8_2;
  return OA_L16_2;
}

export function estimateDoeRunCount(cfg: DoeExperimentConfig): number {
  const reps = Math.max(1, Math.round(cfg.replicates || 1));
  const factors = cfg.factors;
  if (cfg.method === "monte_carlo" || factors.length === 0) {
    return reps;
  }
  if (cfg.method === "ofat") {
    const totalLevels = factors.reduce((s, f) => s + factorLevels(f).length, 0);
    return Math.max(1, totalLevels) * reps;
  }
  if (cfg.method === "full_factorial") {
    const combos = factors.reduce((p, f) => p * factorLevels(f).length, 1);
    return combos * reps;
  }
  if (cfg.method === "lhs") {
    return Math.max(1, Math.round(cfg.lhsSamples || 10)) * reps;
  }
  return selectTaguchiArray(factors).length * reps;
}

export function generateDoeCases(cfg: DoeExperimentConfig): DoeCaseSpec[] {
  const reps = Math.max(1, Math.min(200, Math.round(cfg.replicates || 1)));
  const baseSeed = Number.isFinite(cfg.baseSeed) ? Math.round(cfg.baseSeed) : 100;
  const factors = cfg.factors;
  const designRows: Record<string, string | number>[] = [];

  if (cfg.method === "monte_carlo" || factors.length === 0) {
    const row: Record<string, string | number> = {};
    for (const f of factors) row[f.id] = factorMidpoint(f);
    designRows.push(row);
  } else if (cfg.method === "ofat") {
    const baseline: Record<string, string | number> = {};
    for (const f of factors) baseline[f.id] = factorMidpoint(f);
    for (const f of factors) {
      for (const lvl of factorLevels(f)) {
        designRows.push({ ...baseline, [f.id]: lvl });
      }
    }
  } else if (cfg.method === "full_factorial") {
    let acc: Record<string, string | number>[] = [{}];
    for (const f of factors) {
      const lvls = factorLevels(f);
      const next: Record<string, string | number>[] = [];
      for (const prev of acc) {
        for (const lvl of lvls) {
          next.push({ ...prev, [f.id]: lvl });
        }
      }
      acc = next;
    }
    designRows.push(...acc);
  } else if (cfg.method === "lhs") {
    const n = Math.max(2, Math.min(200, Math.round(cfg.lhsSamples || 10)));
    const rng = mulberry32(baseSeed ^ 0x9e3779b9);
    const cols: (string | number)[][] = factors.map((f) => {
      const perm = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [perm[i], perm[j]] = [perm[j], perm[i]];
      }
      if (f.valueType === "discrete") {
        const lvls = factorLevels(f);
        return perm.map((p) => lvls[p % lvls.length]);
      }
      return perm.map((p) => {
        const u = (p + rng()) / n;
        const val = f.minVal + u * (f.maxVal - f.minVal);
        return Number(val.toFixed(2));
      });
    });
    for (let i = 0; i < n; i++) {
      const row: Record<string, string | number> = {};
      factors.forEach((f, fi) => {
        row[f.id] = cols[fi][i];
      });
      designRows.push(row);
    }
  } else {
    // Taguchi orthogonal array
    const oa = selectTaguchiArray(factors);
    for (const oaRow of oa) {
      const row: Record<string, string | number> = {};
      factors.forEach((f, fi) => {
        const lvls = factorLevels(f);
        const rawIdx = oaRow[fi % oaRow.length] ?? 0;
        row[f.id] = lvls[rawIdx % lvls.length];
      });
      designRows.push(row);
    }
  }

  const cases: DoeCaseSpec[] = [];
  let idx = 1;
  for (const row of designRows) {
    for (let r = 0; r < reps; r++) {
      const pad = String(idx).padStart(3, "0");
      cases.push({
        caseIndex: idx,
        caseId: `case_${pad}`,
        seed: baseSeed + idx - 1,
        factorValues: { ...row },
      });
      idx++;
    }
  }
  return cases;
}

export function applyDoeCaseToProject(
  baseProject: AfsimProject,
  caseSpec: DoeCaseSpec,
  factors: DoeFactor[]
): AfsimProject {
  const cloned: AfsimProject = JSON.parse(JSON.stringify(baseProject));
  cloned.config.randomSeed = caseSpec.seed;
  cloned.config.enableEventPipe = false;
  cloned.config.enableEventOutput = true;
  cloned.config.eventOutputFile = `output/${caseSpec.caseId}.evt`;

  for (const f of factors) {
    const rawVal = caseSpec.factorValues[f.id];
    if (rawVal === undefined) continue;
    const strVal = String(rawVal);
    const numVal = Number(rawVal);

    if (f.targetKind === "sim_end_time_sec" && Number.isFinite(numVal)) {
      cloned.config.endTime = `${numVal} sec`;
      continue;
    }

    if (f.targetKind === "zone_radius_km" && Number.isFinite(numVal)) {
      cloned.zones = (cloned.zones || []).map((z) =>
        z.name === f.targetName ? { ...z, radiusKm: Math.max(1, numVal) } : z
      );
      continue;
    }

    if (f.targetKind === "trigger_delay_sec" && Number.isFinite(numVal)) {
      cloned.triggerGraph = {
        nodes: (cloned.triggerGraph?.nodes || []).map((n) =>
          n.id === f.targetName || n.label === f.targetName
            ? { ...n, params: { ...n.params, delaySec: String(Math.max(0.1, numVal)) } }
            : n
        ),
      };
      continue;
    }

    // Platform targets
    cloned.platforms = cloned.platforms.map((p) => {
      if (p.name !== f.targetName) return p;
      switch (f.targetKind) {
        case "platform_speed_mps":
          return {
            ...p,
            speed: `${numVal} m/s`,
            waypoints: p.waypoints.map((w) => ({ ...w, speed: `${numVal} m/s` })),
          };
        case "platform_alt_m":
          return {
            ...p,
            alt: `${numVal} m`,
            waypoints: p.waypoints.map((w) => ({ ...w, alt: `${numVal} m` })),
          };
        case "platform_radar_range_km":
          return { ...p, radarRange: `${numVal} km` };
        case "platform_radar_power_kw":
          return { ...p, radarPower: `${numVal} kW` };
        case "platform_weapon_qty":
          return { ...p, weaponQty: Math.max(0, Math.round(numVal)) };
        case "platform_heading_deg":
          return { ...p, heading: String(numVal) };
        case "platform_behavior":
          return { ...p, behaviorTree: strVal === "none" ? "" : strVal };
        case "platform_radar_enabled":
          return { ...p, radarEnabled: strVal === "true" || strVal === "1" || strVal === "on" };
        default:
          return p;
      }
    });
  }

  return cloned;
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildDesignMatrixCsv(factors: DoeFactor[], cases: DoeCaseSpec[]): string {
  const headers = ["case_id", "case_index", "seed", ...factors.map((f) => sanitizeAfsimIdent(f.id, f.id))];
  const lines = [headers.map(csvCell).join(",")];
  for (const c of cases) {
    lines.push(
      [c.caseId, c.caseIndex, c.seed, ...factors.map((f) => c.factorValues[f.id] ?? "")]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

export function buildResultsSummaryCsv(
  factors: DoeFactor[],
  cases: DoeCaseSpec[],
  results: DoeCaseResult[]
): string {
  const resMap = new Map(results.map((r) => [r.case_id, r]));
  const headers = [
    "case_id",
    "seed",
    ...factors.map((f) => sanitizeAfsimIdent(f.id, f.id)),
    "ok",
    "exit_code",
    "duration_ms",
    "blue_losses",
    "red_losses",
    "weapon_fired",
    "weapon_hits",
    "weapon_missed",
    "pk_rate",
    "first_detect_sec",
    "total_events",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const c of cases) {
    const r = resMap.get(c.caseId);
    lines.push(
      [
        c.caseId,
        c.seed,
        ...factors.map((f) => c.factorValues[f.id] ?? ""),
        r ? String(r.ok) : "",
        r ? r.exit_code : "",
        r ? r.duration_ms : "",
        r ? r.kpis.blue_losses : "",
        r ? r.kpis.red_losses : "",
        r ? r.kpis.weapon_fired : "",
        r ? r.kpis.weapon_hits : "",
        r ? r.kpis.weapon_missed : "",
        r ? r.kpis.pk_rate.toFixed(4) : "",
        r && r.kpis.first_detect_sec !== null ? r.kpis.first_detect_sec.toFixed(2) : "",
        r ? r.kpis.total_events : "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

export function makeDoePreset(preset: string, project: AfsimProject): DoeExperimentConfig {
  const blue0 = project.platforms.find((p) => p.side === "blue")?.name || "Blue_F16C_Lead";
  const aew0 = project.platforms.find((p) => p.kind === "aew")?.name || blue0;
  const redSam = project.platforms.find((p) => p.side === "red" && p.kind === "sam")?.name || "Red_SA10_Battery";
  const delayNode = (project.triggerGraph?.nodes || []).find((n) => n.kind === "delay")?.id || "l_delay";
  const zone0 = (project.zones || [])[0]?.name || "CAP_Zone_Blue";

  if (preset === "bvr_sweep") {
    return {
      experimentName: "doe_bvr_sweep",
      method: "full_factorial",
      replicates: 2,
      baseSeed: 100,
      lhsSamples: 12,
      maxConcurrency: 4,
      factors: [
        {
          id: "f_radar_rng",
          label: `${blue0} 雷达探测距离 (km)`,
          targetKind: "platform_radar_range_km",
          targetName: blue0,
          valueType: "numeric",
          minVal: 120,
          maxVal: 200,
          steps: 3,
          discreteValues: [],
        },
        {
          id: "f_wpn_qty",
          label: `${blue0} 载弹量`,
          targetKind: "platform_weapon_qty",
          targetName: blue0,
          valueType: "discrete",
          minVal: 2,
          maxVal: 6,
          steps: 3,
          discreteValues: ["2", "4", "6"],
        },
      ],
    };
  }

  if (preset === "sead_emcon") {
    return {
      experimentName: "doe_sead_emcon",
      method: "ofat",
      replicates: 2,
      baseSeed: 200,
      lhsSamples: 10,
      maxConcurrency: 4,
      factors: [
        {
          id: "f_emcon_delay",
          label: "EMCON 抗毁关机延时 (s)",
          targetKind: "trigger_delay_sec",
          targetName: delayNode,
          valueType: "numeric",
          minVal: 1,
          maxVal: 15,
          steps: 4,
          discreteValues: [],
        },
        {
          id: "f_sam_radar",
          label: `${redSam} 雷达射程 (km)`,
          targetKind: "platform_radar_range_km",
          targetName: redSam,
          valueType: "numeric",
          minVal: 120,
          maxVal: 220,
          steps: 3,
          discreteValues: [],
        },
      ],
    };
  }

  if (preset === "aew_radar_trade") {
    return {
      experimentName: "doe_aew_lhs_trade",
      method: "lhs",
      replicates: 1,
      baseSeed: 300,
      lhsSamples: 12,
      maxConcurrency: 4,
      factors: [
        {
          id: "f_aew_rng",
          label: `${aew0} 预警探测距离 (km)`,
          targetKind: "platform_radar_range_km",
          targetName: aew0,
          valueType: "numeric",
          minVal: 280,
          maxVal: 450,
          steps: 5,
          discreteValues: [],
        },
        {
          id: "f_aew_alt",
          label: `${aew0} 巡逻高度 (m)`,
          targetKind: "platform_alt_m",
          targetName: aew0,
          valueType: "numeric",
          minVal: 7000,
          maxVal: 11500,
          steps: 4,
          discreteValues: [],
        },
        {
          id: "f_cap_radius",
          label: `${zone0} 巡逻半径 (km)`,
          targetKind: "zone_radius_km",
          targetName: zone0,
          valueType: "numeric",
          minVal: 30,
          maxVal: 75,
          steps: 4,
          discreteValues: [],
        },
      ],
    };
  }

  // mc_baseline
  return {
    experimentName: "doe_mc_baseline",
    method: "monte_carlo",
    replicates: 16,
    baseSeed: 42,
    lhsSamples: 10,
    maxConcurrency: 4,
    factors: [],
  };
}
