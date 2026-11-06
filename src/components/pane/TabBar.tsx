import { useDraggable, useDroppable } from "@dnd-kit/core";
import clsx from "clsx";
import { ChevronDown, Plus, X } from "lucide-react";
import { CopilotIcon } from "../icons/CopilotIcon";
import { useEffect, useRef } from "react";
import { ja } from "../../i18n/ja";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore, type PaneId, type Tab } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";

interface Props {
  paneId: PaneId;
}

function tabTitle(tab: Pick<Tab, "path" | "kind">): string {
  if (tab.kind === "chat") {
    const dir = tab.path.replace(/[\\/]+$/, "").split("\\").pop();
    return dir ? `${ja.chat.tabTitle}: ${dir}` : ja.chat.tabTitle;
  }
  if (!tab.path) return ja.tabs.newTab; // まっさらなタブ
  const trimmed = tab.path.replace(/[\\/]+$/, "");
  return trimmed.split("\\").pop() || tab.path;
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
  const elRef = useRef<HTMLDivElement | null>(null);
  const drop = useDroppable({
    id: `tab:${tab.id}`,
    data: { type: "tab", dir: tab.path, paneId, tabId: tab.id },
  });
  // タブ自体のドラッグ(並び替え・ペイン間移動)
  const drag = useDraggable({
    id: `tabdrag:${tab.id}`,
    data: { kind: "tab", tabId: tab.id, paneId, label: tabTitle(tab) },
  });

  // タブが多くて見切れているとき、アクティブになったタブを視界内へスクロール
  useEffect(() => {
    if (active) elRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div
      ref={(el) => {
        elRef.current = el;
        drop.setNodeRef(el);
        drag.setNodeRef(el);
      }}
      {...drag.listeners}
      className={clsx("tab", { active, preview: tab.preview, "drop-target": drop.isOver })}
      onClick={() => activateTab(paneId, tab.id)}
      // 仮開きタブはダブルクリックで確定
      onDoubleClick={() => useTabsStore.getState().pinTab(paneId, tab.id)}
      onAuxClick={(e) => {
        if (e.button === 1) closeTab(paneId, tab.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const tabs = useTabsStore.getState();
        const count = tabs.panes[paneId].tabs.length;
        useUiStore.getState().openMenu(e.clientX, e.clientY, [
          {
            label: ja.tabs.close,
            disabled: !closable,
            onClick: () => tabs.closeTab(paneId, tab.id),
          },
          {
            label: ja.tabs.closeOthers,
            disabled: count <= 1,
            onClick: () => tabs.closeOtherTabs(paneId, tab.id),
          },
          {
            label: ja.tabs.closeAll,
            onClick: () => tabs.closeAllTabs(paneId),
          },
        ]);
      }}
      title={tab.path}
    >
      {tab.kind === "chat" && <CopilotIcon size={13} className="tab-chat-icon" />}
      <span className="tab-title">{tabTitle(tab)}</span>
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // タブバーの空き部分へのドロップ = 新しいタブで開く
  const barDrop = useDroppable({ id: `tabbar:${paneId}`, data: { type: "tabbar", paneId } });

  const openTabList = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    useUiStore.getState().openMenu(
      rect.left,
      rect.bottom + 2,
      pane.tabs.map((t) => ({
        label: `${t.id === pane.activeTabId ? "✓ " : "　 "}${tabTitle(t)}`,
        onClick: () => useTabsStore.getState().activateTab(paneId, t.id),
      })),
    );
  };

  return (
    <div className="tab-bar-row">
      <div
        ref={(el) => {
          scrollRef.current = el;
          barDrop.setNodeRef(el);
        }}
        className={clsx("tab-bar", { "drop-target-bar": barDrop.isOver })}
        onWheel={(e) => {
          // 縦ホイールで横スクロールできるようにする
          scrollRef.current?.scrollBy({ left: e.deltaY + e.deltaX });
        }}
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
          onClick={() => openTab(paneId, "")}
        >
          <Plus size={14} />
        </button>
      </div>
      {pane.tabs.length > 1 && (
        <button className="tab-list-button" title={ja.tabs.listAll} onClick={openTabList}>
          <ChevronDown size={14} />
        </button>
      )}
    </div>
  );
}
