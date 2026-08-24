import { useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { Plus, X } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useTabsStore, type PaneId, type Tab } from "../../stores/tabsStore";

interface Props {
  paneId: PaneId;
}

function tabTitle(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.split("\\").pop() || path;
}

function TabItem({
  paneId,
  tab,
  active,
  closable,
}: {
  paneId: PaneId;
  tab: Tab;
  active: boolean;
  closable: boolean;
}) {
  const activateTab = useTabsStore((s) => s.activateTab);
  const closeTab = useTabsStore((s) => s.closeTab);
  const drop = useDroppable({ id: `tab:${tab.id}`, data: { dir: tab.path } });

  return (
    <div
      ref={drop.setNodeRef}
      className={clsx("tab", { active, "drop-target": drop.isOver })}
      onClick={() => activateTab(paneId, tab.id)}
      onAuxClick={(e) => {
        if (e.button === 1) closeTab(paneId, tab.id);
      }}
      title={tab.path}
    >
      <span className="tab-title">{tabTitle(tab.path)}</span>
      {closable && (
        <button
          className="close"
          title={ja.tabs.close}
          onClick={(e) => {
            e.stopPropagation();
            closeTab(paneId, tab.id);
          }}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

export function TabBar({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const openTab = useTabsStore((s) => s.openTab);

  return (
    <div className="tab-bar">
      {pane.tabs.map((tab) => (
        <TabItem
          key={tab.id}
          paneId={paneId}
          tab={tab}
          active={tab.id === pane.activeTabId}
          closable={pane.tabs.length > 1}
        />
      ))}
      <button
        className="tab-add"
        title={ja.tabs.newTab}
        onClick={() => openTab(paneId, useTabsStore.getState().activeTab(paneId).path)}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
