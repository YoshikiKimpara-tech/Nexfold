import { useDroppable } from "@dnd-kit/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  compressToZip,
  extractZipHere,
  isZipVirtualPath,
  openBatchRename,
  openEntry,
  openInNewTab,
  openInOtherPane,
  togglePin,
} from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import {
  showShellBackgroundMenu,
  showShellContextMenu,
  type ExtraMenuItem,
} from "../../ipc/commands";
import { useDirectoryStore, visibleSorted } from "../../stores/directoryStore";
import { rowHeightFor } from "../../themes/applyTheme";
import { useFavoritesStore } from "../../stores/favoritesStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import type { FileEntry } from "../../types/fs";
import { ColumnHeader } from "./ColumnHeader";
import { FileRow } from "./FileRow";

interface Props {
  paneId: PaneId;
  tabId: string;
}

export function FileList({ paneId, tabId }: Props) {
  const view = useDirectoryStore((s) => s.views[tabId]);
  const setSelection = useDirectoryStore((s) => s.setSelection);
  const setActivePane = useTabsStore((s) => s.setActivePane);
  const columns = useSettingsStore((s) => s.columns);
  // 列幅はペイン別 (デュアルペインで左右が連動しない)
  const widths = useSettingsStore((s) => s.columnWidths[paneId]);
  const rowColumns = useMemo(
    () => columns.filter((c) => c.visible).map((c) => ({ key: c.key, width: widths[c.key] })),
    [columns, widths],
  );
  const osDropTarget = useUiStore((s) => view != null && s.osDropDir === view.path);

  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // インクリメンタルフィルタの入力欄にフォーカスがあるか (空でも表示を維持する)
  const [filterFocused, setFilterFocused] = useState(false);
  // 列がペイン幅に収まらないときは横スクロールで見る (ヘッダーも追従させる)
  const headerClipRef = useRef<HTMLDivElement>(null);
  const totalColumnsWidth =
    widths.name + rowColumns.reduce((sum, c) => sum + c.width, 0) + 30; // 30: コピーボタン分

  const drop = useDroppable({
    id: `list:${tabId}`,
    data: { type: "list", dir: view?.path ?? "", paneId, tabId },
    disabled: !view,
  });

  const sorted = useMemo(
    () => (view ? visibleSorted(view) : []),
    // フォルダサイズ順は計算の進行に合わせて並び替える(size以外では再ソート不要)
    [view?.entries, view?.sortKey, view?.sortAsc, view?.filter, view?.sortKey === "size" ? view?.folderSizes : null],
  );

  const fontSize = useSettingsStore((s) => s.fontSize);
  const rowHeight = rowHeightFor(fontSize);

  const virtualizer = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer]);

  // ペインが狭くなって列が収まらなくなったら名前列を自動で縮める
  // (ペイン分割やウィンドウ縮小で列が見切れるのを防ぐ。手動で広げた分は戻さない)
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const fit = () => {
      const width = el.clientWidth;
      if (!width) return;
      const s = useSettingsStore.getState();
      const w = s.columnWidths[paneId];
      const others = s.columns
        .filter((c) => c.visible)
        .reduce((sum, c) => sum + w[c.key], 0);
      const maxName = Math.max(100, width - others - 42);
      if (w.name > maxName + 1) {
        s.update({
          columnWidths: { ...s.columnWidths, [paneId]: { ...w, name: maxName } },
        });
      }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paneId]);

  // キーボードナビゲーションからのスクロール要求
  useEffect(() => {
    if (view?.scrollTo == null) return;
    virtualizer.scrollToIndex(view.scrollTo, { align: "auto" });
    useDirectoryStore.getState().clearScroll(tabId);
  }, [view?.scrollTo, tabId, virtualizer]);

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
        setSelection(tabId, new Set(sorted.slice(from, to + 1).map((x) => x.path)), undefined, index);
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
      const paths = [...selection];
      const multi = paths.length > 1;
      const isDual = useSettingsStore.getState().layout === "dual";
      const pinned = useFavoritesStore.getState().isPinned(entry.path);

      // zip内の仮想パスはシェルメニューが使えないため最小限のアプリ内メニューを出す
      if (isZipVirtualPath(entry.path)) {
        useUiStore.getState().openMenu(e.clientX, e.clientY, [
          { label: ja.contextMenu.open, onClick: () => openEntry(paneId, entry) },
          ...(entry.isDir
            ? [
                {
                  label: ja.contextMenu.openInNewTab,
                  onClick: () => openInNewTab(paneId, entry.path),
                },
              ]
            : []),
        ]);
        return;
      }

      // ネイティブシェルメニューの先頭に合流させる独自項目
      const extras: ExtraMenuItem[] = [];
      if (!multi && entry.isDir) {
        extras.push({ id: "openNewTab", label: ja.contextMenu.openInNewTab });
        if (isDual) {
          extras.push({ id: "openOtherPane", label: ja.contextMenu.openInOtherPane });
        }
      }
      if (!multi) {
        // ファイルもピン留め可能(サイドバーからクリックで直接開ける)
        extras.push({
          id: pinned ? "unpin" : "pin",
          label: pinned ? ja.contextMenu.unpinFromFavorites : ja.contextMenu.pinToFavorites,
        });
      }
      if (multi) extras.push({ id: "batchRename", label: ja.contextMenu.batchRename });
      extras.push({ id: "zipCompress", label: ja.contextMenu.compressZip });
      if (!multi && !entry.isDir && entry.ext === "zip") {
        extras.push({ id: "zipExtractHere", label: ja.contextMenu.extractZipHere });
      }

      void showShellContextMenu(paths, extras, useSettingsStore.getState().hiddenMenuItems)
        .then((action) => {
          // シェル側の操作(削除・貼り付け等)を反映するため遅延リロード
          setTimeout(() => useDirectoryStore.getState().reloadByPath(current.path), 800);
          switch (action) {
            case "openNewTab":
              openInNewTab(paneId, entry.path);
              break;
            case "openOtherPane":
              openInOtherPane(paneId, entry.path);
              break;
            case "pin":
            case "unpin":
              togglePin(entry.path, entry.isDir);
              break;
            case "batchRename":
              openBatchRename();
              break;
            case "zipCompress":
              void compressToZip(paths, current.path);
              break;
            case "zipExtractHere":
              void extractZipHere(entry.path, current.path);
              break;
          }
        })
        .catch(() => {});
    },
    [paneId, tabId, sorted, setSelection, setActivePane],
  );

  const handleBackgroundContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setActivePane(paneId);
      const current = useDirectoryStore.getState().views[tabId];
      if (!current?.path) return; // まっさらなタブでは背景メニューなし
      if (isZipVirtualPath(current.path + "\\")) return; // zip内ではシェル背景メニュー不可
      // 表示中のフォルダを親に戻らずお気に入り登録できる独自項目を合流させる
      const pinned = useFavoritesStore.getState().isPinned(current.path);
      const extras: ExtraMenuItem[] = [
        {
          id: pinned ? "unpinCurrent" : "pinCurrent",
          label: pinned
            ? ja.contextMenu.unpinCurrentFromFavorites
            : ja.contextMenu.pinCurrentToFavorites,
        },
      ];
      // 貼り付けはネイティブ項目がWindowsクリップボード(アプリのコピーも書き込む)で動く
      void showShellBackgroundMenu(current.path, extras, useSettingsStore.getState().hiddenMenuItems)
        .then((action) => {
          // 新規作成・貼り付け等の結果を反映
          setTimeout(() => useDirectoryStore.getState().reloadByPath(current.path), 800);
          if (action === "pinCurrent" || action === "unpinCurrent") {
            togglePin(current.path, true);
          }
        })
        .catch(() => {});
    },
    [paneId, tabId, setActivePane],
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
    <div className="file-list" ref={rootRef}>
      <div className="header-clip" ref={headerClipRef}>
        <ColumnHeader paneId={paneId} tabId={tabId} />
      </div>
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
        onScroll={(e) => {
          // ヘッダーを一覧の横スクロールに追従させる
          if (headerClipRef.current) {
            headerClipRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }
        }}
      >
        {!view.path ? (
          <div className="file-list-empty">{ja.list.blankTab}</div>
        ) : view.loading ? (
          <div className="file-list-empty">{ja.list.loading}</div>
        ) : view.error ? (
          <div className="file-list-empty" style={{ color: "var(--color-danger)" }}>
            {ja.errors.loadDir(view.error)}
          </div>
        ) : sorted.length === 0 ? (
          <div className="file-list-empty">
            {view.filter ? ja.list.filterNoMatch : ja.list.empty}
          </div>
        ) : (
          <div
            style={{
              height: virtualizer.getTotalSize(),
              position: "relative",
              minWidth: totalColumnsWidth,
            }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const entry = sorted[item.index];
              return (
                <FileRow
                  key={entry.path}
                  entry={entry}
                  tabId={tabId}
                  index={item.index}
                  selected={view.selection.has(entry.path)}
                  columns={rowColumns}
                  nameWidth={widths.name}
                  folderSize={entry.isDir ? view.folderSizes.get(entry.path) : undefined}
                  top={item.start}
                  showParent={false}
                  onClick={handleRowClick}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={handleRowContextMenu}
                />
              );
            })}
          </div>
        )}
      </div>
      {view.path && (
        // 入力欄は常にマウントしておく: 一覧上で文字キーを押した瞬間にここへフォーカスを
        // 移すことで、IME(日本語)でも初回の1文字目から正しく入力できる
        <div className={clsx("filter-bar", { collapsed: !view.filter && !filterFocused })}>
          <input
            data-filter-tab={tabId}
            value={view.filter}
            spellCheck={false}
            onFocus={() => setFilterFocused(true)}
            onBlur={() => setFilterFocused(false)}
            onChange={(e) => useDirectoryStore.getState().setFilter(tabId, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                useDirectoryStore.getState().setFilter(tabId, "");
                (e.target as HTMLInputElement).blur();
              } else if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
                // フォーカスを一覧へ戻して矢印キーで選択できるようにする
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          <span className="filter-count">{ja.list.filterCount(sorted.length)}</span>
          <button
            className="filter-clear"
            title="Esc"
            onClick={() => useDirectoryStore.getState().setFilter(tabId, "")}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
