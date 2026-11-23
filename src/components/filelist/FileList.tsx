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
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useScrapStore } from "../../stores/scrapStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import type { FileEntry } from "../../types/fs";
import { COPY_COL_WIDTH, ColumnHeader, FIXED_COL_WIDTHS, NAME_MIN_WIDTH } from "./ColumnHeader";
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
  // 名前以外の列は右端に最小の固定幅で張り付く
  const rowColumns = useMemo(
    () =>
      columns
        .filter((c) => c.visible)
        .map((c) => ({ key: c.key, width: FIXED_COL_WIDTHS[c.key] })),
    [columns],
  );
  const osDropTarget = useUiStore((s) => view != null && s.osDropDir === view.path);

  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // インクリメンタルフィルタの入力欄にフォーカスがあるか (空でも表示を維持する)
  const [filterFocused, setFilterFocused] = useState(false);
  // 列がペイン幅に収まらないときは横スクロールで見る (ヘッダーも追従させる)
  const headerClipRef = useRef<HTMLDivElement>(null);
  const totalColumnsWidth =
    NAME_MIN_WIDTH + COPY_COL_WIDTH + rowColumns.reduce((sum, c) => sum + c.width, 0);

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

  // フォルダ背景のシェルメニュー (新規作成・貼り付け等)。行メニューからも開けるよう関数化
  const openBackgroundMenu = useCallback((dirPath: string) => {
    if (isZipVirtualPath(dirPath + "\\")) return; // zip内ではシェル背景メニュー不可
    // 表示中のフォルダを親に戻らずお気に入り登録できる独自項目を合流させる
    const pinned = useFavoritesStore.getState().isPinned(dirPath);
    const extras: ExtraMenuItem[] = [
      {
        id: pinned ? "unpinCurrent" : "pinCurrent",
        label: pinned
          ? ja.contextMenu.unpinCurrentFromFavorites
          : ja.contextMenu.pinCurrentToFavorites,
      },
    ];
    // 貼り付けはネイティブ項目がWindowsクリップボード(アプリのコピーも書き込む)で動く
    void showShellBackgroundMenu(dirPath, extras, useSettingsStore.getState().hiddenMenuItems)
      .then((action) => {
        // 新規作成・貼り付け等の結果を反映
        setTimeout(() => useDirectoryStore.getState().reloadByPath(dirPath), 800);
        if (action === "pinCurrent" || action === "unpinCurrent") {
          togglePin(dirPath, true);
        }
      })
      .catch(() => {});
  }, []);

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
      extras.push({ id: "scrap", label: ja.contextMenu.addToScraps });
      // 行が横いっぱいに並ぶと背景メニューを出す隙間がないため、行メニューからも開けるようにする
      extras.push({ id: "bgMenu", label: ja.contextMenu.openFolderMenu });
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
            case "scrap":
              void useScrapStore
                .getState()
                .addPaths("", paths)
                .then(() => useFileOpsStore.getState().finishOp("", ja.scraps.addedFromMenu(paths.length)));
              break;
            case "bgMenu":
              openBackgroundMenu(current.path);
              break;
          }
        })
        .catch(() => {});
    },
    [paneId, tabId, sorted, setSelection, setActivePane, openBackgroundMenu],
  );

  const handleBackgroundContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setActivePane(paneId);
      const current = useDirectoryStore.getState().views[tabId];
      if (!current?.path) return; // まっさらなタブでは背景メニューなし
      openBackgroundMenu(current.path);
    },
    [paneId, tabId, setActivePane, openBackgroundMenu],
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
        <ColumnHeader tabId={tabId} />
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
              }
              // ↑↓/Enter はそのままwindowへバブルさせ、グローバルショートカット側が
              // 一覧の選択移動・オープンとして処理する (フォーカスは入力欄に残し、続けて絞り込める)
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
