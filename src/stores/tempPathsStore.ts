import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

/** グループ内の1項目。パス (フォルダ/ファイル) または URL */
export interface TempEntry {
  id: string;
  value: string;
  createdAt: string;
}

/** お気に入りに入れるほどでもない、一時的なパス/URLのグループ (例: 2026/10/10の作業) */
export interface TempGroup {
  id: string;
  name: string;
  entries: TempEntry[];
  createdAt: string;
  /** アコーディオンで畳まれているか */
  collapsed?: boolean;
}

interface TempPathsState {
  groups: TempGroup[];
  loaded: boolean;
  load: () => Promise<void>;
  addGroup: (name: string) => void;
  removeGroup: (groupId: string) => void;
  toggleGroup: (groupId: string) => void;
  addEntry: (groupId: string, value: string) => void;
  removeEntry: (groupId: string, entryId: string) => void;
}

export const isUrl = (value: string) => /^https?:\/\//i.test(value.trim());

const store = new LazyStore("temp-paths.json");

// 読込完了前の書き込み (空での上書き) を防ぐ
let canPersist = false;

function persist(groups: TempGroup[]) {
  if (!canPersist) return;
  void store.set("groups", groups).then(() => store.save());
}

export const useTempPathsStore = create<TempPathsState>((set, get) => {
  const update = (groups: TempGroup[]) => {
    set({ groups });
    persist(groups);
  };

  return {
    groups: [],
    loaded: false,

    load: async () => {
      try {
        const saved = await getWithRetry<TempGroup[]>(store, "groups");
        canPersist = true;
        if (saved) set({ groups: saved });
      } catch {
        // 保存なしは空のまま
      }
      set({ loaded: true });
    },

    addGroup: (name) => {
      const n = name.trim();
      if (!n) return;
      update([
        { id: crypto.randomUUID(), name: n, entries: [], createdAt: new Date().toISOString() },
        ...get().groups,
      ]);
    },

    removeGroup: (groupId) => {
      update(get().groups.filter((g) => g.id !== groupId));
    },

    toggleGroup: (groupId) => {
      update(
        get().groups.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g)),
      );
    },

    addEntry: (groupId, value) => {
      const v = value.trim();
      if (!v) return;
      update(
        get().groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                entries: [
                  ...g.entries,
                  { id: crypto.randomUUID(), value: v, createdAt: new Date().toISOString() },
                ],
              }
            : g,
        ),
      );
    },

    removeEntry: (groupId, entryId) => {
      update(
        get().groups.map((g) =>
          g.id === groupId ? { ...g, entries: g.entries.filter((e) => e.id !== entryId) } : g,
        ),
      );
    },
  };
});
