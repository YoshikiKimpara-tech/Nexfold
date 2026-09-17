import { ArrowDown, ArrowUp } from "lucide-react";
import { ja } from "../../i18n/ja";
import { useDirectoryStore, visibleSorted } from "../../stores/directoryStore";
import {
  SIZE_COL_WIDTH,
  useSettingsStore,
  type SizableColumnKey,
} from "../../stores/settingsStore";
import type { PaneId } from "../../stores/tabsStore";
import type { SortKey } from "../../types/fs";
import { columnValue } from "./FileRow";

interface Props {
  paneId: PaneId;
  tabId: string;
  /** 名前列の表示幅 (保存値をペイン幅に合わせてクランプしたもの) */
  nameWidth: number;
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

/** 縦スクロールバー分の余白 (コピーボタンは最終列の内側に収まるためこれだけでよい) */
export const COLUMNS_RESERVE = 16;

/** 保存値ベースの実効幅 (サイズ列は常に固定) */
function effectiveWidth(key: SizableColumnKey, w: Record<SizableColumnKey, number>): number {
  return key === "size" ? SIZE_COL_WIDTH : w[key];
}

/** その列をこれ以上広げるとペインからはみ出す、という上限幅 */
function maxWidthFor(key: SizableColumnKey, paneId: PaneId, listEl: HTMLElement | null): number {
  const s = useSettingsStore.getState();
  const w = s.columnWidths[paneId];
  const others = (
    ["name", ...s.columns.filter((c) => c.visible).map((c) => c.key)] as SizableColumnKey[]
  )
    .filter((k) => k !== key)
    .reduce((sum, k) => sum + effectiveWidth(k, w), 0);
  return Math.max(MIN_WIDTH[key], (listEl?.clientWidth ?? Infinity) - others - COLUMNS_RESERVE);
}

export function ColumnHeader({ paneId, tabId, nameWidth }: Props) {
  const columns = useSettingsStore((s) => s.columns);
  // 列幅はペイン別 (デュアルペインで左右が連動しないように)
  const widths = useSettingsStore((s) => s.columnWidths[paneId]);
  const sortKey = useDirectoryStore((s) => s.views[tabId]?.sortKey ?? "name");
  const sortAsc = useDirectoryStore((s) => s.views[tabId]?.sortAsc ?? true);
  const setSort = useDirectoryStore((s) => s.setSort);

  const arrow = (key: SortKey) =>
    sortKey === key ? (sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null;

  const applyWidth = (key: SizableColumnKey, width: number) => {
    const s = useSettingsStore.getState();
    s.update({
      columnWidths: {
        ...s.columnWidths,
        [paneId]: { ...s.columnWidths[paneId], [key]: width },
      },
    });
  };

  const startResize = (key: SizableColumnKey) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    // 保存値ではなく実際の表示幅を基準にする (名前列は縮小表示のことがある)
    const startWidth =
      (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect().width ??
      useSettingsStore.getState().columnWidths[paneId][key];
    const list = (e.currentTarget as HTMLElement).closest(".file-list") as HTMLElement | null;
    const maxWidth = maxWidthFor(key, paneId, list);
    const onMove = (ev: MouseEvent) => {
      const width = Math.min(
        maxWidth,
        Math.max(MIN_WIDTH[key], startWidth + ev.clientX - startX),
      );
      applyWidth(key, width);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // 境界ダブルクリック: エクスプローラーと同じく「内容に合わせて幅を自動調整」
  const autoFit = (key: SizableColumnKey) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const view = useDirectoryStore.getState().views[tabId];
    if (!view) return;
    const s = useSettingsStore.getState();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const family = s.fontFamily || '"Yu Gothic UI", "Meiryo", sans-serif';
    ctx.font = `${s.fontSize}px ${family}`;

    const entries = visibleSorted(view);
    let content = 0;
    for (const entry of entries) {
      const text = key === "name" ? entry.name : columnValue(entry, key, view.folderSizes.get(entry.path));
      content = Math.max(content, ctx.measureText(text).width);
    }
    // ヘッダータイトル(小さめフォント+ソート矢印)も収まる幅にする
    ctx.font = `11px ${family}`;
    const label = ctx.measureText(ja.columns[key]).width + 18;
    // 左右パディング16 + 名前列はアイコン+ギャップ24 + 最終列はコピーボタン28
    const visibleKeys = s.columns.filter((c) => c.visible).map((c) => c.key);
    const isLast = key === (visibleKeys[visibleKeys.length - 1] ?? "name");
    const pad = 16 + (key === "name" ? 24 : 0) + (isLast ? 28 : 0);
    const list = (e.currentTarget as HTMLElement).closest(".file-list") as HTMLElement | null;
    const width = Math.min(
      maxWidthFor(key, paneId, list),
      Math.max(MIN_WIDTH[key], Math.ceil(Math.max(content, label) + pad)),
    );
    applyWidth(key, width);
  };

  const headerCell = (key: SizableColumnKey, label: string) => (
    <div
      key={key}
      className="col-wrap"
      style={{ width: key === "name" ? nameWidth : effectiveWidth(key, widths) }}
    >
      <button
        className="col"
        // サイズ/種類は値が右寄せなのでタイトルも右寄せにして視覚を揃える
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
      {/* サイズ列は固定幅のためリサイズハンドルなし */}
      {key !== "size" && (
        <div
          className="col-resize"
          title={ja.columns.autoFitHint}
          onMouseDown={startResize(key)}
          onDoubleClick={autoFit(key)}
        />
      )}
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
