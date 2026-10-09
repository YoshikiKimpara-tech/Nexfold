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

/** グループ (名前はグローバルに一意。parent があればそのグループのサブグループ) */
export interface FavGroup {
  name: string;
  parent?: string;
}

const store = new LazyStore("favorites.json");

/** placeChild の対象 (お気に入り or グループ) */
export type ChildRef = { kind: "fav" | "group"; id: string };

/** childOrder のキー表現 */
export const childKeyOfFav = (path: string) => `f:${path.toLowerCase()}`;
export const childKeyOfGroup = (name: string) => `g:${name}`;

interface FavoritesState {
  favorites: Favorite[];
  groups: FavGroup[];
  collapsed: string[];
  /** 親 ('' = 最上位、それ以外はグループ名) ごとの子要素 (お気に入り+サブグループ) の表示順。
   *  リストに無い子は既定順 (お気に入り→グループ) で末尾に並ぶ */
  childOrder: Record<string, string[]>;
  loaded: boolean;
  load: () => Promise<void>;
  pin: (path: string, isDir: boolean) => void;
  /** ブラウザURLをお気に入りに追加する (スキーム省略時は https:// を補完) */
  addUrl: (url: string, group?: string) => void;
  unpin: (path: string) => void;
  isPinned: (path: string) => boolean;
  addGroup: (name: string, parent?: string) => void;
  removeGroup: (name: string) => void;
  renameGroup: (oldName: string, newName: string) => void;
  setGroup: (path: string, group: string | null) => void;
  /** 表示名(ニックネーム)を変更する。空ならフォルダ名に戻す。実フォルダ名は変更しない */
  renameFavorite: (path: string, name: string) => void;
  /** path のお気に入りを targetPath の直前(after=trueなら直後)へ移動する(グループも移動先に合わせる) */
  reorder: (path: string, targetPath: string, after?: boolean) => void;
  /** グループの並び順を入れ替える (target=null で先頭へ) */
  reorderGroup: (name: string, target: string | null, after?: boolean) => void;
  /** お気に入り/サブグループを混在順で target の前後へ配置する (同一親内の自由な並び替え) */
  placeChild: (drag: ChildRef, target: ChildRef | { kind: "top" }, after: boolean) => void;
  toggleCollapsed: (group: string) => void;
  /** 選択したグループ (null=グループなし) をJSON文字列にエクスポートする */
  exportJson: (includeUngrouped: boolean, topGroups: string[]) => string;
  /** JSONを取り込む。mode=replace は全置き換え。追加/取込件数を返す */
  importJson: (json: string, mode: "merge" | "replace") => { favorites: number; groups: number };
}

/** エクスポートファイルの形式 */
interface FavExport {
  version: number;
  groups: FavGroup[];
  favorites: Favorite[];
}

function persist(s: {
  favorites: Favorite[];
  groups: FavGroup[];
  collapsed: string[];
  childOrder: Record<string, string[]>;
}) {
  void (async () => {
    await store.set("favorites", s.favorites);
    await store.set("groups", s.groups);
    await store.set("collapsed", s.collapsed);
    await store.set("childOrder", s.childOrder);
    await store.save();
  })();
}

/** 親 ('' = 最上位) 直下の子要素を表示順で返す。childOrder に無い子は既定順で末尾 */
export function orderedChildren(
  s: { favorites: Favorite[]; groups: FavGroup[]; childOrder: Record<string, string[]> },
  parent: string,
): ({ kind: "fav"; fav: Favorite } | { kind: "group"; group: FavGroup })[] {
  const groupNames = new Set(s.groups.map((g) => g.name));
  const favs = s.favorites.filter((f) =>
    parent ? f.group === parent : !f.group || !groupNames.has(f.group),
  );
  const subs = s.groups.filter((g) => (parent ? g.parent === parent : !g.parent));
  const seq = [
    ...favs.map((fav) => ({ kind: "fav" as const, fav, key: childKeyOfFav(fav.path) })),
    ...subs.map((group) => ({ kind: "group" as const, group, key: childKeyOfGroup(group.name) })),
  ];
  const order = s.childOrder[parent] ?? [];
  if (order.length === 0) return seq;
  const rank = new Map(order.map((k, i) => [k, i]));
  return seq
    .map((item, defIdx) => ({ item, sort: rank.get(item.key) ?? order.length + defIdx }))
    .sort((a, b) => a.sort - b.sort)
    .map((x) => x.item);
}

