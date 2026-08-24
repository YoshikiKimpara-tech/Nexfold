import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";

export interface Favorite {
  name: string;
  path: string;
  /** 旧データは undefined = フォルダ扱い */
  isDir?: boolean;
}

const store = new LazyStore("favorites.json");

interface FavoritesState {
  favorites: Favorite[];
  loaded: boolean;
  load: () => Promise<void>;
  pin: (path: string, isDir: boolean) => void;
  unpin: (path: string) => void;
  isPinned: (path: string) => boolean;
}

function persist(favorites: Favorite[]) {
  void store.set("favorites", favorites).then(() => store.save());
}

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  favorites: [],
  loaded: false,
  load: async () => {
    try {
      const saved = await store.get<Favorite[]>("favorites");
      if (saved) set({ favorites: saved });
      set({ loaded: true });
    } catch {
      // 読込に失敗した場合は loaded=false のままにして、
      // 以後の pin/unpin が保存済みデータを空リストで上書きしないようにする
    }
  },
  pin: (path, isDir) => {
    if (!get().loaded || get().favorites.some((f) => f.path === path)) return;
    const name = path.replace(/[\\/]+$/, "").split("\\").pop() || path;
    const favorites = [...get().favorites, { name, path, isDir }];
    set({ favorites });
    persist(favorites);
  },
  unpin: (path) => {
    if (!get().loaded) return;
    const favorites = get().favorites.filter((f) => f.path !== path);
    set({ favorites });
    persist(favorites);
  },
  isPinned: (path) => get().favorites.some((f) => f.path === path),
}));
