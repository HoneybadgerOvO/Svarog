import React, { useMemo, useState } from "react";
import { sanitizeAfsimIdent } from "../afsim/coords";
import {
  applyDoeCaseToProject,
  buildDesignMatrixCsv,
  buildResultsSummaryCsv,
  type DoeCaseResult,
  type DoeExperimentConfig,
  type DoeFactor,
  type DoeMethod,
  type DoeTargetKind,
  estimateDoeRunCount,
  generateDoeCases,
  makeDoePreset,
} from "../afsim/doe";
import { generateAfsimProjectFiles } from "../afsim/generator";
import type { AfsimProject, SvarogConfig } from "../afsim/types";
import { isTauriRuntime, openInExplorer, saveFileDialog, tauriInvoke } from "../tauriBridge";
import { clampLayout, DEFAULT_LAYOUT, type LayoutState, type LayoutUpdater, SplitHandle } from "./ResizableLayout";

interface Props {
  project: AfsimProject;
  currentProjectDir: string | null;
  svarogConfig: SvarogConfig;
  layout: LayoutState;
  onChangeLayout: (next: LayoutUpdater) => void;
  onPickMissionExe: () => void;
}

const DOE_METHOD_LABELS: { id: DoeMethod; label: string }[] = [
  { id: "full_factorial", label: "全因子设计 (Full Factorial)" },
  { id: "ofat", label: "单因子灵敏度扫描 (OFAT)" },
  { id: "lhs", label: "拉丁超立方抽样 (LHS)" },
  { id: "taguchi", label: "田口正交表 (Taguchi OA)" },
  { id: "monte_carlo", label: "纯蒙特卡洛统计 (Monte Carlo)" },
];

const TARGET_KIND_DEFS: { kind: DoeTargetKind; label: string; scope: "platform" | "zone" | "trigger" | "sim"; valueType: "numeric" | "discrete"; defMin: number; defMax: number }[] = [
  { kind: "platform_speed_mps", label: "平台航速 (m/s)", scope: "platform", valueType: "numeric", defMin: 200, defMax: 340 },
  { kind: "platform_alt_m", label: "平台巡航高度 (m)", scope: "platform", valueType: "numeric", defMin: 5000, defMax: 12000 },
  { kind: "platform_radar_range_km", label: "雷达最大探测距离 (km)", scope: "platform", valueType: "numeric", defMin: 100, defMax: 240 },
  { kind: "platform_radar_power_kw", label: "雷达发射功率 (kW)", scope: "platform", valueType: "numeric", defMin: 60, defMax: 220 },
  { kind: "platform_weapon_qty", label: "武器载弹量 (发)", scope: "platform", valueType: "numeric", defMin: 2, defMax: 8 },
  { kind: "platform_heading_deg", label: "初始航向角 (deg)", scope: "platform", valueType: "numeric", defMin: 0, defMax: 180 },
  { kind: "platform_behavior", label: "平台挂载行为树 (离散)", scope: "platform", valueType: "discrete", defMin: 0, defMax: 1 },
  { kind: "platform_radar_enabled", label: "平台雷达初始开机 (true/false)", scope: "platform", valueType: "discrete", defMin: 0, defMax: 1 },
  { kind: "zone_radius_km", label: "战术区域半径 (km)", scope: "zone", valueType: "numeric", defMin: 25, defMax: 80 },
  { kind: "trigger_delay_sec", label: "触发器延时时间 (sec)", scope: "trigger", valueType: "numeric", defMin: 1, defMax: 15 },
  { kind: "sim_end_time_sec", label: "仿真总时长 (sec)", scope: "sim", valueType: "numeric", defMin: 300, defMax: 900 },
];

type YMetric = "pk_rate" | "blue_losses" | "red_losses" | "weapon_fired" | "first_detect_sec";

const Y_METRIC_LABELS: Record<YMetric, string> = {
  pk_rate: "平均命中率 Pk (%)",
  blue_losses: "蓝方战损架数",
  red_losses: "红方战损架数",
  weapon_fired: "武器发射次数",
  first_detect_sec: "首次探测时间 (s)",
};

