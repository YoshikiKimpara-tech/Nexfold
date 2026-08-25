import { useDraggable, useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { Plus, X } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useSettingsStore } from "../../stores/settingsStore";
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
  const drop = useDroppable({
    id: `tab:${tab.id}`,
    data: { type: "tab", dir: tab.path, paneId, tabId: tab.id },
  });
  // タブ自体のドラッグ(並び替え・ペイン間移動)
  const drag = useDraggable({
    id: `tabdrag:${tab.id}`,
    data: { kind: "tab", tabId: tab.id, paneId, label: tabTitle(tab.path) },
  });

  return (
    <div
      ref={(el) => {
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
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
  // デュアル表示中は最後の1枚も閉じられる(閉じるとシングルへ)
  const isDual = useSettingsStore((s) => s.layout === "dual");
  // タブバーの空き部分へのドロップ = 新しいタブで開く
  const barDrop = useDroppable({ id: `tabbar:${paneId}`, data: { type: "tabbar", paneId } });

  return (
    <div
      ref={barDrop.setNodeRef}
      className={clsx("tab-bar", { "drop-target-bar": barDrop.isOver })}
    >
      {pane.tabs.map((tab) => (
        <TabItem
          key={tab.id}
          paneId={paneId}
          tab={tab}
          active={tab.id === pane.activeTabId}
          closable={pane.tabs.length > 1 || isDual}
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
