import { ArrowDown, ArrowUp } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import {
  useSettingsStore,
  type SizableColumnKey,
} from "../../stores/settingsStore";
import type { PaneId } from "../../stores/tabsStore";
import type { SortKey } from "../../types/fs";

interface Props {
  paneId: PaneId;
  tabId: string;
}

const SORTABLE: Record<string, SortKey | undefined> = {
  name: "name",
  size: "size",
  ext: "ext",
  modified: "modified",
};

const MIN_WIDTH: Record<SizableColumnKey, number> = {
  name: 100,
  size: 50,
  ext: 50,
  modified: 50,
};

export function ColumnHeader({ paneId, tabId }: Props) {
  const columns = useSettingsStore((s) => s.columns);
  // 列幅はペイン別 (デュアルペインで左右が連動しないように)
  const widths = useSettingsStore((s) => s.columnWidths[paneId]);
  const sortKey = useDirectoryStore((s) => s.views[tabId]?.sortKey ?? "name");
  const sortAsc = useDirectoryStore((s) => s.views[tabId]?.sortAsc ?? true);
  const setSort = useDirectoryStore((s) => s.setSort);

  const arrow = (key: SortKey) =>
    sortKey === key ? (sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null;

  const startResize = (key: SizableColumnKey) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth =
      (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect().width ??
      useSettingsStore.getState().columnWidths[paneId][key];
    // ペインからはみ出す幅にはできない (他列の合計 + コピーボタン/スクロールバー分を差し引く)
    const list = (e.currentTarget as HTMLElement).closest(".file-list") as HTMLElement | null;
    const s0 = useSettingsStore.getState();
    const w0 = s0.columnWidths[paneId];
    const others = (
      ["name", ...s0.columns.filter((c) => c.visible).map((c) => c.key)] as SizableColumnKey[]
    )
      .filter((k) => k !== key)
      .reduce((sum, k) => sum + w0[k], 0);
    const maxWidth = Math.max(
      MIN_WIDTH[key],
      (list?.clientWidth ?? Infinity) - others - 42,
    );
    const onMove = (ev: MouseEvent) => {
      const width = Math.min(
        maxWidth,
        Math.max(MIN_WIDTH[key], startWidth + ev.clientX - startX),
      );
      const s = useSettingsStore.getState();
      s.update({
        columnWidths: {
          ...s.columnWidths,
          [paneId]: { ...s.columnWidths[paneId], [key]: width },
        },
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const headerCell = (key: SizableColumnKey, label: string) => (
    <div key={key} className="col-wrap" style={{ width: widths[key] }}>
      <button
        className="col"
        // サイズ/種類は値が右寄せなのでタイトルも右寄せ。名前と更新日時は左寄せ
        style={{
          width: "100%",
          justifyContent: key === "size" || key === "ext" ? "flex-end" : undefined,
        }}
        onClick={() => {
          const sk = SORTABLE[key];
          if (sk) setSort(tabId, sk);
        }}
      >
        {label} {SORTABLE[key] ? arrow(SORTABLE[key]!) : null}
      </button>
      <div className="col-resize" onMouseDown={startResize(key)} />
    </div>
  );

  return (
    <div className="file-list-header">
      {headerCell("name", ja.columns.name)}
      {columns.filter((c) => c.visible).map((c) => headerCell(c.key, ja.columns[c.key]))}
      <div style={{ flex: 1 }} />
    </div>
  );
}
