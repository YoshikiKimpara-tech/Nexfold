import { create } from "zustand";
import { downloadDir } from "@tauri-apps/api/path";
import {
  cancelFolderSizeScan,
  listDir,
  startFolderSizeScan,
  startWatch,
  stopWatch,
} from "../ipc/commands";
import type { FileEntry, SortKey } from "../types/fs";
import { useRecentDirsStore } from "./recentDirsStore";
import { useSettingsStore } from "./settingsStore";

export interface FolderSize {
  bytes: number;
  done: boolean;
}

/** 隠し表示ONでも、設定が許さない限り隠し「ファイル」は出さない (隠しフォルダのみ) */
function filterHiddenFiles(entries: FileEntry[]): FileEntry[] {
  const s = useSettingsStore.getState();
  if (!s.showHidden || s.showHiddenFiles) return entries;
  return entries.filter((e) => e.isDir || !e.isHidden);
}

export interface DirView {
  path: string;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  sortKey: SortKey;
  sortAsc: boolean;
  selection: Set<string>;
  anchorIndex: number | null;
  /** キーボードナビゲーションの現在位置(ソート済み配列のindex) */
  focusIndex: number | null;
  /** FileListへのスクロール要求 */
  scrollTo: number | null;
  folderSizes: Map<string, FolderSize>;
  scanId: string | null;
  /** インクリメンタルフィルタ (名前の部分一致、空=無効) */
  filter: string;
}

const emptyView = (path: string): DirView => ({
  path,
  entries: [],
  loading: true,
  error: null,
  sortKey: "name",
  sortAsc: true,
  selection: new Set(),
  anchorIndex: null,
  focusIndex: null,
  scrollTo: null,
  folderSizes: new Map(),
  scanId: null,
  filter: "",
});

interface DirectoryState {
  views: Record<string, DirView>;
  load: (tabId: string, path: string) => Promise<void>;
  dispose: (tabId: string) => void;
  setSort: (tabId: string, key: SortKey) => void;
  setSelection: (
    tabId: string,
    selection: Set<string>,
    anchorIndex?: number | null,
    focusIndex?: number | null,
  ) => void;
  setFilter: (tabId: string, filter: string) => void;
  requestScroll: (tabId: string, index: number) => void;
  clearScroll: (tabId: string) => void;
  applySizeProgress: (scanId: string, path: string, bytes: number, done: boolean) => void;
  /** selectPath を渡すと再読込後にその項目を選択してスクロールする (リネーム後の追跡用) */
  reloadByPath: (path: string, selectPath?: string) => void;
  /** 選択やフォルダサイズを保ったまま一覧だけ更新(フォルダ監視の自動更新用) */
  softReload: (tabId: string) => Promise<void>;
}

let scanSeq = 1;

// ダウンロードフォルダは開いたとき更新日時の新しい順で表示する (Explorerと同じ感覚)
let downloadsPath: string | null = null;
void downloadDir()
  .then((p) => {
    downloadsPath = p.replace(/[\\/]+$/, "").toLowerCase();
  })
  .catch(() => {});

const isDownloadsDir = (p: string) =>
  downloadsPath != null && p.replace(/[\\/]+$/, "").toLowerCase() === downloadsPath;

