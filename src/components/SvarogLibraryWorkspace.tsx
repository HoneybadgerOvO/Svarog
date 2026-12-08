import React, { useMemo, useState } from "react";
import type { AfsimLibraryItem } from "../afsim/types";
import { isTauriRuntime, openInExplorer, pickFolder, tauriInvoke } from "../tauriBridge";

interface Props {
  libraryItems: AfsimLibraryItem[];
  libraryPaths: string[];
  onChangeLibraryPaths: (paths: string[]) => void;
  onUpdateItems: (items: AfsimLibraryItem[]) => void;
  onMountDirectoryToProject: (dirPath: string) => void;
}

export const SvarogLibraryWorkspace: React.FC<Props> = ({
  libraryItems,
  libraryPaths,
  onChangeLibraryPaths,
  onUpdateItems,
  onMountDirectoryToProject,
}) => {
  const [newPath, setNewPath] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "platform_type" | "sensor" | "weapon" | "signature">("all");
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<AfsimLibraryItem | null>(null);
  const [statusMsg, setStatusMsg] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return libraryItems.filter((it) => {
      if (kindFilter !== "all" && it.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.base_type.toLowerCase().includes(q) ||
        it.domain.toLowerCase().includes(q) ||
        it.source_file.toLowerCase().includes(q)
      );
    });
  }, [libraryItems, kindFilter, search]);

  async function scanDirs(dirs: string[]) {
    if (!isTauriRuntime()) {
      setStatusMsg("浏览器预览模式无法扫描本地磁盘目录；请在 Tauri 桌面端扫描 .txt 类型库");
      return;
    }
    try {
      const items = await tauriInvoke<AfsimLibraryItem[]>("scan_afsim_library", { extraDirs: dirs });
      onUpdateItems(items);
      setStatusMsg(`扫描完成：共发现 ${items.length} 条 AFSIM 定义`);
      if (items.length > 0 && !selectedItem) setSelectedItem(items[0]);
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  function addPathAndScan(rawPath: string) {
    const p = rawPath.trim();
    if (!p) return;
    const next = libraryPaths.includes(p) ? libraryPaths : [...libraryPaths, p];
    onChangeLibraryPaths(next);
    setNewPath("");
    void scanDirs(next);
  }

  async function handleBrowseDir() {
    const dir = await pickFolder("选择 AFSIM 类型库目录（包含 .txt 定义）");
    if (dir) addPathAndScan(dir);
  }

  return (
    <div className="workspace-pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="panel-card">
        <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <div>
            <b>AFSIM 2.9 类型库浏览器</b>
            <span className="muted-txt" style={{ marginLeft: 10 }}>
              自动扫描 Svarog/library 与自定义 AFSIM .txt 目录中的 platform_type / sensor / weapon / signature
            </span>
          </div>
          <button className="btn-primary" onClick={() => scanDirs(libraryPaths)}>重新扫描全部目录</button>
        </div>

        <div className="editor-row">
          <input
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="添加本地 AFSIM 类型库目录（例如 D:\AFSIM\demos\common）..."
            style={{ flex: 1 }}
          />
          <button onClick={() => addPathAndScan(newPath)}>添加并扫描</button>
          <button className="btn-primary" onClick={() => void handleBrowseDir()}>浏览选择目录...</button>
        </div>

        {libraryPaths.length > 0 && (
          <div className="editor-row" style={{ marginTop: 8 }}>
            {libraryPaths.map((p) => (
              <span key={p} className="strip-chip" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span className="mono">{p}</span>
                <button
                  onClick={() => onMountDirectoryToProject(p)}
                  title="作为 file_path 挂载到当前场景 main.txt"
                >
                  挂载到场景
                </button>
                <button
                  onClick={() => {
                    const next = libraryPaths.filter((x) => x !== p);
                    onChangeLibraryPaths(next);
                    scanDirs(next);
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {statusMsg && <div className="muted-txt" style={{ marginTop: 6 }}>{statusMsg}</div>}
      </div>

      <div className="split-cards" style={{ flex: 1, minHeight: 0 }}>
        <div className="panel-card" style={{ display: "flex", flexDirection: "column", minHeight: 420 }}>
          <div className="editor-row" style={{ marginBottom: 8 }}>
            <input
              placeholder="搜索类型名 / 域 / 来源文件..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1 }}
            />
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}>
              <option value="all">全部 ({libraryItems.length})</option>
              <option value="platform_type">platform_type</option>
              <option value="sensor">sensor</option>
              <option value="weapon">weapon</option>
              <option value="signature">signature</option>
            </select>
          </div>
          <div style={{ flex: 1, overflowY: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>类别</th>
                  <th>基类 / 域</th>
                  <th>位置</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it, idx) => (
                  <tr
                    key={`${it.source_file}:${it.line_no}:${idx}`}
                    style={{
                      cursor: "pointer",
                      background: selectedItem === it ? "#1e293b" : undefined,
                    }}
                    onClick={() => setSelectedItem(it)}
                  >
                    <td className="mono">{it.name}</td>
                    <td><span className="badge-ok">{it.kind}</span></td>
                    <td className="muted-txt">{it.base_type || "-"} {it.domain ? `(${it.domain})` : ""}</td>
                    <td className="muted-txt mono">{it.source_file.split(/[\\/]/).pop()}:{it.line_no}</td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted-txt">暂无匹配条目。点击「重新扫描全部目录」或添加本地 .txt 路径。</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card" style={{ display: "flex", flexDirection: "column", minHeight: 420 }}>
          {selectedItem ? (
            <>
              <div className="editor-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                <div>
                  <b className="mono">{selectedItem.name}</b>
                  <span className="badge-amber" style={{ marginLeft: 8 }}>{selectedItem.kind}</span>
                </div>
                <div className="editor-row">
                  <button
                    onClick={() => {
                      const dir = selectedItem.source_file.replace(/[\\/][^\\/]+$/, "");
                      onMountDirectoryToProject(dir);
                      setStatusMsg(`已将目录 ${dir} 加入当前工程 file_path`);
                    }}
                  >
                    加入当前工程 file_path
                  </button>
                  <button onClick={() => void openInExplorer(selectedItem.source_file)}>
                    在资源管理器中打开
                  </button>
                </div>
              </div>
              <div className="muted-txt mono" style={{ marginBottom: 8 }}>
                文件: {selectedItem.source_file}:{selectedItem.line_no}
              </div>
              <pre className="code-box" style={{ flex: 1, margin: 0 }}>{selectedItem.snippet}</pre>
            </>
          ) : (
            <div className="muted-txt">在左侧选择一条 AFSIM 类型定义以查看完整 WSF 源码块。</div>
          )}
        </div>
      </div>
    </div>
  );
};
