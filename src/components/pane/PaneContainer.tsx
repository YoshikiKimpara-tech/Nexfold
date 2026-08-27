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

export function PaneContainer() {
  const layout = useSettingsStore((s) => s.layout);
  const paneSplit = useSettingsStore((s) => s.paneSplit);
  const dividerVisible = useSettingsStore((s) => s.paneDividerVisible);
  const vertical = useSettingsStore((s) => s.paneDirection === "column");
  const containerRef = useRef<HTMLDivElement>(null);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const raw = vertical
        ? (ev.clientY - rect.top) / rect.height
        : (ev.clientX - rect.left) / rect.width;
      const ratio = Math.min(0.85, Math.max(0.15, raw));
      useSettingsStore.getState().update({ paneSplit: ratio });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = vertical ? "row-resize" : "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const tabDragging = useUiStore((s) => s.drag?.kind === "tab");
  const canSplit = useTabsStore((s) => s.panes.left.tabs.length > 1);

  if (layout !== "dual") {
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
        onMouseDown={startResize}
        onDoubleClick={() => useSettingsStore.getState().update({ paneSplit: 0.5 })}
      />
      <div className="pane-wrap" style={{ flex: 1 }}>
        <Pane paneId="right" />
      </div>
    </div>
  );
}
