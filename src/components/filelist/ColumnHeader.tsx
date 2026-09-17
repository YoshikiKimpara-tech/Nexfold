import { ArrowDown, ArrowUp } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useSettingsStore, type ColumnKey } from "../../stores/settingsStore";
import type { SortKey } from "../../types/fs";

interface Props {
  tabId: string;
}

/** 名前以外の列は右端に最小の固定幅で張り付く (名前列が残り全部を使う) */
export const FIXED_COL_WIDTHS: Record<ColumnKey, number> = {
  size: 80,
  ext: 70,
  modified: 160, // "2026/09/14 02:03" + パスコピーボタンが収まる幅
};

/** 名前列の最小幅。ペインがこれ以上狭いときは横スクロールで見る */
export const NAME_MIN_WIDTH = 100;

const SORTABLE: Record<string, SortKey> = {
  name: "name",
  size: "size",
  ext: "ext",
  modified: "modified",
};

export function ColumnHeader({ tabId }: Props) {
  const columns = useSettingsStore((s) => s.columns);
  const sortKey = useDirectoryStore((s) => s.views[tabId]?.sortKey ?? "name");
  const sortAsc = useDirectoryStore((s) => s.views[tabId]?.sortAsc ?? true);
  const setSort = useDirectoryStore((s) => s.setSort);

  const arrow = (key: SortKey) =>
    sortKey === key ? (sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null;

  const headerCell = (key: "name" | ColumnKey) => (
    <div
      key={key}
      className="col-wrap"
      style={
        key === "name"
          ? { flex: `1 1 ${NAME_MIN_WIDTH}px`, minWidth: NAME_MIN_WIDTH }
          : { width: FIXED_COL_WIDTHS[key], flexShrink: 0 }
      }
    >
      <button
        className="col"
        // サイズ/種類は値が右寄せなのでタイトルも右寄せにして視覚を揃える
        style={{
          width: "100%",
          justifyContent: key === "size" || key === "ext" ? "flex-end" : undefined,
        }}
        onClick={() => setSort(tabId, SORTABLE[key])}
      >
        {ja.columns[key]} {arrow(SORTABLE[key])}
      </button>
    </div>
  );

  return (
    <div className="file-list-header">
      {headerCell("name")}
      {columns.filter((c) => c.visible).map((c) => headerCell(c.key))}
    </div>
  );
}
