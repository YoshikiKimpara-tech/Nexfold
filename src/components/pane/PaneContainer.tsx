import { useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { Columns2, Rows2 } from "lucide-react";
import { useRef } from "react";
import { ja } from "../../i18n/ja";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import { Pane } from "./Pane";

/** シングルペイン時、タブドラッグ中だけ出る分割ゾーン(右=左右分割 / 下=上下分割) */
function SplitDropZone({ direction }: { direction: "row" | "column" }) {
  const column = direction === "column";
  const drop = useDroppable({
    id: column ? "split-bottom" : "split-right",
    data: { type: "split", splitDirection: direction },
  });
  return (
    <div
      ref={drop.setNodeRef}
      className={clsx("split-zone", { over: drop.isOver, bottom: column })}
    >
      {column ? <Rows2 size={22} /> : <Columns2 size={22} />}
      {column ? ja.dnd.splitDown : ja.dnd.splitRight}
    </div>
  );
}

type SplitKey = "paneSplit" | "paneSplitV";

export function PaneContainer() {
  const layout = useSettingsStore((s) => s.layout);
  const paneSplit = useSettingsStore((s) => s.paneSplit);
  const paneSplitV = useSettingsStore((s) => s.paneSplitV);
  const dividerVisible = useSettingsStore((s) => s.paneDividerVisible);
  const vertical = useSettingsStore((s) => s.paneDirection === "column");
  const containerRef = useRef<HTMLDivElement>(null);

  /** 仕切りのドラッグ。axis=x は列の比率、y は行の比率。どの設定に書くかは key で指定
      (2分割の上下向きは paneSplit を縦に使い、4分割は paneSplit=列 / paneSplitV=行) */
  const startResize = (e: React.MouseEvent, axis: "x" | "y", key: SplitKey) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const raw =
        axis === "y"
          ? (ev.clientY - rect.top) / rect.height
          : (ev.clientX - rect.left) / rect.width;
      const ratio = Math.min(0.85, Math.max(0.15, raw));
      useSettingsStore.getState().update({ [key]: ratio });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = axis === "y" ? "ns-resize" : "ew-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const tabDragging = useUiStore((s) => s.drag?.kind === "tab");
  const canSplit = useTabsStore((s) => s.panes.left.tabs.length > 1);

  if (layout === "single") {
    return (
      <div className="pane-container" style={{ position: "relative" }}>
        <Pane paneId="left" />
        {tabDragging && canSplit && (
          <>
            <SplitDropZone direction="row" />
            <SplitDropZone direction="column" />
          </>
        )}
      </div>
    );
  }

  if (layout === "quad") {
    // 上2・下2 の4分割。縦の仕切りは上下の段で共通の比率 (paneSplit)、横の仕切りは paneSplitV
    const colDivider = (
      <div
        className={clsx("pane-divider", { invisible: !dividerVisible })}
        onMouseDown={(e) => startResize(e, "x", "paneSplit")}
        onDoubleClick={() => useSettingsStore.getState().update({ paneSplit: 0.5 })}
      />
    );
    return (
      <div className="pane-container quad" ref={containerRef}>
        <div className="pane-row" style={{ height: `${paneSplitV * 100}%` }}>
          <div className="pane-wrap" style={{ width: `${paneSplit * 100}%` }}>
            <Pane paneId="left" />
          </div>
          {colDivider}
          <div className="pane-wrap" style={{ flex: 1 }}>
            <Pane paneId="right" />
          </div>
        </div>
        <div
          className={clsx("pane-divider horizontal", { invisible: !dividerVisible })}
          onMouseDown={(e) => startResize(e, "y", "paneSplitV")}
          onDoubleClick={() => useSettingsStore.getState().update({ paneSplitV: 0.5 })}
        />
        <div className="pane-row" style={{ flex: 1 }}>
          <div className="pane-wrap" style={{ width: `${paneSplit * 100}%` }}>
            <Pane paneId="bottomLeft" />
          </div>
          {colDivider}
          <div className="pane-wrap" style={{ flex: 1 }}>
            <Pane paneId="bottomRight" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={clsx("pane-container", { vertical })} ref={containerRef}>
      <div
        className="pane-wrap"
        style={vertical ? { height: `${paneSplit * 100}%` } : { width: `${paneSplit * 100}%` }}
      >
        <Pane paneId="left" />
      </div>
      <div
        className={clsx("pane-divider", {
          invisible: !dividerVisible,
          horizontal: vertical,
        })}
        onMouseDown={(e) => startResize(e, vertical ? "y" : "x", "paneSplit")}
        onDoubleClick={() => useSettingsStore.getState().update({ paneSplit: 0.5 })}
      />
      <div className="pane-wrap" style={{ flex: 1 }}>
        <Pane paneId="right" />
      </div>
    </div>
  );
}
