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
  apply: (name: string) => void;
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
    if (!ws) return;
    useSettingsStore.getState().update({ layout: ws.layout });
    useTabsStore.getState().applyWorkspace(ws);
  },
  remove: (name) => {
    if (!get().loaded) return;
    const workspaces = get().workspaces.filter((w) => w.name !== name);
    set({ workspaces });
    persist(workspaces);
  },
}));
