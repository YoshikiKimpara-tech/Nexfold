import { ArrowDown, ArrowUp } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useSettingsStore } from "../../stores/settingsStore";
import type { SortKey } from "../../types/fs";

interface Props {
  tabId: string;
}

const SORTABLE: Record<string, SortKey | undefined> = {
  size: "size",
  ext: "ext",
  modified: "modified",
  folderSize: undefined, // フォルダサイズは漸進計算のためソート対象外
};

export function ColumnHeader({ tabId }: Props) {
  const columns = useSettingsStore((s) => s.columns);
  const sortKey = useDirectoryStore((s) => s.views[tabId]?.sortKey ?? "name");
  const sortAsc = useDirectoryStore((s) => s.views[tabId]?.sortAsc ?? true);
  const setSort = useDirectoryStore((s) => s.setSort);

  const arrow = (key: SortKey) =>
    sortKey === key ? (sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null;

  return (
    <div className="file-list-header">
      <button className="col col-name-header" onClick={() => setSort(tabId, "name")}>
        {ja.columns.name} {arrow("name")}
      </button>
      {columns
        .filter((c) => c.visible)
        .map((c) => {
          const key = SORTABLE[c.key];
          return (
            <button
              key={c.key}
              className="col"
              style={{ width: c.width }}
              onClick={key ? () => setSort(tabId, key) : undefined}
            >
              {ja.columns[c.key]} {key ? arrow(key) : null}
            </button>
          );
        })}
    </div>
  );
}