export const useDirectoryStore = create<DirectoryState>((set, get) => ({
  views: {},

  load: async (tabId, path) => {
    const prev = get().views[tabId];
    if (prev?.scanId) void cancelFolderSizeScan(prev.scanId);

    // 同一パス再読込では表示条件を維持する。ダウンロードフォルダに入るときだけ
    // 更新日時の新しい順にし、そこから別フォルダへ出るときは名前順に戻す
    const samePath = prev?.path === path;
    const toDownloads = !samePath && isDownloadsDir(path);
    const fromDownloads = !samePath && prev != null && isDownloadsDir(prev.path);
    set((s) => ({
      views: {
        ...s.views,
        [tabId]: {
          ...emptyView(path),
          sortKey: toDownloads ? "modified" : fromDownloads ? "name" : (prev?.sortKey ?? "name"),
          sortAsc: toDownloads ? false : fromDownloads ? true : (prev?.sortAsc ?? true),
          // 同一パスの再読込 (ファイル操作後・F5等) ではフィルタを維持する (解除はEscのみ)
          filter: samePath ? (prev?.filter ?? "") : "",
          // 選択・カーソル位置も維持 (読込後に存在チェックして調整する)
          selection: samePath ? (prev?.selection ?? new Set<string>()) : new Set<string>(),
          anchorIndex: samePath ? (prev?.anchorIndex ?? null) : null,
          focusIndex: samePath ? (prev?.focusIndex ?? null) : null,
        },
      },
    }));

    // まっさらな新規タブ (パス未指定)。列挙・監視・スキャンは何も起動しない
    if (!path) {
      void stopWatch(`watch-${tabId}`);
      set((s) => ({
        views: { ...s.views, [tabId]: { ...s.views[tabId], loading: false } },
      }));
      return;
    }

    try {
      const entries = filterHiddenFiles(
        await listDir(path, useSettingsStore.getState().showHidden),
      );
      const view = get().views[tabId];
      if (!view || view.path !== path) return; // その間に別パスへ移動済み

      // 開けたフォルダをコマンドパレットの「最近」候補に記録
      useRecentDirsStore.getState().record(path);

      const settings = useSettingsStore.getState();
      const folderSizeVisible =
        settings.folderSizeEnabled &&
        settings.columns.some((c) => c.key === "size" && c.visible);
      const dirs = entries.filter((e) => e.isDir).map((e) => e.path);
      const scanId = folderSizeVisible && dirs.length > 0 ? `scan-${scanSeq++}-${tabId}` : null;

      set((s) => ({
        views: {
          ...s.views,
          [tabId]: { ...s.views[tabId], entries, loading: false, scanId },
        },
      }));
      // 同一パスの再読込: 選択項目が残っていれば維持、消えていれば
      // 元のカーソル位置 (同じ行に繰り上がった項目) を選択し直す (リネーム/削除後の上下キー操作用)
      if (samePath) {
        const v = get().views[tabId];
        if (v && v.path === path) {
          const sorted = visibleSorted(v);
          const alive = new Set(sorted.map((e) => e.path));
          const kept = [...v.selection].filter((p) => alive.has(p));
          if (kept.length > 0) {
            const idx = sorted.findIndex((e) => e.path === kept[0]);
            get().setSelection(tabId, new Set(kept), idx >= 0 ? idx : undefined, idx >= 0 ? idx : undefined);
          } else if (v.focusIndex != null && sorted.length > 0) {
            const idx = Math.min(v.focusIndex, sorted.length - 1);
            get().setSelection(tabId, new Set([sorted[idx].path]), idx, idx);
          }
        }
      }
      if (scanId) void startFolderSizeScan(scanId, dirs);
      // 外部変更の自動反映用に監視を開始(同idの旧監視は置き換え)
      void startWatch(`watch-${tabId}`, path).catch(() => {});
    } catch (e) {
      set((s) => ({
        views: {
          ...s.views,
          [tabId]: { ...s.views[tabId], loading: false, error: String(e) },
        },
      }));
    }
  },

  dispose: (tabId) => {
    const view = get().views[tabId];
    if (view?.scanId) void cancelFolderSizeScan(view.scanId);
    void stopWatch(`watch-${tabId}`);
    set((s) => {
      const views = { ...s.views };
      delete views[tabId];
      return { views };
    });
  },

  setSort: (tabId, key) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view) return s;
      const sortAsc = view.sortKey === key ? !view.sortAsc : true;
      return { views: { ...s.views, [tabId]: { ...view, sortKey: key, sortAsc } } };
    });
  },

  setSelection: (tabId, selection, anchorIndex, focusIndex) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view) return s;
      const anchor = anchorIndex === undefined ? view.anchorIndex : anchorIndex;
      return {
        views: {
          ...s.views,
          [tabId]: {
            ...view,
            selection,
            anchorIndex: anchor,
            focusIndex: focusIndex === undefined ? anchor : focusIndex,
          },
        },
      };
    });
  },

  setFilter: (tabId, filter) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view) return s;
      // 絞り込み対象が変わるので選択・フォーカスはリセットする
      return {
        views: {
          ...s.views,
          [tabId]: {
            ...view,
            filter,
            selection: new Set<string>(),
            anchorIndex: null,
            focusIndex: null,
          },
        },
      };
    });
  },

  requestScroll: (tabId, index) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view) return s;
      return { views: { ...s.views, [tabId]: { ...view, scrollTo: index } } };
    });
  },

  clearScroll: (tabId) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view || view.scrollTo === null) return s;
      return { views: { ...s.views, [tabId]: { ...view, scrollTo: null } } };
    });
  },

  applySizeProgress: (scanId, path, bytes, done) => {
    set((s) => {
      let changed = false;
      const views = { ...s.views };
      for (const [tabId, view] of Object.entries(views)) {
        if (view.scanId !== scanId) continue;
        const folderSizes = new Map(view.folderSizes);
        folderSizes.set(path, { bytes, done });
        views[tabId] = { ...view, folderSizes };
        changed = true;
      }
      return changed ? { views } : s;
    });
  },

  softReload: async (tabId) => {
    const view = get().views[tabId];
    if (!view || view.loading || !view.path) return;
    try {
      const entries = filterHiddenFiles(
        await listDir(view.path, useSettingsStore.getState().showHidden),
      );
      set((s) => {
        const v = s.views[tabId];
        if (!v || v.path !== view.path) return s;
        const alive = new Set(entries.map((e) => e.path));
        const selection = new Set([...v.selection].filter((p) => alive.has(p)));
        // 並び順が変わっている可能性があるのでanchor/focusも取り直す
        // (古いインデックスのままだとShift範囲選択が別のファイルを巻き込む)
        const next = { ...v, entries, selection };
        let anchorIndex: number | null = null;
        let focusIndex: number | null = null;
        if (selection.size > 0) {
          const idx = visibleSorted(next).findIndex((e) => selection.has(e.path));
          anchorIndex = idx >= 0 ? idx : null;
          focusIndex = anchorIndex;
        }
        return {
          views: { ...s.views, [tabId]: { ...next, anchorIndex, focusIndex } },
        };
      });
    } catch {
      // 一時的な読込失敗(削除直後など)は無視
    }
  },

  // ファイル操作後、対象パスを表示中の全タブを再読込
  reloadByPath: (path, selectPath) => {
    const norm = path.replace(/[\\/]+$/, "").toLowerCase();
    for (const [tabId, view] of Object.entries(get().views)) {
      if (view.path.replace(/[\\/]+$/, "").toLowerCase() === norm) {
        void get().load(tabId, view.path).then(() => {
          if (!selectPath) return;
          const v = get().views[tabId];
          if (!v) return;
          const sorted = visibleSorted(v);
          const idx = sorted.findIndex(
            (e) => e.path.toLowerCase() === selectPath.toLowerCase(),
          );
          if (idx >= 0) {
            get().setSelection(tabId, new Set([sorted[idx].path]), idx, idx);
            get().requestScroll(tabId, idx);
          }
        });
      }
    }
  },
}));

