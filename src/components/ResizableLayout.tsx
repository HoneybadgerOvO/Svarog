import React, { useRef, useState } from "react";

export type LayoutPresetId = "standard" | "wide_map" | "code_focus" | "zen_canvas";

export interface LayoutState {
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  showLeft: boolean;
  showRight: boolean;
  showBottom: boolean;
}

export type LayoutUpdater = LayoutState | ((prev: LayoutState) => LayoutState);

export const DEFAULT_LAYOUT: LayoutState = {
  leftWidth: 270,
  rightWidth: 390,
  bottomHeight: 38,
  showLeft: true,
  showRight: true,
  showBottom: true,
};

export const LAYOUT_PRESETS: Record<LayoutPresetId, { label: string; state: LayoutState }> = {
  standard: {
    label: "标准三栏",
    state: { ...DEFAULT_LAYOUT },
  },
  wide_map: {
    label: "宽屏态势模式",
    state: {
      leftWidth: 240,
      rightWidth: 340,
      bottomHeight: 36,
      showLeft: false,
      showRight: true,
      showBottom: true,
    },
  },
  code_focus: {
    label: "源码/参数双栏",
    state: {
      leftWidth: 240,
      rightWidth: 560,
      bottomHeight: 36,
      showLeft: false,
      showRight: true,
      showBottom: false,
    },
  },
  zen_canvas: {
    label: "极简全屏画布",
    state: {
      leftWidth: 260,
      rightWidth: 380,
      bottomHeight: 36,
      showLeft: false,
      showRight: false,
      showBottom: false,
    },
  },
};

const STORAGE_KEY = "svarog.layout.v2";

export function clampLayout(next: LayoutState): LayoutState {
  return {
    leftWidth: Math.max(180, Math.min(480, Math.round(next.leftWidth))),
    rightWidth: Math.max(260, Math.min(720, Math.round(next.rightWidth))),
    bottomHeight: Math.max(28, Math.min(180, Math.round(next.bottomHeight))),
    showLeft: Boolean(next.showLeft),
    showRight: Boolean(next.showRight),
    showBottom: Boolean(next.showBottom),
  };
}

export function loadLayoutState(): LayoutState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<LayoutState>;
    return clampLayout({ ...DEFAULT_LAYOUT, ...parsed });
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayoutState(state: LayoutState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clampLayout(state)));
  } catch {
    // Ignore storage quota errors
  }
}

interface SplitHandleProps {
  orientation: "vertical" | "horizontal";
  onDrag: (deltaPx: number) => void;
  onDoubleClick?: () => void;
  title?: string;
}

export const SplitHandle: React.FC<SplitHandleProps> = ({
  orientation,
  onDrag,
  onDoubleClick,
  title,
}) => {
  const activeRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const onDragRef = useRef(onDrag);
  onDragRef.current = onDrag;

  function onPointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    ev.preventDefault();
    ev.stopPropagation();
    const targetEl = ev.currentTarget;
    try {
      targetEl.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    activeRef.current = true;
    setDragging(true);
    let lastPos = orientation === "vertical" ? ev.clientX : ev.clientY;
    document.body.style.userSelect = "none";
    document.body.style.cursor = orientation === "vertical" ? "col-resize" : "row-resize";

    const cleanup = () => {
      if (!activeRef.current) return;
      activeRef.current = false;
      setDragging(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      try {
        if (targetEl.hasPointerCapture(ev.pointerId)) {
          targetEl.releasePointerCapture(ev.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
      window.dispatchEvent(new Event("resize"));
    };

    const onMove = (me: PointerEvent) => {
      if (!activeRef.current) return;
      const curPos = orientation === "vertical" ? me.clientX : me.clientY;
      const delta = curPos - lastPos;
      if (delta !== 0) {
        lastPos = curPos;
        onDragRef.current(delta);
        window.dispatchEvent(new Event("resize"));
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
  }

  return (
    <div
      className={`${orientation === "vertical" ? "split-handle-v" : "split-handle-h"}${dragging ? " dragging" : ""}`}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      title={title || (orientation === "vertical" ? "拖拽调整宽度（双击重置）" : "拖拽调整高度（双击重置）")}
    />
  );
};
