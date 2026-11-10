import { create } from "zustand";
import {
  copilotSkillAdd,
  copilotSkillInspect,
  copilotSkillRemove,
  copilotSkillsList,
  type SkillInfo,
} from "../ipc/commands";
import { useSettingsStore } from "./settingsStore";

/**
 * Copilot に渡すスキルの一覧 (アプリの設定フォルダ skills/<name>/SKILL.md)。
 * 実体の管理は Rust 側 (copilot_skills.rs)。設定画面の「スキル」タブとチャットの「/」候補が使う
 */
interface SkillsState {
  /** スキルフォルダ (<app_config_dir>/skills) */
  root: string;
  skills: SkillInfo[];
  loaded: boolean;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
  /** 未読込なら読み込む (チャットの初回メッセージでスキルのパスを伝えるときに使う) */
  ensureLoaded: () => Promise<void>;
  /** 追加元を調べる (同名の上書き確認用。コピーはしない) */
  inspect: (source: string) => Promise<SkillInfo>;
  add: (source: string, overwrite: boolean) => Promise<SkillInfo>;
  remove: (name: string) => Promise<void>;
}

let loadPromise: Promise<void> | null = null;

export const useSkillsStore = create<SkillsState>((set, get) => ({
  root: "",
  skills: [],
  loaded: false,
  loading: false,
  error: "",

  reload: () => {
    set({ loading: true });
    loadPromise = copilotSkillsList(useSettingsStore.getState().copilotPath)
      .then((r) => set({ root: r.root, skills: r.skills, loaded: true, loading: false, error: "" }))
      .catch((e) => set({ loaded: true, loading: false, error: String(e) }));
    return loadPromise;
  },

  ensureLoaded: () => {
    if (get().loaded) return Promise.resolve();
    return loadPromise ?? get().reload();
  },

  inspect: (source) => copilotSkillInspect(source),

  add: async (source, overwrite) => {
    const info = await copilotSkillAdd(source, overwrite);
    await get().reload();
    return info;
  },

  remove: async (name) => {
    await copilotSkillRemove(name);
    await get().reload();
  },
}));
