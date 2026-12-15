import React, { useEffect, useRef, useState } from "react";
import { LAYOUT_PRESETS, type LayoutPresetId, type LayoutState, type LayoutUpdater } from "./ResizableLayout";

type MenuId = "file" | "edit" | "view" | "tools" | null;

interface Props {
  activeTab: "scenario" | "triggers" | "bt" | "library" | "doe" | "runner";
  projectName: string;
  currentProjectDir: string | null;
  globalStatus: string;
  recentProjects: string[];
  layout: LayoutState;
  autoReloadEnabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasSelectedPlatform: boolean;
  onNewProject: () => void;
  onOpenProjectDir: () => void;
  onOpenRecentProject: (dir: string) => void;
  onImportEntryTxt: () => void;
  onSaveProject: () => void;
  onExportProjectToDir: () => void;
  onOpenInExplorer: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onReverseSelectedRoute: () => void;
  onClearSelectedRoute: () => void;
  onSwitchTab: (tab: "scenario" | "triggers" | "bt" | "library" | "doe" | "runner") => void;
  onChangeLayout: (next: LayoutUpdater) => void;
  onApplyLayoutPreset: (preset: LayoutPresetId) => void;
  onToggleAutoReload: () => void;
  onResetDemoProject: () => void;
  onPickMissionExe: () => void;
  onPickWarlockExe: () => void;
  onLaunchWarlock: () => void;
  onAddLibraryDir: () => void;
  onRunValidation: () => void;
}

