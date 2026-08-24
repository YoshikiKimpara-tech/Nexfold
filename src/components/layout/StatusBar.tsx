import { ja } from "../../i18n/ja";
import { cancelFileOp } from "../../ipc/commands";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useTabsStore } from "../../stores/tabsStore";

export function StatusBar() {
  const activePaneId = useTabsStore((s) => s.activePaneId);
  const activeTabId = useTabsStore((s) => s.panes[activePaneId].activeTabId);
  const view = useDirectoryStore((s) => s.views[activeTabId]);
  const ops = useFileOpsStore((s) => s.ops);
  const lastMessage = useFileOpsStore((s) => s.lastMessage);

  const opList = Object.values(ops);

  const searchStatus =
    view?.searchQuery != null
      ? view.loading
        ? ja.search.searching(view.searchQuery)
        : `${ja.search.results(view.searchQuery, view.entries.length)}${view.searchTruncated ? ` ${ja.search.truncated}` : ""}`
      : null;

  return (
    <div className="status-bar">
      <span>{searchStatus ?? (view ? ja.list.itemsCount(view.entries.length) : "")}</span>
      {view && view.selection.size > 0 && <span>{ja.list.selectedCount(view.selection.size)}</span>}
      {opList.map((op) => {
        const ratio = op.totalBytes > 0 ? op.doneBytes / op.totalBytes : 0;
        return (
          <span key={op.opId} className="progress">
            <span>{op.currentName}</span>
            <span className="progress-track">
              <div style={{ width: `${Math.round(ratio * 100)}%` }} />
            </span>
            <span>
              {op.doneCount}/{op.totalCount}
            </span>
            <button
              className="icon-button"
              style={{ width: 18, height: 18 }}
              title={ja.fileOp.cancel}
              onClick={() => void cancelFileOp(op.opId)}
            >
              ✕
            </button>
          </span>
        );
      })}
      {opList.length === 0 && lastMessage && <span>{lastMessage}</span>}
      <span style={{ flex: 1 }} />
    </div>
  );
}
