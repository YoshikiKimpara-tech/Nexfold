import { create } from "zustand";
import {
  cancelFolderSizeScan,
  cancelSearch,
  listDir,
  startFolderSizeScan,
  startSearch,
} from "../ipc/commands";
import type { FileEntry, SortKey } from "../types/fs";
import { useSettingsStore } from "./settingsStore";

export interface FolderSize {
  bytes: number;
  done: boolean;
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
  folderSizes: Map<string, FolderSize>;
  scanId: string | null;
  /** null以外なら検索結果ビュー */
  searchQuery: string | null;
  searchId: string | null;
  searchTruncated: boolean;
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
  folderSizes: new Map(),
  scanId: null,
  searchQuery: null,
  searchId: null,
  searchTruncated: false,
});

interface DirectoryState {
  views: Record<string, DirView>;
  load: (tabId: string, path: string) => Promise<void>;
  dispose: (tabId: string) => void;
  setSort: (tabId: string, key: SortKey) => void;
  setSelection: (tabId: string, selection: Set<string>, anchorIndex?: number | null) => void;
  applySizeProgress: (scanId: string, path: string, bytes: number, done: boolean) => void;
  reloadByPath: (path: string) => void;
  startSearch: (tabId: string, query: string, showHidden: boolean, root?: string) => void;
  appendSearchResults: (searchId: string, entries: FileEntry[]) => void;
  finishSearch: (searchId: string, truncated: boolean) => void;
  clearSearch: (tabId: string) => void;
}

let scanSeq = 1;

export const useDirectoryStore = create<DirectoryState>((set, get) => ({
  views: {},

  load: async (tabId, path) => {
    const prev = get().views[tabId];
    if (prev?.scanId) void cancelFolderSizeScan(prev.scanId);
    if (prev?.searchId) void cancelSearch(prev.searchId);

    set((s) => ({
      views: {
        ...s.views,
        [tabId]: {
          ...emptyView(path),
          // 同一パス再読込では表示条件を維持する
          sortKey: prev?.sortKey ?? "name",
          sortAsc: prev?.sortAsc ?? true,
        },
      },
    }));

    try {
      const entries = await listDir(path, useSettingsStore.getState().showHidden);
      const view = get().views[tabId];
      if (!view || view.path !== path) return; // その間に別パスへ移動済み

      const folderSizeVisible = useSettingsStore
        .getState()
        .columns.some((c) => c.key === "size" && c.visible);
      const dirs = entries.filter((e) => e.isDir).map((e) => e.path);
      const scanId = folderSizeVisible && dirs.length > 0 ? `scan-${scanSeq++}-${tabId}` : null;

      set((s) => ({
        views: {
          ...s.views,
          [tabId]: { ...s.views[tabId], entries, loading: false, scanId },
        },
      }));
      if (scanId) void startFolderSizeScan(scanId, dirs);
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

  setSelection: (tabId, selection, anchorIndex) => {
    set((s) => {
      const view = s.views[tabId];
      if (!view) return s;
      return {
        views: {
          ...s.views,
          [tabId]: {
            ...view,
            selection,
            anchorIndex: anchorIndex === undefined ? view.anchorIndex : anchorIndex,
          },
        },
      };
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

  startSearch: (tabId, query, showHidden, root) => {
    const prev = get().views[tabId];
    if (!prev) return;
    if (prev.scanId) void cancelFolderSizeScan(prev.scanId);
    if (prev.searchId) void cancelSearch(prev.searchId);
    const searchRoot = root || prev.path;
    const searchId = `search-${scanSeq++}-${tabId}`;
    set((s) => ({
      views: {
        ...s.views,
        [tabId]: {
          ...prev,
          entries: [],
          loading: true,
          error: null,
          selection: new Set(),
          anchorIndex: null,
          folderSizes: new Map(),
          scanId: null,
          searchQuery: query,
          searchId,
          searchTruncated: false,
        },
      },
    }));
    void startSearch(searchId, searchRoot, query, showHidden).catch((e) => {
      set((s) => {
        const view = s.views[tabId];
        if (!view || view.searchId !== searchId) return s;
        return {
          views: { ...s.views, [tabId]: { ...view, loading: false, error: String(e) } },
        };
      });
    });
  },

  appendSearchResults: (searchId, entries) => {
    set((s) => {
      for (const [tabId, view] of Object.entries(s.views)) {
        if (view.searchId !== searchId) continue;
        return {
          views: {
            ...s.views,
            [tabId]: { ...view, entries: [...view.entries, ...entries] },
          },
        };
      }
      return s;
    });
  },

  finishSearch: (searchId, truncated) => {
    set((s) => {
      for (const [tabId, view] of Object.entries(s.views)) {
        if (view.searchId !== searchId) continue;
        return {
          views: {
            ...s.views,
            [tabId]: { ...view, loading: false, searchTruncated: truncated },
          },
        };
      }
      return s;
    });
  },

  clearSearch: (tabId) => {
    const view = get().views[tabId];
    if (!view) return;
    if (view.searchId) void cancelSearch(view.searchId);
    void get().load(tabId, view.path);
  },

  // ファイル操作後、対象パスを表示中の全タブを再読込
  reloadByPath: (path) => {
    const norm = path.replace(/[\\/]+$/, "").toLowerCase();
    for (const [tabId, view] of Object.entries(get().views)) {
      if (view.path.replace(/[\\/]+$/, "").toLowerCase() === norm) {
        void get().load(tabId, view.path);
      }
    }
  },
}));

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
  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // フォルダ優先は常に固定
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