export const SvarogMenuBar: React.FC<Props> = ({
  activeTab,
  projectName,
  currentProjectDir,
  globalStatus,
  recentProjects,
  layout,
  autoReloadEnabled,
  canUndo,
  canRedo,
  hasSelectedPlatform,
  onNewProject,
  onOpenProjectDir,
  onOpenRecentProject,
  onImportEntryTxt,
  onSaveProject,
  onExportProjectToDir,
  onOpenInExplorer,
  onUndo,
  onRedo,
  onDuplicateSelected,
  onDeleteSelected,
  onReverseSelectedRoute,
  onClearSelectedRoute,
  onSwitchTab,
  onChangeLayout,
  onApplyLayoutPreset,
  onToggleAutoReload,
  onResetDemoProject,
  onPickMissionExe,
  onPickWarlockExe,
  onLaunchWarlock,
  onAddLibraryDir,
  onRunValidation,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(ev: MouseEvent) {
      if (barRef.current && !barRef.current.contains(ev.target as Node)) {
        setOpenMenu(null);
      }
    }
    function handleEsc(ev: KeyboardEvent) {
      if (ev.key === "Escape") setOpenMenu(null);
    }
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, []);

  function exec(fn: () => void) {
    setOpenMenu(null);
    fn();
  }

  return (
    <div ref={barRef} className="menu-bar">
      {/* 文件 (File) */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${openMenu === "file" ? "open" : ""}`}
          onClick={() => setOpenMenu(openMenu === "file" ? null : "file")}
          onMouseEnter={() => {
            if (openMenu !== null) setOpenMenu("file");
          }}
        >
          文件 (F)
        </button>
        {openMenu === "file" && (
          <div className="menu-dropdown">
            <button className="menu-action" onClick={() => exec(onNewProject)}>
              <span>新建工程</span>
              <span className="menu-shortcut">Ctrl+N</span>
            </button>
            <button className="menu-action" onClick={() => exec(onOpenProjectDir)}>
              <span>打开工程目录...</span>
              <span className="menu-shortcut">Ctrl+O</span>
            </button>
            <button className="menu-action" onClick={() => exec(onImportEntryTxt)}>
              <span>导入 AFSIM 入口 (.txt)...</span>
              <span className="menu-shortcut">Ctrl+I</span>
            </button>
            {recentProjects.length > 0 && (
              <>
                <div className="menu-sep" />
                <div className="muted-txt" style={{ padding: "2px 10px" }}>最近打开的工程：</div>
                {recentProjects.slice(0, 6).map((dir) => (
                  <button
                    key={dir}
                    className="menu-action"
                    title={dir}
                    onClick={() => exec(() => onOpenRecentProject(dir))}
                  >
                    <span className="mono" style={{ fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", maxWidth: 215 }}>
                      {dir.split(/[\\/]/).pop() || dir}
                    </span>
                    <span className="menu-shortcut">打开</span>
                  </button>
                ))}
              </>
            )}
            <div className="menu-sep" />
            <button className="menu-action" onClick={() => exec(onSaveProject)}>
              <span>保存当前工程</span>
              <span className="menu-shortcut">Ctrl+S</span>
            </button>
            <button className="menu-action" onClick={() => exec(onExportProjectToDir)}>
              <span>导出模块化工程到目录...</span>
              <span className="menu-shortcut">Ctrl+Shift+E</span>
            </button>
            <div className="menu-sep" />
            <button className="menu-action" onClick={() => exec(onOpenInExplorer)}>
              <span>在资源管理器中打开工程目录</span>
              <span className="menu-shortcut">Explorer</span>
            </button>
          </div>
        )}
      </div>

      {/* 编辑 (Edit) */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${openMenu === "edit" ? "open" : ""}`}
          onClick={() => setOpenMenu(openMenu === "edit" ? null : "edit")}
          onMouseEnter={() => {
            if (openMenu !== null) setOpenMenu("edit");
          }}
        >
          编辑 (E)
        </button>
        {openMenu === "edit" && (
          <div className="menu-dropdown">
            <button className="menu-action" disabled={!canUndo} onClick={() => exec(onUndo)}>
              <span>撤销</span>
              <span className="menu-shortcut">Ctrl+Z</span>
            </button>
            <button className="menu-action" disabled={!canRedo} onClick={() => exec(onRedo)}>
              <span>重做</span>
              <span className="menu-shortcut">Ctrl+Y</span>
            </button>
            <div className="menu-sep" />
            <button className="menu-action" disabled={!hasSelectedPlatform} onClick={() => exec(onDuplicateSelected)}>
              <span>复制选中平台</span>
              <span className="menu-shortcut">Ctrl+D</span>
            </button>
            <button className="menu-action" disabled={!hasSelectedPlatform} onClick={() => exec(onDeleteSelected)}>
              <span>删除选中平台</span>
              <span className="menu-shortcut">Del</span>
            </button>
            <div className="menu-sep" />
            <button className="menu-action" disabled={!hasSelectedPlatform} onClick={() => exec(onReverseSelectedRoute)}>
              <span>反转选中平台航线</span>
            </button>
            <button className="menu-action" disabled={!hasSelectedPlatform} onClick={() => exec(onClearSelectedRoute)}>
              <span>清空选中平台航线</span>
            </button>
          </div>
        )}
      </div>

      {/* 视图 (View) */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${openMenu === "view" ? "open" : ""}`}
          onClick={() => setOpenMenu(openMenu === "view" ? null : "view")}
          onMouseEnter={() => {
            if (openMenu !== null) setOpenMenu("view");
          }}
        >
          视图 (V)
        </button>
        {openMenu === "view" && (
          <div className="menu-dropdown">
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("scenario"))}>
              <span>{activeTab === "scenario" ? "✓ " : ""}场景可视化编辑</span>
            </button>
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("triggers"))}>
              <span>{activeTab === "triggers" ? "✓ " : ""}触发器编排 (Triggers)</span>
            </button>
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("bt"))}>
              <span>{activeTab === "bt" ? "✓ " : ""}行为树编排 (BT)</span>
            </button>
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("library"))}>
              <span>{activeTab === "library" ? "✓ " : ""}AFSIM 类型库</span>
            </button>
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("doe"))}>
              <span>{activeTab === "doe" ? "✓ " : ""}实验设计 (DOE)</span>
            </button>
            <button className="menu-action" onClick={() => exec(() => onSwitchTab("runner"))}>
              <span>{activeTab === "runner" ? "✓ " : ""}校验与运行</span>
            </button>
            <div className="menu-sep" />
            <div className="muted-txt" style={{ padding: "2px 10px" }}>面板显示开关：</div>
            <button
              className="menu-action"
              onClick={() => exec(() => onChangeLayout({ ...layout, showLeft: !layout.showLeft }))}
            >
              <span>{layout.showLeft ? "✓ " : ""}显示左侧面板</span>
            </button>
            <button
              className="menu-action"
              onClick={() => exec(() => onChangeLayout({ ...layout, showRight: !layout.showRight }))}
            >
              <span>{layout.showRight ? "✓ " : ""}显示右侧检查器</span>
            </button>
            <button
              className="menu-action"
              onClick={() => exec(() => onChangeLayout({ ...layout, showBottom: !layout.showBottom }))}
            >
              <span>{layout.showBottom ? "✓ " : ""}显示底部兵力条</span>
            </button>
            <div className="menu-sep" />
            <div className="muted-txt" style={{ padding: "2px 10px" }}>布局预设 (UE 风格)：</div>
            {(Object.keys(LAYOUT_PRESETS) as LayoutPresetId[]).map((pid) => (
              <button
                key={pid}
                className="menu-action"
                onClick={() => exec(() => onApplyLayoutPreset(pid))}
              >
                <span>{LAYOUT_PRESETS[pid].label}</span>
              </button>
            ))}
            <div className="menu-sep" />
            <button className="menu-action" onClick={() => exec(onResetDemoProject)}>
              <span>载入海峡防空示范工程</span>
            </button>
          </div>
        )}
      </div>

      {/* 工具 (Tools) */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${openMenu === "tools" ? "open" : ""}`}
          onClick={() => setOpenMenu(openMenu === "tools" ? null : "tools")}
          onMouseEnter={() => {
            if (openMenu !== null) setOpenMenu("tools");
          }}
        >
          工具 (T)
        </button>
        {openMenu === "tools" && (
          <div className="menu-dropdown">
            <button className="menu-action" onClick={() => exec(onPickMissionExe)}>
              <span>选择 AFSIM mission.exe 路径...</span>
              <span className="menu-shortcut">Explorer</span>
            </button>
            <button className="menu-action" onClick={() => exec(onPickWarlockExe)}>
              <span>选择 AFSIM warlock.exe 路径...</span>
              <span className="menu-shortcut">Explorer</span>
            </button>
            <button className="menu-action" onClick={() => exec(onLaunchWarlock)}>
              <span>启动 Warlock 可视化模拟</span>
              <span className="menu-shortcut">Warlock</span>
            </button>
            <button className="menu-action" onClick={() => exec(onAddLibraryDir)}>
              <span>添加 AFSIM 类型库目录...</span>
              <span className="menu-shortcut">Explorer</span>
            </button>
            <div className="menu-sep" />
            <button className="menu-action" onClick={() => exec(onRunValidation)}>
              <span>运行 WSF 多文件静态校验</span>
            </button>
            <button className="menu-action" onClick={() => exec(onToggleAutoReload)}>
              <span>{autoReloadEnabled ? "✓ " : ""}自动热重载外部/MCP 改动</span>
            </button>
          </div>
        )}
      </div>

      <div className="menu-status mono">
        {globalStatus ? (
          <span>{globalStatus}</span>
        ) : (
          <span className="muted-txt">
            目录: {currentProjectDir || `projects/${projectName}`}
          </span>
        )}
      </div>
    </div>
  );
};
