import { create } from "zustand";
import { cancelSearch, startSearch } from "../ipc/commands";
import type { FileEntry } from "../types/fs";

let seq = 1;

interface SearchState {
  open: boolean;
  query: string;
  root: string;
  searchId: string | null;
  entries: FileEntry[];
  loading: boolean;
  truncated: boolean;
  error: string | null;
  start: (query: string, root: string, showHidden: boolean) => void;
  append: (searchId: string, entries: FileEntry[]) => void;
  finish: (searchId: string, truncated: boolean) => void;
  close: () => void;
}

export const useSearchStore = create<SearchState>((set, get) => ({
  open: false,
  query: "",
  root: "",
  searchId: null,
  entries: [],
  loading: false,
  truncated: false,
  error: null,

  start: (query, root, showHidden) => {
    const prev = get().searchId;
    if (prev) void cancelSearch(prev);
    const searchId = `search-${seq++}`;
    set({
      open: true,
      query,
      root,
      searchId,
      entries: [],
      loading: true,
      truncated: false,
      error: null,
    });
    void startSearch(searchId, root, query, showHidden).catch((e) => {
      if (get().searchId === searchId) set({ loading: false, error: String(e) });
    });
  },

  append: (searchId, entries) => {
    if (get().searchId !== searchId) return;
    set((s) => ({ entries: [...s.entries, ...entries] }));
  },

  finish: (searchId, truncated) => {
    if (get().searchId !== searchId) return;
    set({ loading: false, truncated });
  },

  close: () => {
    const id = get().searchId;
    if (id) void cancelSearch(id);
    set({ open: false, searchId: null, loading: false });
  },
}));