export const SvarogDoeWorkspace: React.FC<Props> = ({
  project,
  currentProjectDir,
  svarogConfig,
  layout,
  onChangeLayout,
  onPickMissionExe,
}) => {
  const [cfg, setCfg] = useState<DoeExperimentConfig>(() => makeDoePreset("bvr_sweep", project));
  const [subTab, setSubTab] = useState<"matrix" | "analysis">("matrix");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number; caseId: string; ok: boolean } | null>(null);
  const [results, setResults] = useState<DoeCaseResult[]>([]);
  const [lastExpDir, setLastExpDir] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [xFactorId, setXFactorId] = useState<string>("");
  const [yMetric, setYMetric] = useState<YMetric>("pk_rate");

  const cases = useMemo(() => generateDoeCases(cfg), [cfg]);
  const estRuns = useMemo(() => estimateDoeRunCount(cfg), [cfg]);
  const designCsv = useMemo(() => buildDesignMatrixCsv(cfg.factors, cases), [cfg.factors, cases]);

  const activeXFactorId = useMemo(() => {
    if (cfg.factors.some((f) => f.id === xFactorId)) return xFactorId;
    return cfg.factors[0]?.id || "__case_index__";
  }, [cfg.factors, xFactorId]);

  const firstCaseSimPreview = useMemo(() => {
    if (cases.length === 0) return "";
    const modded = applyDoeCaseToProject(project, cases[0], cfg.factors);
    const files = generateAfsimProjectFiles(modded);
    return files["config/simulation.txt"] || "";
  }, [project, cases, cfg.factors]);

  function loadPreset(presetId: string) {
    const next = makeDoePreset(presetId, project);
    setCfg(next);
    setXFactorId(next.factors[0]?.id || "");
    setStatusMsg(`已载入实验模板: ${next.experimentName}`);
  }

  function addFactor() {
    const defPlat = project.platforms[0]?.name || "Blue_F16C_Lead";
    const n = cfg.factors.length + 1;
    const f: DoeFactor = {
      id: `f_factor_${n}`,
      label: `实验因子 ${n}`,
      targetKind: "platform_radar_range_km",
      targetName: defPlat,
      valueType: "numeric",
      minVal: 100,
      maxVal: 220,
      steps: 3,
      discreteValues: [],
    };
    setCfg((prev) => ({ ...prev, factors: [...prev.factors, f] }));
  }

  function updateFactor(idx: number, patch: Partial<DoeFactor>) {
    setCfg((prev) => ({
      ...prev,
      factors: prev.factors.map((f, i) => (i === idx ? { ...f, ...patch } : f)),
    }));
  }

  function removeFactor(idx: number) {
    setCfg((prev) => ({
      ...prev,
      factors: prev.factors.filter((_, i) => i !== idx),
    }));
  }

  function buildCaseInputs() {
    return cases.map((c) => {
      const modded = applyDoeCaseToProject(project, c, cfg.factors);
      const files = generateAfsimProjectFiles(modded);
      return {
        case_id: c.caseId,
        case_index: c.caseIndex,
        seed: c.seed,
        files,
      };
    });
  }

  async function handleExportOffline() {
    if (cases.length === 0) {
      setStatusMsg("当前实验矩阵为空，无法导出");
      return;
    }
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法导出磁盘目录，请在桌面端使用");
      return;
    }
    try {
      const caseInputs = buildCaseInputs();
      const expDir = await tauriInvoke<string>("export_doe_experiment", {
        projectName: project.config.projectName,
        projectDir: currentProjectDir,
        expName: cfg.experimentName || "doe_exp",
        designCsv,
        cases: caseInputs,
      });
      setLastExpDir(expDir);
      setStatusMsg(`已导出 ${caseInputs.length} 个 Case .txt 与 run_all.bat 到 ${expDir}`);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleRunExperiment() {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法调度本机 mission.exe 线程池");
      return;
    }
    if (!svarogConfig.mission_exe_path.trim()) {
      setStatusMsg("请先配置本机 AFSIM mission.exe 路径");
      onPickMissionExe();
      return;
    }
    if (cases.length === 0) {
      setStatusMsg("实验矩阵为空");
      return;
    }

    setRunning(true);
    setProgress({ completed: 0, total: cases.length, caseId: "准备中...", ok: true });
    setStatusMsg(`正在生成 ${cases.length} 组实验文件并启动并发推演...`);

    let unlisten: (() => void) | null = null;
    try {
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<{ completed: number; total: number; case_id: string; ok: boolean }>(
        "doe-progress",
        (ev) => {
          setProgress({
            completed: ev.payload.completed,
            total: ev.payload.total,
            caseId: ev.payload.case_id,
            ok: ev.payload.ok,
          });
        }
      );

      const caseInputs = buildCaseInputs();
      const blueNames = project.platforms.filter((p) => p.side === "blue").map((p) => p.name);
      const redNames = project.platforms.filter((p) => p.side === "red").map((p) => p.name);
      const factorHeaders = cfg.factors.map((f) => sanitizeAfsimIdent(f.id, f.id));
      const factorRows = cases.map((c) => cfg.factors.map((f) => String(c.factorValues[f.id] ?? "")));

      const [expDir, resList] = await tauriInvoke<[string, DoeCaseResult[]]>("run_doe_experiment", {
        projectName: project.config.projectName,
        projectDir: currentProjectDir,
        expName: cfg.experimentName || "doe_exp",
        missionExe: svarogConfig.mission_exe_path.trim(),
        maxConcurrency: Math.max(1, Math.min(16, cfg.maxConcurrency || 4)),
        blueNames,
        redNames,
        designCsv,
        factorHeaders,
        cases: caseInputs,
        factorRows,
      });
      setLastExpDir(expDir);
      setResults(resList);
      setSubTab("analysis");
      const okCnt = resList.filter((r) => r.ok).length;
      setStatusMsg(`DOE 推演完成：${okCnt}/${resList.length} 成功 · 结果已保存到 ${expDir}`);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      if (unlisten) unlisten();
      setRunning(false);
    }
  }

  async function handleCancel() {
    if (!isTauriRuntime()) return;
    await tauriInvoke("cancel_doe_experiment").catch(() => {});
    setStatusMsg("已发送中止信号，等待当前正在运行的 mission.exe 进程退出...");
  }

  async function handleExportResultsCsv() {
    const csv = buildResultsSummaryCsv(cfg.factors, cases, results);
    if (!isTauriRuntime()) {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${cfg.experimentName || "doe"}_results.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg("已在浏览器中下载 results CSV");
      return;
    }
    try {
      const filePath = await saveFileDialog(
        "导出 DOE 结果汇总 CSV",
        `${cfg.experimentName || "doe"}_results.csv`,
        "CSV 文件 (*.csv)",
        "*.csv",
        lastExpDir || currentProjectDir || undefined
      );
      if (!filePath) return;
      const msg = await tauriInvoke<string>("write_external_txt_file", {
        filePath,
        content: csv,
      });
      setStatusMsg(msg);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  const kpiStats = useMemo(() => {
    if (results.length === 0) return null;
    const n = results.length;
    const okCnt = results.filter((r) => r.ok).length;
    const avgBlueLoss = results.reduce((s, r) => s + r.kpis.blue_losses, 0) / n;
    const avgRedLoss = results.reduce((s, r) => s + r.kpis.red_losses, 0) / n;
    const avgPk = results.reduce((s, r) => s + r.kpis.pk_rate, 0) / n;
    const dets = results.map((r) => r.kpis.first_detect_sec).filter((v): v is number => v !== null);
    const avgDet = dets.length > 0 ? dets.reduce((s, v) => s + v, 0) / dets.length : null;
    return { okCnt, n, avgBlueLoss, avgRedLoss, avgPk, avgDet };
  }, [results]);

  const resultMap = useMemo(() => new Map(results.map((r) => [r.case_id, r])), [results]);

  const chartData = useMemo(() => {
    if (results.length === 0) return null;
    const points: { xLabel: string; xOrder: number; yVal: number; caseId: string }[] = [];
    const distinctXLabels: string[] = [];
    const seenX = new Set<string>();

    for (const c of cases) {
      const res = resultMap.get(c.caseId);
      if (!res) continue;
      let yVal = 0;
      if (yMetric === "pk_rate") yVal = res.kpis.pk_rate * 100;
      else if (yMetric === "blue_losses") yVal = res.kpis.blue_losses;
      else if (yMetric === "red_losses") yVal = res.kpis.red_losses;
      else if (yMetric === "weapon_fired") yVal = res.kpis.weapon_fired;
      else yVal = res.kpis.first_detect_sec ?? 0;

      const xRaw = activeXFactorId === "__case_index__" ? String(c.caseIndex) : String(c.factorValues[activeXFactorId] ?? c.caseIndex);
      if (!seenX.has(xRaw)) {
        seenX.add(xRaw);
        distinctXLabels.push(xRaw);
      }
      points.push({ xLabel: xRaw, xOrder: 0, yVal, caseId: c.caseId });
    }

    // Sort numeric x labels ascending if all numeric
    const allNum = distinctXLabels.every((s) => Number.isFinite(Number(s)));
    const sortedX = [...distinctXLabels].sort((a, b) => (allNum ? Number(a) - Number(b) : a.localeCompare(b)));
    const xIdxMap = new Map(sortedX.map((lbl, idx) => [lbl, idx]));
    for (const p of points) {
      p.xOrder = xIdxMap.get(p.xLabel) ?? 0;
    }

    const means = sortedX.map((lbl, xi) => {
      const sub = points.filter((p) => p.xLabel === lbl);
      const avg = sub.length > 0 ? sub.reduce((s, p) => s + p.yVal, 0) / sub.length : 0;
      return { xOrder: xi, xLabel: lbl, meanY: avg };
    });

    const maxY = Math.max(1, ...points.map((p) => p.yVal));
    const minY = Math.min(0, ...points.map((p) => p.yVal));
    return { points, sortedX, means, minY, maxY };
  }, [results, cases, resultMap, yMetric, activeXFactorId]);

  const btNames = useMemo(() => project.behaviorTrees.map((t) => t.name), [project.behaviorTrees]);

  return (
    <div className="cmo-editor-shell">
      <div className="bt-toolbar">
        <b>实验设计 (DOE) 与参数扫描工作台</b>
        <button className={subTab === "matrix" ? "btn-primary" : ""} onClick={() => setSubTab("matrix")}>
          实验矩阵与执行 ({cases.length} 组)
        </button>
        <button className={subTab === "analysis" ? "btn-primary" : ""} onClick={() => setSubTab("analysis")}>
          结果分析与敏感性图表 ({results.length})
        </button>
        <span style={{ flex: 1 }} />
        <button onClick={() => void handleExportOffline()} disabled={running}>
          导出全部 Case .txt 与批处理脚本
        </button>
        {!running ? (
          <button className="btn-primary" onClick={() => void handleRunExperiment()}>
            并发执行实验 (mission.exe)
          </button>
        ) : (
          <button className="btn-danger" onClick={() => void handleCancel()}>
            中止运行
          </button>
        )}
        {lastExpDir && (
          <button onClick={() => void openInExplorer(lastExpDir)}>在资源管理器中打开实验目录</button>
        )}
      </div>

      <div className="cmo-editor-flex">
        {!layout.showLeft && (
          <button
            className="collapse-restore-btn collapse-restore-left"
            onClick={() => onChangeLayout(clampLayout({ ...layout, showLeft: true }))}
            title="展开 DOE 配置与因子栏"
          >
            DOE 配置 ▶
          </button>
        )}

        {layout.showLeft && (
          <>
            <aside className="cmo-palette" style={{ width: layout.leftWidth }}>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <span className="panel-title" style={{ marginBottom: 0 }}>DOE 模板与因子设定</span>
                <button
                  className="collapse-btn"
                  onClick={() => onChangeLayout(clampLayout({ ...layout, showLeft: false }))}
                  title="折叠左侧栏"
                >
                  ◀
                </button>
              </div>

              <div className="muted-txt">战术实验预设模板：</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, margin: "4px 0 8px 0" }}>
                <button onClick={() => loadPreset("bvr_sweep")}>超视距雷达/载弹</button>
                <button onClick={() => loadPreset("sead_emcon")}>SEAD/EMCON 延时</button>
                <button onClick={() => loadPreset("aew_radar_trade")}>预警机 LHS 权衡</button>
                <button onClick={() => loadPreset("mc_baseline")}>蒙特卡洛基线</button>
              </div>

              <div className="editor-form">
                <label>
                  实验目录名
                  <input
                    value={cfg.experimentName}
                    onChange={(e) => setCfg({ ...cfg, experimentName: e.target.value })}
                  />
                </label>
                <label>
                  实验设计方法
                  <select
                    value={cfg.method}
                    onChange={(e) => setCfg({ ...cfg, method: e.target.value as DoeMethod })}
                  >
                    {DOE_METHOD_LABELS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </label>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <label>
                    每组随机重复次数
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={cfg.replicates}
                      onChange={(e) => setCfg({ ...cfg, replicates: Math.max(1, Number(e.target.value) || 1) })}
                    />
                  </label>
                  <label>
                    起始随机种子
                    <input
                      type="number"
                      value={cfg.baseSeed}
                      onChange={(e) => setCfg({ ...cfg, baseSeed: Number(e.target.value) || 1 })}
                    />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  {cfg.method === "lhs" && (
                    <label>
                      LHS 样本点数
                      <input
                        type="number"
                        min={2}
                        max={200}
                        value={cfg.lhsSamples}
                        onChange={(e) => setCfg({ ...cfg, lhsSamples: Math.max(2, Number(e.target.value) || 10) })}
                      />
                    </label>
                  )}
                  <label>
                    最大并发线程数
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={cfg.maxConcurrency}
                      onChange={(e) => setCfg({ ...cfg, maxConcurrency: Math.max(1, Math.min(16, Number(e.target.value) || 4)) })}
                    />
                  </label>
                </div>
              </div>

              <div className="editor-row" style={{ marginTop: 8, justifyContent: "space-between" }}>
                <span className={estRuns > 100 ? "badge-amber" : "badge-ok"}>
                  预计总运行数: {estRuns} 次
                </span>
                <button className="btn-primary" onClick={addFactor}>+ 添加因子</button>
              </div>

              <div style={{ flex: 1, overflow: "auto", marginTop: 8 }}>
                {cfg.factors.length === 0 ? (
                  <div className="muted-txt" style={{ padding: 6 }}>
                    当前无扫描因子（仅使用不同随机种子执行蒙特卡洛重复试验）。点击「+ 添加因子」配置平台速度/高度/雷达/武器或区域变量。
                  </div>
                ) : (
                  cfg.factors.map((f, idx) => {
                    const kindDef = TARGET_KIND_DEFS.find((d) => d.kind === f.targetKind) || TARGET_KIND_DEFS[0];
                    return (
                      <div key={f.id + idx} className="zone-card">
                        <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                          <b className="mono">{f.id}</b>
                          <button className="btn-danger" onClick={() => removeFactor(idx)}>删除</button>
                        </div>
                        <div className="editor-form">
                          <label>
                            因子标签
                            <input
                              value={f.label}
                              onChange={(e) => updateFactor(idx, { label: e.target.value })}
                            />
                          </label>
                          <label>
                            参数映射目标
                            <select
                              value={f.targetKind}
                              onChange={(e) => {
                                const nk = e.target.value as DoeTargetKind;
                                const kd = TARGET_KIND_DEFS.find((d) => d.kind === nk)!;
                                let nextTarget = f.targetName;
                                if (kd.scope === "platform") {
                                  nextTarget = project.platforms[0]?.name || nextTarget;
                                } else if (kd.scope === "zone") {
                                  nextTarget = (project.zones || [])[0]?.name || "";
                                } else if (kd.scope === "trigger") {
                                  nextTarget = (project.triggerGraph?.nodes || [])[0]?.id || "";
                                } else {
                                  nextTarget = "simulation";
                                }
                                updateFactor(idx, {
                                  targetKind: nk,
                                  targetName: nextTarget,
                                  valueType: kd.valueType,
                                  minVal: kd.defMin,
                                  maxVal: kd.defMax,
                                  discreteValues:
                                    nk === "platform_radar_enabled"
                                      ? ["true", "false"]
                                      : nk === "platform_behavior"
                                      ? btNames.length > 0
                                        ? btNames
                                        : ["bvr_crank_drag", "sead_wild_weasel"]
                                      : f.discreteValues,
                                });
                              }}
                            >
                              {TARGET_KIND_DEFS.map((d) => (
                                <option key={d.kind} value={d.kind}>{d.label}</option>
                              ))}
                            </select>
                          </label>

                          {kindDef.scope !== "sim" && (
                            <label>
                              作用对象
                              <select
                                value={f.targetName}
                                onChange={(e) => updateFactor(idx, { targetName: e.target.value })}
                              >
                                {kindDef.scope === "platform" &&
                                  project.platforms.map((p) => (
                                    <option key={p.name} value={p.name}>{p.name}</option>
                                  ))}
                                {kindDef.scope === "zone" &&
                                  (project.zones || []).map((z) => (
                                    <option key={z.name} value={z.name}>{z.name}</option>
                                  ))}
                                {kindDef.scope === "trigger" &&
                                  (project.triggerGraph?.nodes || []).map((n) => (
                                    <option key={n.id} value={n.id}>{n.label} ({n.id})</option>
                                  ))}
                              </select>
                            </label>
                          )}

                          <label>
                            取值类型
                            <select
                              value={f.valueType}
                              onChange={(e) => updateFactor(idx, { valueType: e.target.value as "numeric" | "discrete" })}
                            >
                              <option value="numeric">连续数值区间</option>
                              <option value="discrete">离散枚举列表</option>
                            </select>
                          </label>

                          {f.valueType === "numeric" ? (
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                              <label>
                                下界
                                <input
                                  type="number"
                                  value={f.minVal}
                                  onChange={(e) => updateFactor(idx, { minVal: Number(e.target.value) })}
                                />
                              </label>
                              <label>
                                上界
                                <input
                                  type="number"
                                  value={f.maxVal}
                                  onChange={(e) => updateFactor(idx, { maxVal: Number(e.target.value) })}
                                />
                              </label>
                              <label>
                                水平数
                                <input
                                  type="number"
                                  min={2}
                                  max={20}
                                  value={f.steps}
                                  onChange={(e) => updateFactor(idx, { steps: Math.max(2, Number(e.target.value) || 3) })}
                                />
                              </label>
                            </div>
                          ) : (
                            <label>
                              离散水平（逗号分隔）
                              <input
                                value={f.discreteValues.join(", ")}
                                onChange={(e) =>
                                  updateFactor(idx, {
                                    discreteValues: e.target.value
                                      .split(",")
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            <SplitHandle
              orientation="vertical"
              onDrag={(dx) => onChangeLayout((prev) => ({ ...prev, leftWidth: prev.leftWidth + dx }))}
              onDoubleClick={() => onChangeLayout((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT.leftWidth }))}
            />
          </>
        )}

        <main className="cmo-map-col workspace-pad" style={{ overflow: "auto", gap: 12 }}>
          {statusMsg && (
            <div className="panel-card" style={{ padding: "8px 12px" }}>
              <span className="mono">{statusMsg}</span>
            </div>
          )}

          {progress && (
            <div className="panel-card" style={{ padding: "8px 12px" }}>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                <b>执行进度：{progress.completed} / {progress.total}</b>
                <span className="muted-txt mono">最新完成: {progress.caseId} ({progress.ok ? "OK" : "ERR"})</span>
              </div>
              <div style={{ height: 8, background: "#0b1118", borderRadius: 4, overflow: "hidden" }}>
                <div
                  style={{
                    width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%`,
                    height: "100%",
                    background: running ? "var(--blue)" : "var(--green)",
                    transition: "width 0.2s",
                  }}
                />
              </div>
            </div>
          )}

          {subTab === "matrix" ? (
            <>
              <div className="panel-card">
                <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <div>
                    <b>实验设计矩阵预览 ({cases.length} 组 Case)</b>
                    <span className="muted-txt" style={{ marginLeft: 8 }}>
                      离线导出将生成 <span className="mono">experiments/{cfg.experimentName}/design_matrix.csv</span>、各 Case 模块化 <span className="mono">.txt</span> 与 <span className="mono">run_all.bat</span>
                    </span>
                  </div>
                </div>
                <div style={{ maxHeight: 380, overflow: "auto" }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Case ID</th>
                        <th>Seed</th>
                        {cfg.factors.map((f) => (
                          <th key={f.id}>{f.label || f.id}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {cases.slice(0, 200).map((c) => (
                        <tr key={c.caseId}>
                          <td>{c.caseIndex}</td>
                          <td className="mono">{c.caseId}</td>
                          <td className="mono">{c.seed}</td>
                          {cfg.factors.map((f) => (
                            <td key={f.id} className="mono">{String(c.factorValues[f.id] ?? "")}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {cases.length > 200 && (
                    <div className="muted-txt" style={{ paddingTop: 6 }}>
                      预览仅展示前 200 条记录，完整 {cases.length} 条矩阵将随导出/执行一并生成。
                    </div>
                  )}
                </div>
              </div>

              {firstCaseSimPreview && (
                <div className="panel-card">
                  <b>首组样例 (case_001) config/simulation.txt 注入预览（自动开启 event_output .evt 统计）</b>
                  <pre className="code-box" style={{ maxHeight: 160, marginTop: 6 }}>
                    {firstCaseSimPreview}
                  </pre>
                </div>
              )}
            </>
          ) : results.length === 0 ? (
            <div className="panel-card">
              <b>暂无 DOE 推演结果</b>
              <div className="muted-txt" style={{ marginTop: 6 }}>
                点击顶部工具栏「并发执行实验 (mission.exe)」自动并发运行所有 Case 并解析 AFSIM `.evt` 事件日志，生成战损、命中率 Pk 与首次探测时间分析。
              </div>
            </div>
          ) : (
            <>
              {kpiStats && (
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="muted-txt">运行成功率</div>
                    <div className="kpi-val">{kpiStats.okCnt} / {kpiStats.n}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="muted-txt">蓝方平均战损</div>
                    <div className="kpi-val">{kpiStats.avgBlueLoss.toFixed(2)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="muted-txt">红方平均战损</div>
                    <div className="kpi-val">{kpiStats.avgRedLoss.toFixed(2)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="muted-txt">平均命中率 Pk</div>
                    <div className="kpi-val">{(kpiStats.avgPk * 100).toFixed(1)}%</div>
                  </div>
                  <div className="kpi-card">
                    <div className="muted-txt">平均首次探测时间</div>
                    <div className="kpi-val">{kpiStats.avgDet !== null ? `${kpiStats.avgDet.toFixed(1)}s` : "N/A"}</div>
                  </div>
                </div>
              )}

              {chartData && (
                <div className="panel-card">
                  <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                    <b>单因子敏感性曲线与样本散点图</b>
                    <div className="editor-row">
                      <label className="muted-txt">
                        X 轴因子:
                        <select
                          value={activeXFactorId}
                          onChange={(e) => setXFactorId(e.target.value)}
                          style={{ marginLeft: 4 }}
                        >
                          {cfg.factors.map((f) => (
                            <option key={f.id} value={f.id}>{f.label || f.id}</option>
                          ))}
                          <option value="__case_index__">Case 序号</option>
                        </select>
                      </label>
                      <label className="muted-txt">
                        Y 轴指标:
                        <select
                          value={yMetric}
                          onChange={(e) => setYMetric(e.target.value as YMetric)}
                          style={{ marginLeft: 4 }}
                        >
                          {(Object.keys(Y_METRIC_LABELS) as YMetric[]).map((m) => (
                            <option key={m} value={m}>{Y_METRIC_LABELS[m]}</option>
                          ))}
                        </select>
                      </label>
                      <button className="btn-primary" onClick={() => void handleExportResultsCsv()}>
                        导出汇总 CSV
                      </button>
                    </div>
                  </div>

                  <svg viewBox="0 0 640 240" style={{ width: "100%", height: 240, background: "#0b1118", borderRadius: 6, border: "1px solid var(--border)" }}>
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = 200 - t * 170;
                      const v = chartData.minY + t * (chartData.maxY - chartData.minY);
                      return (
                        <g key={t}>
                          <line x1={52} y1={y} x2={615} y2={y} stroke="#1f2c3d" strokeDasharray="3 3" />
                          <text x={46} y={y + 4} textAnchor="end" fontSize={10} fill="#8b9ab0">
                            {v.toFixed(1)}
                          </text>
                        </g>
                      );
                    })}
                    {chartData.sortedX.map((lbl, idx) => {
                      const x =
                        chartData.sortedX.length <= 1
                          ? 330
                          : 70 + (idx / (chartData.sortedX.length - 1)) * 525;
                      return (
                        <g key={lbl}>
                          <line x1={x} y1={30} x2={x} y2={200} stroke="#162130" />
                          <text x={x} y={220} textAnchor="middle" fontSize={10} fill="#94a3b8">
                            {lbl.length > 12 ? `${lbl.slice(0, 12)}…` : lbl}
                          </text>
                        </g>
                      );
                    })}

                    {chartData.means.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth={2}
                        points={chartData.means
                          .map((m) => {
                            const x = 70 + (m.xOrder / (chartData.sortedX.length - 1)) * 525;
                            const y =
                              200 -
                              ((m.meanY - chartData.minY) / Math.max(1e-6, chartData.maxY - chartData.minY)) * 170;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(" ")}
                      />
                    )}

                    {chartData.points.map((pt) => {
                      const x =
                        chartData.sortedX.length <= 1
                          ? 330
                          : 70 + (pt.xOrder / (chartData.sortedX.length - 1)) * 525;
                      const y =
                        200 -
                        ((pt.yVal - chartData.minY) / Math.max(1e-6, chartData.maxY - chartData.minY)) * 170;
                      return (
                        <circle key={pt.caseId} cx={x} cy={y} r={4} fill="#fbbf24" opacity={0.85}>
                          <title>{`${pt.caseId}: X=${pt.xLabel}, Y=${pt.yVal.toFixed(2)}`}</title>
                        </circle>
                      );
                    })}
                  </svg>
                </div>
              )}

              <div className="panel-card">
                <b>全样本 KPI 推演明细 ({results.length} 组)</b>
                <div style={{ maxHeight: 340, overflow: "auto", marginTop: 8 }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Case ID</th>
                        <th>Seed</th>
                        {cfg.factors.map((f) => (
                          <th key={f.id}>{f.label || f.id}</th>
                        ))}
                        <th>状态</th>
                        <th>耗时(ms)</th>
                        <th>蓝损</th>
                        <th>红损</th>
                        <th>发射/命中</th>
                        <th>Pk</th>
                        <th>首次探测(s)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r) => {
                        const spec = cases.find((c) => c.caseId === r.case_id);
                        return (
                          <tr key={r.case_id}>
                            <td className="mono">{r.case_id}</td>
                            <td className="mono">{r.seed}</td>
                            {cfg.factors.map((f) => (
                              <td key={f.id} className="mono">{spec ? String(spec.factorValues[f.id] ?? "") : ""}</td>
                            ))}
                            <td>
                              <span className={r.ok ? "badge-ok" : "badge-priv"}>
                                {r.ok ? "OK" : `ERR ${r.exit_code}`}
                              </span>
                            </td>
                            <td className="mono">{r.duration_ms}</td>
                            <td className="mono">{r.kpis.blue_losses}</td>
                            <td className="mono">{r.kpis.red_losses}</td>
                            <td className="mono">{r.kpis.weapon_fired} / {r.kpis.weapon_hits}</td>
                            <td className="mono">{(r.kpis.pk_rate * 100).toFixed(1)}%</td>
                            <td className="mono">
                              {r.kpis.first_detect_sec !== null ? `${r.kpis.first_detect_sec.toFixed(1)}` : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
};
