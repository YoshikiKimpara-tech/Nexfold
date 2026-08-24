import clsx from "clsx";
import { Plus, X } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";

interface Props {
  paneId: PaneId;
}

function tabTitle(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.split("\\").pop() || path;
}

export function TabBar({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const activateTab = useTabsStore((s) => s.activateTab);
  const closeTab = useTabsStore((s) => s.closeTab);
  const openTab = useTabsStore((s) => s.openTab);

  return (
    <div className="tab-bar">
      {pane.tabs.map((tab) => (
        <div
          key={tab.id}
          className={clsx("tab", { active: tab.id === pane.activeTabId })}
          onClick={() => activateTab(paneId, tab.id)}
          onAuxClick={(e) => {
            if (e.button === 1) closeTab(paneId, tab.id);
          }}
          title={tab.path}
        >
          <span className="tab-title">{tabTitle(tab.path)}</span>
          {pane.tabs.length > 1 && (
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
