import { create } from "zustand";
import { appConfigDir, join } from "@tauri-apps/api/path";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";

/** グループ内の1項目。パス (フォルダ/ファイル) または URL */
export interface TempEntry {
  id: string;
  value: string;
  createdAt: string;
  /** 別名 (お気に入りの表示名と同じ役割。空なら value をそのまま表示) */
  label?: string;
  /** 小さなポップアップで見せるメモ (ID/パスワードの控えなど。複数行OK) */
  note?: string;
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
  /** temp-paths.json の絶対パス (Copilotへの案内文に使う。load完了まで空) */
  filePath: string;
  loaded: boolean;
  load: () => Promise<void>;
  /** ファイルから読み直す (Copilotがチャット経由で書き換えた後の反映用) */
  reload: () => Promise<void>;
  addGroup: (name: string) => void;
  removeGroup: (groupId: string) => void;
  toggleGroup: (groupId: string) => void;
  addEntry: (groupId: string, value: string) => void;
  removeEntry: (groupId: string, entryId: string) => void;
  /** 項目の値/別名/メモを書き換える (空の value は無視、空の label/note はキーごと消す) */
  updateEntry: (
    groupId: string,
    entryId: string,
    patch: { value?: string; label?: string; note?: string },
  ) => void;
}

export const isUrl = (value: string) => /^https?:\/\//i.test(value.trim());

/** メモは改行を LF に揃えて前後の空行を落とす */
const normNote = (s: string) => s.replace(/\r\n?/g, "\n").trim();

/** Copilotが書いたJSONも受け入れられるよう、型を強制しつつ不正な要素は捨てる */
function sanitize(raw: unknown): TempGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: TempGroup[] = [];
  for (const g of raw) {
    if (!g || typeof g !== "object") continue;
    const o = g as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name) continue;
    const entries: TempEntry[] = [];
    for (const e of Array.isArray(o.entries) ? o.entries : []) {
      if (!e || typeof e !== "object") continue;
      const eo = e as Record<string, unknown>;
      const value = typeof eo.value === "string" ? eo.value.trim() : "";
      if (!value) continue;
      const label = typeof eo.label === "string" ? eo.label.trim() : "";
      const note = typeof eo.note === "string" ? normNote(eo.note) : "";
      entries.push({
        id: typeof eo.id === "string" && eo.id ? eo.id : crypto.randomUUID(),
        value,
        createdAt: typeof eo.createdAt === "string" ? eo.createdAt : new Date().toISOString(),
        ...(label ? { label } : {}),
        ...(note ? { note } : {}),
      });
    }
    out.push({
      id: typeof o.id === "string" && o.id ? o.id : crypto.randomUUID(),
      name,
      entries,
      createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date().toISOString(),
      // 読み込んだグループは常に畳んだ状態で始める (開閉はそのセッション内だけ)
      collapsed: true,
    });
  }
  return out;
}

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
    filePath: "",
    loaded: false,

    load: async () => {
      try {
        const saved = await getWithRetry<TempGroup[]>(store, "groups");
        canPersist = true;
        if (saved) set({ groups: sanitize(saved) });
      } catch {
        // 保存なしは空のまま
      }
      try {
        set({ filePath: await join(await appConfigDir(), "temp-paths.json") });
      } catch {
        // パスが取れなければチャットへの案内だけ省く
      }
      set({ loaded: true });
    },

    reload: async () => {
      try {
        await store.reload();
        const saved = await store.get<TempGroup[]>("groups");
        const groups = sanitize(saved);
        // 内容が変わったときだけ更新 (アコーディオン状態の無駄な再描画を避ける)
        if (JSON.stringify(groups) !== JSON.stringify(get().groups)) set({ groups });
      } catch {
        // 読めなければ現状維持
      }
    },

    addGroup: (name) => {
      const n = name.trim();
      if (!n) return;
      update([
        // 作ったばかりのグループだけ開いておく (すぐパスを追加できるように)
        {
          id: crypto.randomUUID(),
          name: n,
          entries: [],
          createdAt: new Date().toISOString(),
          collapsed: false,
        },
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

    updateEntry: (groupId, entryId, patch) => {
      update(
        get().groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                entries: g.entries.map((e) => {
                  if (e.id !== entryId) return e;
                  const next: TempEntry = { ...e };
                  if (patch.value !== undefined && patch.value.trim()) {
                    next.value = patch.value.trim();
                  }
                  if (patch.label !== undefined) {
                    const label = patch.label.trim();
                    if (label) next.label = label;
                    else delete next.label;
                  }
                  if (patch.note !== undefined) {
                    const note = normNote(patch.note);
                    if (note) next.note = note;
                    else delete next.note;
                  }
                  return next;
                }),
              }
            : g,
        ),
      );
    },
  };
});