/** ソート + インクリメンタルフィルタを適用した表示用の一覧 */
export function visibleSorted(view: DirView): FileEntry[] {
  const sorted = sortEntries(view.entries, view.sortKey, view.sortAsc, view.folderSizes);
  const f = view.filter.trim().toLowerCase();
  return f ? sorted.filter((e) => e.name.toLowerCase().includes(f)) : sorted;
}

const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

export function sortEntries(
  entries: FileEntry[],
  sortKey: SortKey,
  sortAsc: boolean,
  folderSizes?: Map<string, FolderSize>,
): FileEntry[] {
  const dir = sortAsc ? 1 : -1;
  const sizeOf = (e: FileEntry) =>
    e.isDir ? (folderSizes?.get(e.path)?.bytes ?? 0) : e.size;
  // 名前/種類ソートはフォルダ優先。更新日時/サイズは混在で純粋に並べる
  const groupDirsFirst = sortKey === "name" || sortKey === "ext";
  return [...entries].sort((a, b) => {
    if (groupDirsFirst && a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let cmp = 0;
    switch (sortKey) {
      case "size":
        cmp = sizeOf(a) - sizeOf(b);
        break;
      case "ext":
        cmp = collator.compare(a.ext, b.ext);
        break;
      case "modified":
        cmp = (a.modifiedMs ?? 0) - (b.modifiedMs ?? 0);
        break;
    }
    if (cmp === 0) cmp = collator.compare(a.name, b.name);
    return cmp * dir;
  });
}
