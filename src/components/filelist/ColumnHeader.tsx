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
            <div key={c.key} className="col-wrap" style={{ width: c.width }}>
              <button
                className="col"
                style={{ width: "100%" }}
                onClick={key ? () => setSort(tabId, key) : undefined}
              >
                {ja.columns[c.key]} {key ? arrow(key) : null}
              </button>
              <div
                className="col-resize"
                onMouseDown={(e) => {
                  e.preventDefault();
                  const startX = e.clientX;
                  const startWidth = c.width;
                  const onMove = (ev: MouseEvent) => {
                    const width = Math.max(50, startWidth + ev.clientX - startX);
                    const s = useSettingsStore.getState();
                    s.update({
                      columns: s.columns.map((x) => (x.key === c.key ? { ...x, width } : x)),
                    });
                  };
                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                  };
                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                }}
              />
            </div>
          );
        })}
      {/* 行末のパスコピーボタンぶんのスペーサー(列位置を揃える) */}
      <div className="row-copy-spacer" />
    </div>
  );
}
