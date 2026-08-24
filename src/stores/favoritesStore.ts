import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";

export interface Favorite {
  name: string;
  path: string;
}

const store = new LazyStore("favorites.json");

interface FavoritesState {
  favorites: Favorite[];
  load: () => Promise<void>;
  pin: (path: string) => void;
  unpin: (path: string) => void;
  isPinned: (path: string) => boolean;
}

function persist(favorites: Favorite[]) {
  void store.set("favorites", favorites).then(() => store.save());
}

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  favorites: [],
  load: async () => {
    try {
      const saved = await store.get<Favorite[]>("favorites");
      if (saved) set({ favorites: saved });
    } catch {
      // 初回起動などファイルなしは無視
    }
  },
  pin: (path) => {
    if (get().favorites.some((f) => f.path === path)) return;
    const name = path.replace(/[\\/]+$/, "").split("\\").pop() || path;
    const favorites = [...get().favorites, { name, path }];
    set({ favorites });
    persist(favorites);
  },
  unpin: (path) => {
    const favorites = get().favorites.filter((f) => f.path !== path);
    set({ favorites });
    persist(favorites);
  },
  isPinned: (path) => get().favorites.some((f) => f.path === path),
}));
