import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useTabsStore } from "../../stores/tabsStore";

export function StatusBar() {
  const activePaneId = useTabsStore((s) => s.activePaneId);
  const activeTabId = useTabsStore((s) => s.panes[activePaneId].activeTabId);
  const view = useDirectoryStore((s) => s.views[activeTabId]);
  const opCount = useFileOpsStore((s) => Object.keys(s.ops).length);
  const lastMessage = useFileOpsStore((s) => s.lastMessage);

  // 進捗の詳細は右下の OpsPanel が出す。ここは完了メッセージだけ
  return (
    <div className="status-bar">
      <span>{view ? ja.list.itemsCount(view.entries.length) : ""}</span>
      {view && view.selection.size > 0 && <span>{ja.list.selectedCount(view.selection.size)}</span>}
      {opCount === 0 && lastMessage && <span>{lastMessage}</span>}
      <span style={{ flex: 1 }} />
    </div>
  );
}
