import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";
import { useSettingsStore } from "./settingsStore";
import { useTabsStore } from "./tabsStore";

export interface Workspace {
  name: string;
  layout: "single" | "dual";
  left: string[];
  leftActive: number;
  right: string[];
  rightActive: number;
}

const store = new LazyStore("workspaces.json");

interface WorkspacesState {
  workspaces: Workspace[];
  loaded: boolean;
  load: () => Promise<void>;
  saveCurrent: (name: string) => void;
  /** 適用完了ならtrue。false = シングル保存×デュアル表示中でペイン選択が必要 */
  apply: (name: string) => boolean;
  applyToPane: (name: string, paneId: "left" | "right") => void;
  remove: (name: string) => void;
}

function persist(workspaces: Workspace[]) {
  void store.set("workspaces", workspaces).then(() => store.save());
}

export const useWorkspacesStore = create<WorkspacesState>((set, get) => ({
  workspaces: [],
  loaded: false,
  load: async () => {
    try {
      const saved = (await getWithRetry<Workspace[]>(store, "workspaces")) ?? [];
      set({ workspaces: saved, loaded: true });
    } catch {
      // 読込失敗時は保存を無効化したままにする
    }
  },
  saveCurrent: (name) => {
    const n = name.trim();
    if (!n || !get().loaded) return;
    const tabs = useTabsStore.getState();
    const settings = useSettingsStore.getState();
    const snap = (paneId: "left" | "right") => {
      const pane = tabs.panes[paneId];
      return {
        paths: pane.tabs.map((t) => t.path),
        active: Math.max(0, pane.tabs.findIndex((t) => t.id === pane.activeTabId)),
      };
    };
    const left = snap("left");
    const right = snap("right");
    const ws: Workspace = {
      name: n,
      layout: settings.layout,
      left: left.paths,
      leftActive: left.active,
      right: right.paths,
      rightActive: right.active,
    };
    const workspaces = [...get().workspaces.filter((w) => w.name !== n), ws];
    set({ workspaces });
    persist(workspaces);
  },
  apply: (name) => {
    const ws = get().workspaces.find((w) => w.name === name);
    if (!ws) return false;
    if (ws.layout === "dual") {
      // デュアル保存 → 全体を差し替え
      useSettingsStore.getState().update({ layout: "dual" });
      useTabsStore.getState().applyWorkspace(ws);
      return true;
    }
    // シングル保存
    if (useSettingsStore.getState().layout === "dual") {
      // 現在デュアル → どちらのペインに開くか選ばせる(呼び出し側でダイアログ表示)
      return false;
    }
    // 現在シングル → 自動でデュアル化し、今の表示は左に残して右に開く
    useSettingsStore.getState().update({ layout: "dual" });
    useTabsStore.getState().applyWorkspaceToPane("right", ws.left, ws.leftActive);
    return true;
  },

  applyToPane: (name, paneId) => {
    const ws = get().workspaces.find((w) => w.name === name);
    if (!ws) return;
    // 既存タブを上書きせず、新規タブとして追加する
    useTabsStore.getState().appendWorkspaceToPane(paneId, ws.left, ws.leftActive);
  },
  remove: (name) => {
    if (!get().loaded) return;
    const workspaces = get().workspaces.filter((w) => w.name !== name);
    set({ workspaces });
    persist(workspaces);
  },
}));
