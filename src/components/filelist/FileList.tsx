import { useDroppable } from "@dnd-kit/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { useCallback, useMemo, useRef } from "react";
import {
  copySelection,
  deleteSelection,
  newFolderInActiveDir,
  openBatchRename,
  openEntry,
  openInNewTab,
  openInOtherPane,
  pasteIntoActiveDir,
  renameSelected,
  revealInExplorer,
  togglePin,
} from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import { sortEntries, useDirectoryStore } from "../../stores/directoryStore";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { useUiStore, type MenuItem } from "../../stores/uiStore";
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
  const setActivePane = useTabsStore((s) => s.setActivePane);
  const columns = useSettingsStore((s) => s.columns);
  const osDropTarget = useUiStore((s) => view != null && s.osDropDir === view.path);

  const scrollRef = useRef<HTMLDivElement>(null);

  const drop = useDroppable({
    id: `list:${tabId}`,
    data: { dir: view?.path ?? "" },
    disabled: !view,
  });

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
    (entry: FileEntry) => openEntry(paneId, entry),
    [paneId],
  );

  const handleRowContextMenu = useCallback(
    (e: React.MouseEvent, index: number) => {
      e.preventDefault();
      e.stopPropagation();
      setActivePane(paneId);
      const entry = sorted[index];
      const current = useDirectoryStore.getState().views[tabId];
      if (!current) return;
      let selection = current.selection;
      if (!selection.has(entry.path)) {
        selection = new Set([entry.path]);
        setSelection(tabId, selection, index);
      }
      const multi = selection.size > 1;
      const isDual = useSettingsStore.getState().layout === "dual";
      const hasClipboard = (useFileOpsStore.getState().clipboard?.paths.length ?? 0) > 0;
      const pinned = useFavoritesStore.getState().isPinned(entry.path);

      const items: MenuItem[] = [
        { label: ja.contextMenu.open, onClick: () => openEntry(paneId, entry) },
        ...(entry.isDir
          ? [
              {
                label: ja.contextMenu.openInNewTab,
                onClick: () => openInNewTab(paneId, entry.path),
              },
              ...(isDual
                ? [
                    {
                      label: ja.contextMenu.openInOtherPane,
                      onClick: () => openInOtherPane(paneId, entry.path),
                    },
                  ]
                : []),
            ]
          : []),
        { label: ja.contextMenu.revealInExplorer, onClick: () => revealInExplorer(entry.path) },
        { separator: true, label: "" },
        { label: `${ja.contextMenu.copy} (Ctrl+C)`, onClick: () => copySelection("copy") },
        { label: `${ja.contextMenu.cut} (Ctrl+X)`, onClick: () => copySelection("cut") },
        {
          label: `${ja.contextMenu.paste} (Ctrl+V)`,
          disabled: !hasClipboard || !entry.isDir,
          onClick: () => void pasteIntoActiveDir(),
        },
        { separator: true, label: "" },
        ...(multi
          ? [{ label: ja.contextMenu.batchRename, onClick: () => openBatchRename() }]
          : [{ label: `${ja.contextMenu.rename} (F2)`, onClick: () => renameSelected() }]),
        {
          label: `${ja.contextMenu.delete} (Del)`,
          danger: true,
          onClick: () => void deleteSelection(),
        },
        ...(entry.isDir
          ? [
              { separator: true, label: "" },
              {
                label: pinned
                  ? ja.contextMenu.unpinFromFavorites
                  : ja.contextMenu.pinToFavorites,
                onClick: () => togglePin(entry.path),
              },
            ]
          : []),
      ];
      useUiStore.getState().openMenu(e.clientX, e.clientY, items);
    },
    [paneId, tabId, sorted, setSelection, setActivePane],
  );

  const handleBackgroundContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setActivePane(paneId);
      const hasClipboard = (useFileOpsStore.getState().clipboard?.paths.length ?? 0) > 0;
      useUiStore.getState().openMenu(e.clientX, e.clientY, [
        {
          label: `${ja.contextMenu.paste} (Ctrl+V)`,
          disabled: !hasClipboard,
          onClick: () => void pasteIntoActiveDir(),
        },
        {
          label: `${ja.contextMenu.newFolder} (Ctrl+Shift+N)`,
          onClick: () => newFolderInActiveDir(),
        },
        { separator: true, label: "" },
        {
          label: `${ja.toolbar.refresh}`,
          onClick: () => useTabsStore.getState().refresh(paneId),
        },
      ]);
    },
    [paneId, setActivePane],
  );

  const handleBackgroundClick = useCallback(
    (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".file-row")) {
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
      <div
        className={clsx("file-list-body", {
          "drop-target-bg": drop.isOver || osDropTarget,
        })}
        ref={(el) => {
          scrollRef.current = el;
          drop.setNodeRef(el);
        }}
        data-dir={view.path}
        onClick={handleBackgroundClick}
        onContextMenu={handleBackgroundContextMenu}
      >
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
                  tabId={tabId}
                  index={item.index}
                  selected={view.selection.has(entry.path)}
                  columns={columns}
                  folderSize={entry.isDir ? view.folderSizes.get(entry.path) : undefined}
                  top={item.start}
                  onClick={handleRowClick}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={handleRowContextMenu}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
