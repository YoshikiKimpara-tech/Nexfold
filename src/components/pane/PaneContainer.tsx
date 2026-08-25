import { useDroppable } from "@dnd-kit/core";
import { Columns2 } from "lucide-react";
import { useRef } from "react";
import { ja } from "../../i18n/ja";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import { Pane } from "./Pane";

/** シングルペイン時、タブドラッグ中だけ右端に出る「右に分割」ゾーン */
function SplitDropZone() {
  const drop = useDroppable({ id: "split-right", data: { type: "split" } });
  return (
    <div ref={drop.setNodeRef} className={drop.isOver ? "split-zone over" : "split-zone"}>
      <Columns2 size={22} />
      {ja.dnd.splitRight}
    </div>
  );
}

export function PaneContainer() {
  const layout = useSettingsStore((s) => s.layout);
  const paneSplit = useSettingsStore((s) => s.paneSplit);
  const dividerVisible = useSettingsStore((s) => s.paneDividerVisible);
  const containerRef = useRef<HTMLDivElement>(null);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const ratio = Math.min(0.85, Math.max(0.15, (ev.clientX - rect.left) / rect.width));
      useSettingsStore.getState().update({ paneSplit: ratio });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const tabDragging = useUiStore((s) => s.drag?.kind === "tab");
  const canSplit = useTabsStore((s) => s.panes.left.tabs.length > 1);

  if (layout !== "dual") {
    return (
      <div className="pane-container" style={{ position: "relative" }}>
        <Pane paneId="left" />
        {tabDragging && canSplit && <SplitDropZone />}
      </div>
    );
  }

  return (
    <div className="pane-container" ref={containerRef}>
      <div className="pane-wrap" style={{ width: `${paneSplit * 100}%` }}>
        <Pane paneId="left" />
      </div>
      <div
        className={dividerVisible ? "pane-divider" : "pane-divider invisible"}
        onMouseDown={startResize}
        onDoubleClick={() => useSettingsStore.getState().update({ paneSplit: 0.5 })}
      />
      <div className="pane-wrap" style={{ flex: 1 }}>
        <Pane paneId="right" />
      </div>
    </div>
  );
}
