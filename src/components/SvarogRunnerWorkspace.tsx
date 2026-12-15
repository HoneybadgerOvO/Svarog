import React, { useEffect, useMemo, useState } from "react";
import { generateAfsimProjectFiles } from "../afsim/generator";
import type {
  AfsimProject,
  AfsimRunResult,
  AfsimValidationResult,
  SvarogConfig,
} from "../afsim/types";
import { isTauriRuntime, openInExplorer, tauriInvoke } from "../tauriBridge";

interface SaveProjectResult {
  saved_dir: string;
  message: string;
}

interface Props {
  project: AfsimProject;
  currentProjectDir: string | null;
  svarogConfig: SvarogConfig;
  onChangeConfig: (next: SvarogConfig) => void;
  onPickMissionExe: () => void;
  onPickWarlockExe: () => void;
  onLaunchWarlock: (saveFirst: boolean) => Promise<void>;
  onSavedProject: (savedDir?: string) => void;
}

export const SvarogRunnerWorkspace: React.FC<Props> = ({
  project,
  currentProjectDir,
  svarogConfig,
  onChangeConfig,
  onPickMissionExe,
  onPickWarlockExe,
  onLaunchWarlock,
  onSavedProject,
}) => {
  const [validation, setValidation] = useState<AfsimValidationResult | null>(null);
  const [runResult, setRunResult] = useState<AfsimRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [svarogRoot, setSvarogRoot] = useState<string>("<Svarog_DIR>");

  useEffect(() => {
    if (!isTauriRuntime()) return;
    tauriInvoke<string>("get_svarog_root_path")
      .then((root) => {
        if (root) setSvarogRoot(root);
      })
      .catch(() => {});
  }, []);

  const mcpConfigJson = useMemo(() => {
    const cleanRoot = svarogRoot.replace(/\\/g, "/");
    return JSON.stringify(
      {
        mcpServers: {
          svarog: {
            command: "node",
            args: [`${cleanRoot}/mcp-dist/mcp-server/src/server.js`],
            env: {
              SVAROG_ROOT: cleanRoot,
            },
          },
        },
      },
      null,
      2
    );
  }, [svarogRoot]);

  const filesMap = useMemo(() => generateAfsimProjectFiles(project), [project]);
  const fileEntries = useMemo(
    () =>
      Object.entries(filesMap).sort(([a], [b]) =>
        a === "main.txt" ? -1 : b === "main.txt" ? 1 : a.localeCompare(b)
      ),
    [filesMap]
  );

  async function handleSaveConfig() {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式仅保存在内存中");
      return;
    }
    try {
      const msg = await tauriInvoke<string>("save_svarog_config", { config: svarogConfig });
      setStatusMsg(msg);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function handleValidateAndSave() {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法执行 Rust WSF 静态校验或写盘");
      return;
    }
    try {
      const val = await tauriInvoke<AfsimValidationResult>("validate_afsim_project", {
        files: filesMap,
        externalPaths: project.config.externalFilePaths,
        exportMode: project.config.exportMode,
      });
      setValidation(val);
      if (!val.ok) {
        setStatusMsg(`静态校验未通过 (${val.errors.length} 个错误)`);
        return false;
      }
      const saveRes = await tauriInvoke<SaveProjectResult>("save_afsim_project", {
        projectName: project.config.projectName,
        files: filesMap,
        customDir: currentProjectDir,
      });
      setStatusMsg(`静态校验通过 · ${saveRes.message}`);
      onSavedProject(saveRes.saved_dir);
      return saveRes.saved_dir;
    } catch (e) {
      setStatusMsg(String(e));
      return null;
    }
  }

  async function handleRunMission(parseOnly: boolean, saveFirst = true) {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法启动本地 AFSIM mission.exe");
      return;
    }
    if (!svarogConfig.mission_exe_path.trim()) {
      setStatusMsg("请先通过「浏览选择 mission.exe...」配置本机 AFSIM 可执行程序");
      return;
    }
    setBusy(true);
    try {
      let targetDir = currentProjectDir;
      if (saveFirst) {
        const savedDir = await handleValidateAndSave();
        if (!savedDir) {
          setBusy(false);
          return;
        }
        targetDir = savedDir;
      }
      await tauriInvoke<string>("save_svarog_config", { config: svarogConfig });
      setStatusMsg(parseOnly ? "正在调用 mission.exe -list-variables 校验语法..." : "正在调用 AFSIM mission.exe 运行推演...");
      const res = await tauriInvoke<AfsimRunResult>("run_afsim_mission", {
        projectName: project.config.projectName,
        missionExe: svarogConfig.mission_exe_path.trim(),
        parseOnly,
        projectDir: targetDir,
      });
      setRunResult(res);
      setStatusMsg(
        res.ok
          ? parseOnly
            ? "AFSIM mission.exe 语法检查通过"
            : "AFSIM 推演完成"
          : `AFSIM 返回退出码 ${res.exit_code}`
      );
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleWarlockClick(saveFirst: boolean) {
    setBusy(true);
    try {
      await onLaunchWarlock(saveFirst);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 1. Mission.exe 配置与执行条 */}
      <div className="panel-card">
        <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <div>
            <b>AFSIM 2.9 工程校验与本机 mission.exe 集成</b>
            <span className="muted-txt" style={{ marginLeft: 10 }}>
              当前工程: <b className="mono">{project.config.projectName}</b> ({fileEntries.length} 个模块化 .txt)
            </span>
          </div>
          <div className="editor-row" style={{ flexWrap: "wrap" }}>
            <button onClick={() => void handleValidateAndSave()} disabled={busy}>1. 静态校验并导出 .txt</button>
            <button onClick={() => void handleRunMission(true, true)} disabled={busy}>2. mission.exe 语法检查</button>
            <button className="btn-primary" onClick={() => void handleRunMission(false, true)} disabled={busy}>3. 运行 AFSIM 推演</button>
            <button className="btn-primary" onClick={() => void handleWarlockClick(true)} disabled={busy}>4. 启动 Warlock 可视化模拟</button>
            <button onClick={() => void handleRunMission(false, false)} disabled={busy} title="直接执行磁盘现有 main.txt，不从编辑器内存重写">直接运行磁盘工程</button>
            <button onClick={() => void handleWarlockClick(false)} disabled={busy} title="直接用 Warlock 打开磁盘现有 main.txt，不从编辑器内存重写">Warlock 打开磁盘工程</button>
            <button
              onClick={() => void openInExplorer(currentProjectDir || `projects/${project.config.projectName}`)}
              disabled={busy}
            >
              在资源管理器中打开目录
            </button>
          </div>
        </div>

        <div className="editor-row" style={{ marginBottom: 6 }}>
          <label className="muted-txt" style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
            mission.exe 路径:
            <input
              style={{ flex: 1 }}
              value={svarogConfig.mission_exe_path}
              onChange={(e) => onChangeConfig({ ...svarogConfig, mission_exe_path: e.target.value })}
              placeholder="例如: C:\AFSIM\afsim-2.9.0-win64\bin\mission.exe"
            />
          </label>
          <button className="btn-primary" onClick={onPickMissionExe}>浏览选择 mission.exe...</button>
          <button onClick={() => void handleSaveConfig()}>保存路径配置</button>
        </div>

        <div className="editor-row">
          <label className="muted-txt" style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
            warlock.exe 路径:
            <input
              style={{ flex: 1 }}
              value={svarogConfig.warlock_exe_path || ""}
              onChange={(e) => onChangeConfig({ ...svarogConfig, warlock_exe_path: e.target.value })}
              placeholder="留空时自动尝试使用 mission.exe 同目录下的 warlock.exe"
            />
          </label>
          <button onClick={onPickWarlockExe}>浏览选择 warlock.exe...</button>
        </div>
        {statusMsg && <div className="muted-txt" style={{ marginTop: 8 }}>{statusMsg}</div>}
      </div>

      {/* 2. 模块化文件拓扑 + 静态校验详情 */}
      <div className="split-cards">
        <div className="panel-card">
          <b>main.txt 模块化文件清单 ({fileEntries.length} 个文件)</b>
          <div className="muted-txt" style={{ margin: "4px 0 8px 0" }}>
            入口文件 main.txt 按 AFSIM 依赖顺序通过 include_once 连接各职责子文件：
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>相对路径</th>
                <th>行数</th>
                <th>字节</th>
              </tr>
            </thead>
            <tbody>
              {fileEntries.map(([name, txt]) => (
                <tr key={name}>
                  <td className="mono">{name}</td>
                  <td>{txt.split(/\r?\n/).length}</td>
                  <td>{txt.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel-card">
          <b>WSF 多文件静态校验报告</b>
          {validation ? (
            <div style={{ marginTop: 8 }}>
              <div style={{ marginBottom: 8 }}>
                {validation.ok ? <span className="badge-ok">PASS</span> : <span className="badge-priv">FAIL</span>}
                <span className="muted-txt" style={{ marginLeft: 8 }}>
                  文件 {validation.file_count} · 平台 {validation.platform_count} · 航线 {validation.route_count} · 行为 {validation.behavior_count} · 脚本 {validation.script_count}
                </span>
              </div>
              {validation.errors.length === 0 && validation.warnings.length === 0 && (
                <div className="muted-txt">所有 include 引用、块闭合与航线引用均校验通过。</div>
              )}
              {validation.errors.map((e, i) => <div key={i} className="warn-txt">• {e}</div>)}
              {validation.warnings.map((w, i) => <div key={i} className="muted-txt">! {w}</div>)}
              {validation.include_edges.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <div className="muted-txt">Include 依赖边 ({validation.include_edges.length}):</div>
                  <pre className="code-box" style={{ maxHeight: 160, marginTop: 4 }}>
                    {validation.include_edges.map(([a, b]) => `${a} -> ${b}`).join("\n")}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="muted-txt" style={{ marginTop: 8 }}>
              点击上方「1. 静态校验并导出 .txt」检查跨文件块闭合、include 拓扑、重复平台与未定义航线。
            </div>
          )}
        </div>
      </div>

      {/* 3. mission.exe 执行输出 */}
      <div className="panel-card">
        <b>mission.exe 执行控制台输出</b>
        {runResult ? (
          <div style={{ marginTop: 8 }}>
            <div className="editor-row" style={{ marginBottom: 6 }}>
              <span className={runResult.ok ? "badge-ok" : "badge-priv"}>
                EXIT {runResult.exit_code}
              </span>
              <span className="mono muted-txt">{runResult.command}</span>
            </div>
            {runResult.output_files.length > 0 && (
              <div className="muted-txt" style={{ marginBottom: 6 }}>
                产物文件 (供 Mystic 查看): {runResult.output_files.join(" | ")}
              </div>
            )}
            <pre className="code-box" style={{ maxHeight: 240 }}>
              {[runResult.stdout, runResult.stderr].filter(Boolean).join("\n--- STDERR ---\n") || "(无输出)"}
            </pre>
          </div>
        ) : (
          <div className="muted-txt" style={{ marginTop: 8 }}>
            尚未运行外部 mission.exe。配置本机 AFSIM bin/mission.exe 路径后即可一键校验与推演。
          </div>
        )}
      </div>

      {/* 4. 本地 AI / MCP Server 配置卡片 */}
      <div className="panel-card">
        <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <div>
            <b>本地 AI / MCP Server 接入配置 (<span className="mono">svarog-mcp</span>)</b>
            <span className="muted-txt" style={{ marginLeft: 10 }}>
              支持 Claude Desktop / Cursor / Antigravity / 本地 Agent 通过 stdio JSON-RPC 语义化编辑工程
            </span>
          </div>
          <div className="editor-row">
            <button
              className="btn-primary"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(mcpConfigJson)
                  .then(() => setStatusMsg("已复制 svarog-mcp 客户端 JSON 配置到剪贴板"))
                  .catch(() => setStatusMsg("复制失败，请手动选中下方 JSON"));
              }}
            >
              复制 MCP 配置 JSON
            </button>
            <button
              onClick={() => void openInExplorer(`${svarogRoot}\\mcp-server`)}
            >
              打开 mcp-server 目录
            </button>
          </div>
        </div>
        <div className="muted-txt" style={{ marginBottom: 8 }}>
          提供 13 个高层次语义工具（<span className="mono">svarog_create_project</span> / <span className="mono">svarog_upsert_platform</span> / <span className="mono">svarog_set_route</span> / <span className="mono">svarog_generate_formation</span> / <span className="mono">svarog_upsert_zone</span> / <span className="mono">svarog_upsert_trigger_flow</span> / <span className="mono">svarog_assign_behavior_tree</span> / <span className="mono">svarog_validate_project</span> / <span className="mono">svarog_generate_doe_matrix</span> 等）。当「工具 → 自动热重载外部/MCP 改动」开启时，桌面端每 1.5s 自动同步外部写入并支持 <span className="mono">Ctrl+Z</span> 撤销。
        </div>
        <pre className="code-box" style={{ maxHeight: 220 }}>{mcpConfigJson}</pre>
      </div>
    </div>
  );
};