export const useFavoritesStore = create<FavoritesState>((set, get) => {
  const commit = (
    patch: Partial<Pick<FavoritesState, "favorites" | "groups" | "collapsed" | "childOrder">>,
  ) => {
    if (!get().loaded) return;
    set(patch);
    const s = get();
    persist({
      favorites: s.favorites,
      groups: s.groups,
      collapsed: s.collapsed,
      childOrder: s.childOrder,
    });
  };

  /** 子キーをすべての childOrder リストから取り除いたコピーを返す */
  const withoutChildKey = (key: string): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [parent, list] of Object.entries(get().childOrder)) {
      out[parent] = list.filter((k) => k !== key);
    }
    return out;
  };

  return {
    favorites: [],
    groups: [],
    collapsed: [],
    childOrder: {},
    loaded: false,
    load: async () => {
      try {
        const favorites = (await getWithRetry<Favorite[]>(store, "favorites")) ?? [];
        const rawGroups = (await getWithRetry<(string | FavGroup)[]>(store, "groups")) ?? [];
        // 旧形式 (文字列配列) からの移行
        const groups = rawGroups.map((g) => (typeof g === "string" ? { name: g } : g));
        const collapsed = (await getWithRetry<string[]>(store, "collapsed")) ?? [];
        const childOrder =
          (await getWithRetry<Record<string, string[]>>(store, "childOrder")) ?? {};
        set({ favorites, groups, collapsed, childOrder, loaded: true });
      } catch {
        // 読込に失敗した場合は loaded=false のままにして、
        // 以後の操作が保存済みデータを上書きしないようにする
      }
    },
    pin: (path, isDir) => {
      if (get().isPinned(path)) return;
      const name = path.replace(/[\\/]+$/, "").split("\\").pop() || path;
      commit({ favorites: [...get().favorites, { name, path, isDir }] });
    },
    addUrl: (url, group) => {
      let u = url.trim();
      if (!u) return;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = `https://${u}`;
      if (get().favorites.some((f) => f.path === u)) return;
      let name = u;
      try {
        name = new URL(u).hostname || u;
      } catch {
        // パースできなくても入力のまま登録する
      }
      commit({
        favorites: [...get().favorites, { name, path: u, isDir: false, ...(group ? { group } : {}) }],
      });
    },
    unpin: (path) => {
      // Windowsのパスは大文字小文字を区別しない
      const key = path.toLowerCase();
      commit({
        favorites: get().favorites.filter((f) => f.path.toLowerCase() !== key),
        childOrder: withoutChildKey(childKeyOfFav(path)),
      });
    },
    isPinned: (path) => {
      const key = path.toLowerCase();
      return get().favorites.some((f) => f.path.toLowerCase() === key);
    },
    addGroup: (name, parent) => {
      const n = name.trim();
      if (!n || get().groups.some((g) => g.name === n)) return;
      // 親が存在しない/親自身がサブグループなら最上位に作る (2階層まで)
      const p = get().groups.find((g) => g.name === parent);
      commit({ groups: [...get().groups, { name: n, parent: p && !p.parent ? p.name : undefined }] });
    },
    renameGroup: (oldName, newName) => {
      const n = newName.trim();
      if (!n || n === oldName || get().groups.some((g) => g.name === n)) return;
      // childOrder のキー (親名) と 'g:' エントリも追従させる
      const childOrder: Record<string, string[]> = {};
      for (const [parent, list] of Object.entries(get().childOrder)) {
        childOrder[parent === oldName ? n : parent] = list.map((k) =>
          k === childKeyOfGroup(oldName) ? childKeyOfGroup(n) : k,
        );
      }
      commit({
        groups: get().groups.map((g) => ({
          name: g.name === oldName ? n : g.name,
          parent: g.parent === oldName ? n : g.parent,
        })),
        collapsed: get().collapsed.map((g) => (g === oldName ? n : g)),
        favorites: get().favorites.map((f) =>
          f.group === oldName ? { ...f, group: n } : f,
        ),
        childOrder,
      });
    },
    removeGroup: (name) => {
      // サブグループごと削除し、所属お気に入りはグループなしへ戻す
      const removed = new Set(
        get()
          .groups.filter((g) => g.name === name || g.parent === name)
          .map((g) => g.name),
      );
      const childOrder: Record<string, string[]> = {};
      for (const [parent, list] of Object.entries(get().childOrder)) {
        if (removed.has(parent)) continue;
        childOrder[parent] = list.filter(
          (k) => !(k.startsWith("g:") && removed.has(k.slice(2))),
        );
      }
      commit({
        groups: get().groups.filter((g) => !removed.has(g.name)),
        collapsed: get().collapsed.filter((g) => !removed.has(g)),
        favorites: get().favorites.map((f) =>
          f.group && removed.has(f.group) ? { ...f, group: undefined } : f,
        ),
        childOrder,
      });
    },
    setGroup: (path, group) => {
      // 所属変更時は並び順リストから外す (移動先では既定順の末尾に並ぶ)
      commit({
        favorites: get().favorites.map((f) =>
          f.path === path ? { ...f, group: group ?? undefined } : f,
        ),
        childOrder: withoutChildKey(childKeyOfFav(path)),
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
      const from = groups.findIndex((g) => g.name === name);
      if (from < 0) return;
      const [moved] = groups.splice(from, 1);
      if (target === null) {
        groups.unshift({ ...moved, parent: undefined });
      } else {
        const t = groups.find((g) => g.name === target);
        if (!t || t.parent === moved.name) return; // 自分の子の位置へは入れない
        // 移動先の階層に合わせる。ただし子持ちグループはサブグループ化しない (2階層まで)
        const hasChildren = groups.some((g) => g.parent === moved.name);
        const parent = hasChildren ? undefined : t.parent;
        const to = groups.findIndex((g) => g.name === target) + (after ? 1 : 0);
        groups.splice(Math.max(0, to), 0, { ...moved, parent });
      }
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
    placeChild: (drag, target, after) => {
      const s = get();
      const dragKey =
        drag.kind === "fav" ? childKeyOfFav(drag.id) : childKeyOfGroup(drag.id);

      // 「お気に入り」タイトルへのドロップ = 最上位の先頭へ
      if (target.kind === "top") {
        if (drag.kind === "group") get().reorderGroup(drag.id, null, false);
        else get().setGroup(drag.id, null);
        const childOrder = withoutChildKey(dragKey);
        childOrder[""] = [dragKey, ...(childOrder[""] ?? [])];
        commit({ childOrder });
        return;
      }

      // ドロップ先の親 ('' = 最上位) を求める
      const parentKey =
        target.kind === "fav"
          ? (s.favorites.find((f) => f.path === target.id)?.group ?? "")
          : (s.groups.find((g) => g.name === target.id)?.parent ?? "");

      // 1) 所属 (グループ/親) を移動先に合わせる
      if (drag.kind === "fav" && target.kind === "fav") {
        if (drag.id === target.id) return;
        get().reorder(drag.id, target.id, after);
      } else if (drag.kind === "group" && target.kind === "group") {
        if (drag.id === target.id) return;
        get().reorderGroup(drag.id, target.id, after);
      } else if (drag.kind === "group") {
        // グループをお気に入り項目の位置へ: 2階層制限と自己参照を守って親を付け替える
        if (parentKey === drag.id) return;
        const hasChildren = s.groups.some((g) => g.parent === drag.id);
        if (parentKey) {
          const pg = s.groups.find((g) => g.name === parentKey);
          if (!pg || pg.parent || hasChildren) return; // 3階層になる移動は不可
        }
        commit({
          groups: s.groups.map((g) =>
            g.name === drag.id ? { ...g, parent: parentKey || undefined } : g,
          ),
        });
      } else {
        // お気に入りをサブグループ見出しの位置へ: 同じ親に所属させて前後に並べる
        get().setGroup(drag.id, parentKey || null);
      }

      // 2) 移動先の親の表示順を確定する (現在の表示順からdragを抜いてtargetの前後へ挿す)
      const st = get();
      const targetKey =
        target.kind === "fav" ? childKeyOfFav(target.id) : childKeyOfGroup(target.id);
      const seq = orderedChildren(st, parentKey)
        .map((c) => (c.kind === "fav" ? childKeyOfFav(c.fav.path) : childKeyOfGroup(c.group.name)))
        .filter((k) => k !== dragKey);
      const ti = seq.indexOf(targetKey);
      if (ti < 0) return;
      seq.splice(ti + (after ? 1 : 0), 0, dragKey);
      const childOrder = withoutChildKey(dragKey);
      childOrder[parentKey] = seq;
      commit({ childOrder });
    },

    toggleCollapsed: (group) => {
      const collapsed = get().collapsed.includes(group)
        ? get().collapsed.filter((g) => g !== group)
        : [...get().collapsed, group];
      commit({ collapsed });
    },

    exportJson: (includeUngrouped, topGroups) => {
      const s = get();
      const tops = new Set(topGroups);
      // 選択した最上位グループとそのサブグループを含める
      const groups = s.groups.filter(
        (g) => tops.has(g.name) || (g.parent != null && tops.has(g.parent)),
      );
      const names = new Set(groups.map((g) => g.name));
      const favorites = s.favorites.filter((f) =>
        f.group ? names.has(f.group) : includeUngrouped,
      );
      const data: FavExport = { version: 1, groups, favorites };
      return JSON.stringify(data, null, 2);
    },

    importJson: (json, mode) => {
      const data = JSON.parse(json) as Partial<FavExport>;
      if (!Array.isArray(data.favorites) || !Array.isArray(data.groups)) {
        throw new Error("お気に入りのエクスポートファイルではありません");
      }
      const inFavs = data.favorites.filter(
        (f): f is Favorite => typeof f?.path === "string" && typeof f?.name === "string",
      );
      const inGroups = data.groups.filter(
        (g): g is FavGroup => typeof g?.name === "string",
      );
      let groups: FavGroup[];
      let favorites: Favorite[];
      if (mode === "replace") {
        groups = inGroups;
        favorites = inFavs;
      } else {
        const haveGroup = new Set(get().groups.map((g) => g.name));
        groups = [...get().groups, ...inGroups.filter((g) => !haveGroup.has(g.name))];
        const havePath = new Set(get().favorites.map((f) => f.path.toLowerCase()));
        favorites = [
          ...get().favorites,
          ...inFavs.filter((f) => !havePath.has(f.path.toLowerCase())),
        ];
      }
      // 整合性: 親が存在しないサブグループは最上位へ、存在しないグループ所属は解除
      const names = new Set(groups.map((g) => g.name));
      groups = groups.map((g) =>
        g.parent != null && !names.has(g.parent) ? { name: g.name } : g,
      );
      favorites = favorites.map((f) =>
        f.group != null && !names.has(f.group) ? { ...f, group: undefined } : f,
      );
      const addedFavs =
        mode === "replace" ? favorites.length : favorites.length - get().favorites.length;
      const addedGroups =
        mode === "replace" ? groups.length : groups.length - get().groups.length;
      commit({
        favorites,
        groups,
        collapsed: get().collapsed.filter((c) => names.has(c)),
        // 完全上書きでは並び順リストもリセットする (既定順 = ファイル内の配列順)
        ...(mode === "replace" ? { childOrder: {} } : {}),
      });
      return { favorites: addedFavs, groups: addedGroups };
    },
  };
});
