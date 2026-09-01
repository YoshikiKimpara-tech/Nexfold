import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

export interface Favorite {
  name: string;
  path: string;
  /** 旧データは undefined = フォルダ扱い */
  isDir?: boolean;
  /** 所属グループ名 (undefined = グループなし) */
  group?: string;
}

const store = new LazyStore("favorites.json");

interface FavoritesState {
  favorites: Favorite[];
  groups: string[];
  collapsed: string[];
  loaded: boolean;
  load: () => Promise<void>;
  pin: (path: string, isDir: boolean) => void;
  unpin: (path: string) => void;
  isPinned: (path: string) => boolean;
  addGroup: (name: string) => void;
  removeGroup: (name: string) => void;
  renameGroup: (oldName: string, newName: string) => void;
  setGroup: (path: string, group: string | null) => void;
  /** 表示名(ニックネーム)を変更する。空ならフォルダ名に戻す。実フォルダ名は変更しない */
  renameFavorite: (path: string, name: string) => void;
  /** path のお気に入りを targetPath の直前(after=trueなら直後)へ移動する(グループも移動先に合わせる) */
  reorder: (path: string, targetPath: string, after?: boolean) => void;
  /** グループの並び順を入れ替える (target=null で先頭へ) */
  reorderGroup: (name: string, target: string | null, after?: boolean) => void;
  toggleCollapsed: (group: string) => void;
}

function persist(s: { favorites: Favorite[]; groups: string[]; collapsed: string[] }) {
  void (async () => {
    await store.set("favorites", s.favorites);
    await store.set("groups", s.groups);
    await store.set("collapsed", s.collapsed);
    await store.save();
  })();
}

export const useFavoritesStore = create<FavoritesState>((set, get) => {
  const commit = (patch: Partial<Pick<FavoritesState, "favorites" | "groups" | "collapsed">>) => {
    if (!get().loaded) return;
    set(patch);
    const s = get();
    persist({ favorites: s.favorites, groups: s.groups, collapsed: s.collapsed });
  };

  return {
    favorites: [],
    groups: [],
    collapsed: [],
    loaded: false,
    load: async () => {
      try {
        const favorites = (await getWithRetry<Favorite[]>(store, "favorites")) ?? [];
        const groups = (await getWithRetry<string[]>(store, "groups")) ?? [];
        const collapsed = (await getWithRetry<string[]>(store, "collapsed")) ?? [];
        set({ favorites, groups, collapsed, loaded: true });
      } catch {
        // 読込に失敗した場合は loaded=false のままにして、
        // 以後の操作が保存済みデータを上書きしないようにする
      }
    },
    pin: (path, isDir) => {
      if (get().favorites.some((f) => f.path === path)) return;
      const name = path.replace(/[\\/]+$/, "").split("\\").pop() || path;
      commit({ favorites: [...get().favorites, { name, path, isDir }] });
    },
    unpin: (path) => {
      commit({ favorites: get().favorites.filter((f) => f.path !== path) });
    },
    isPinned: (path) => get().favorites.some((f) => f.path === path),
    addGroup: (name) => {
      const n = name.trim();
      if (!n || get().groups.includes(n)) return;
      commit({ groups: [...get().groups, n] });
    },
    renameGroup: (oldName, newName) => {
      const n = newName.trim();
      if (!n || n === oldName || get().groups.includes(n)) return;
      commit({
        groups: get().groups.map((g) => (g === oldName ? n : g)),
        collapsed: get().collapsed.map((g) => (g === oldName ? n : g)),
        favorites: get().favorites.map((f) =>
          f.group === oldName ? { ...f, group: n } : f,
        ),
      });
    },
    removeGroup: (name) => {
      commit({
        groups: get().groups.filter((g) => g !== name),
        collapsed: get().collapsed.filter((g) => g !== name),
        favorites: get().favorites.map((f) =>
          f.group === name ? { ...f, group: undefined } : f,
        ),
      });
    },
    setGroup: (path, group) => {
      commit({
        favorites: get().favorites.map((f) =>
          f.path === path ? { ...f, group: group ?? undefined } : f,
        ),
      });
    },
    renameFavorite: (path, name) => {
      const fallback = path.replace(/[\\/]+$/, "").split("\\").pop() || path;
      const n = name.trim() || fallback;
      commit({
        favorites: get().favorites.map((f) => (f.path === path ? { ...f, name: n } : f)),
      });
    },
    reorderGroup: (name, target, after = false) => {
      if (name === target) return;
      const groups = [...get().groups];
      const from = groups.indexOf(name);
      if (from < 0) return;
      groups.splice(from, 1);
      const to =
        target === null ? 0 : groups.indexOf(target) + (after ? 1 : 0);
      if (target !== null && groups.indexOf(target) < 0) return;
      groups.splice(Math.max(0, to), 0, name);
      commit({ groups });
    },
    reorder: (path, targetPath, after = false) => {
      if (path === targetPath) return;
      const favorites = [...get().favorites];
      const from = favorites.findIndex((f) => f.path === path);
      const target = favorites.find((f) => f.path === targetPath);
      if (from < 0 || !target) return;
      const [moved] = favorites.splice(from, 1);
      const to = favorites.findIndex((f) => f.path === targetPath) + (after ? 1 : 0);
      favorites.splice(to, 0, { ...moved, group: target.group });
      commit({ favorites });
    },
    toggleCollapsed: (group) => {
      const collapsed = get().collapsed.includes(group)
        ? get().collapsed.filter((g) => g !== group)
        : [...get().collapsed, group];
      commit({ collapsed });
    },
  };
});
