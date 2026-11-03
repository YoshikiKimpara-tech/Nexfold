import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

/** お気に入りに入れるほどでもない、一時的に取っておきたいパス */
export interface TempPath {
  id: string;
  path: string;
  /** メモ (例: 2026/10/10の作業用) */
  note: string;
  createdAt: string;
}

interface TempPathsState {
  items: TempPath[];
  loaded: boolean;
  load: () => Promise<void>;
  add: (path: string, note: string) => void;
  remove: (id: string) => void;
}

const store = new LazyStore("temp-paths.json");

// 読込完了前の書き込み (空での上書き) を防ぐ
let canPersist = false;

function persist(items: TempPath[]) {
  if (!canPersist) return;
  void store.set("items", items).then(() => store.save());
}

export const useTempPathsStore = create<TempPathsState>((set, get) => ({
  items: [],
  loaded: false,

  load: async () => {
    try {
      const saved = await getWithRetry<TempPath[]>(store, "items");
      canPersist = true;
      if (saved) set({ items: saved });
    } catch {
      // 保存なしは空のまま
    }
    set({ loaded: true });
  },

  add: (path, note) => {
    const p = path.trim();
    if (!p) return;
    const items = [
      ...get().items,
      { id: crypto.randomUUID(), path: p, note: note.trim(), createdAt: new Date().toISOString() },
    ];
    set({ items });
    persist(items);
  },

  remove: (id) => {
    const items = get().items.filter((i) => i.id !== id);
    set({ items });
    persist(items);
  },
}));
