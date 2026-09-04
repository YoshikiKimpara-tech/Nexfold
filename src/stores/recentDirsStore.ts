import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

const store = new LazyStore("recent.json");
const MAX_RECENT = 100;

interface RecentDirsState {
  /** 新しい順のフォルダパス */
  dirs: string[];
  loaded: boolean;
  load: () => Promise<void>;
  record: (path: string) => void;
}

let canPersist = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist(dirs: string[]) {
  if (!canPersist) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void store.set("dirs", dirs).then(() => store.save());
  }, 500);
}

export const useRecentDirsStore = create<RecentDirsState>((set, get) => ({
  dirs: [],
  loaded: false,
  load: async () => {
    try {
      const dirs = (await getWithRetry<string[]>(store, "dirs")) ?? [];
      canPersist = true;
      set({ dirs, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  record: (path) => {
    if (!get().loaded || !path) return;
    const norm = path.replace(/[\\/]+$/, "") || path;
    const key = norm.toLowerCase();
    const dirs = [norm, ...get().dirs.filter((d) => d.toLowerCase() !== key)].slice(0, MAX_RECENT);
    set({ dirs });
    persist(dirs);
  },
}));
