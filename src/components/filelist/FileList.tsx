import { useVirtualizer } from "@tanstack/react-virtual";
import { openPath } from "@tauri-apps/plugin-opener";
import { useCallback, useMemo, useRef } from "react";
import { ja } from "../../i18n/ja";
import { sortEntries, useDirectoryStore } from "../../stores/directoryStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import type { FileEntry } from "../../types/fs";
import { ColumnHeader } from "./ColumnHeader";
import { FileRow } from "./FileRow";

interface Props {
  paneId: PaneId;
  tabId: string;
}

const ROW_HEIGHT = 28;

export function FileList({ paneId, tabId }: Props) {
  const view = useDirectoryStore((s) => s.views[tabId]);
  const setSelection = useDirectoryStore((s) => s.setSelection);
  const navigate = useTabsStore((s) => s.navigate);
  const setActivePane = useTabsStore((s) => s.setActivePane);
  const columns = useSettingsStore((s) => s.columns);

  const scrollRef = useRef<HTMLDivElement>(null);

  const sorted = useMemo(
    () => (view ? sortEntries(view.entries, view.sortKey, view.sortAsc) : []),
    [view?.entries, view?.sortKey, view?.sortAsc],
  );

  const virtualizer = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  const handleRowClick = useCallback(
    (e: React.MouseEvent, index: number) => {
      setActivePane(paneId);
      const entry = sorted[index];
      const current = useDirectoryStore.getState().views[tabId];
      if (!current) return;
      if (e.shiftKey && current.anchorIndex != null) {
        const [from, to] = [
          Math.min(current.anchorIndex, index),
          Math.max(current.anchorIndex, index),
        ];
        setSelection(tabId, new Set(sorted.slice(from, to + 1).map((x) => x.path)));
      } else if (e.ctrlKey) {
        const next = new Set(current.selection);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        setSelection(tabId, next, index);
      } else {
        setSelection(tabId, new Set([entry.path]), index);
      }
    },
    [paneId, tabId, sorted, setSelection, setActivePane],
  );

  const handleDoubleClick = useCallback(
    (entry: FileEntry) => {
      if (entry.isDir) {
        navigate(paneId, entry.path);
      } else {
        void openPath(entry.path);
      }
    },
    [paneId, navigate],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, index: number) => {
      e.preventDefault();
      setActivePane(paneId);
      const entry = sorted[index];
      const current = useDirectoryStore.getState().views[tabId];
      if (current && !current.selection.has(entry.path)) {
        setSelection(tabId, new Set([entry.path]), index);
      }
      // コンテキストメニュー本体は Phase 3 で実装
    },
    [paneId, tabId, sorted, setSelection, setActivePane],
  );

  const handleBackgroundClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        setActivePane(paneId);
        setSelection(tabId, new Set(), null);
      }
    },
    [paneId, tabId, setSelection, setActivePane],
  );

  if (!view) return null;

  return (
    <div className="file-list">
      <ColumnHeader tabId={tabId} />
      <div className="file-list-body" ref={scrollRef} onClick={handleBackgroundClick}>
        {view.loading ? (
          <div className="file-list-empty">{ja.list.loading}</div>
        ) : view.error ? (
          <div className="file-list-empty" style={{ color: "var(--color-danger)" }}>
            {ja.errors.loadDir(view.error)}
          </div>
        ) : sorted.length === 0 ? (
          <div className="file-list-empty">{ja.list.empty}</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const entry = sorted[item.index];
              return (
                <FileRow
                  key={entry.path}
                  entry={entry}
                  index={item.index}
                  selected={view.selection.has(entry.path)}
                  columns={columns}
                  folderSize={entry.isDir ? view.folderSizes.get(entry.path) : undefined}
                  top={item.start}
                  onClick={handleRowClick}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={handleContextMenu}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
