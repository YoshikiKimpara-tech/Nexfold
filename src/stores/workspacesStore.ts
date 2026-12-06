import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";
import { useSettingsStore, type Layout } from "./settingsStore";
import { useTabsStore, type PaneId, type PaneSnapshot } from "./tabsStore";

export interface Workspace {
  name: string;
  layout: Layout;
  left: string[];
  leftActive: number;
  right: string[];
  rightActive: number;
  /** 4分割で保存したときの下段 (2分割以前のデータには無い) */
  bottomLeft?: string[];
  bottomLeftActive?: number;
  bottomRight?: string[];
  bottomRightActive?: number;
}

const store = new LazyStore("workspaces.json");

interface WorkspacesState {
  workspaces: Workspace[];
  loaded: boolean;
  load: () => Promise<void>;
  saveCurrent: (name: string) => void;
  /** 適用完了ならtrue。false = シングル保存×分割表示中でペイン選択が必要 */
  apply: (name: string) => boolean;
  applyToPane: (name: string, paneId: PaneId) => void;
  remove: (name: string) => void;
}

function persist(workspaces: Workspace[]) {
  void store.set("workspaces", workspaces).then(() => store.save());
}

/** 保存形式 (平らなキー) → ペインごとのスナップショット */
export function workspacePanes(ws: Workspace): Partial<Record<PaneId, PaneSnapshot>> {
  const panes: Partial<Record<PaneId, PaneSnapshot>> = {
    left: { paths: ws.left, active: ws.leftActive },
    right: { paths: ws.right, active: ws.rightActive },
  };
  if (ws.bottomLeft) panes.bottomLeft = { paths: ws.bottomLeft, active: ws.bottomLeftActive ?? 0 };
  if (ws.bottomRight) {
    panes.bottomRight = { paths: ws.bottomRight, active: ws.bottomRightActive ?? 0 };
  }
  return panes;
}

/** 一覧表示用: そのワークスペースに含まれるタブの総数 */
export function workspaceTabCount(ws: Workspace): number {
  if (ws.layout === "single") return ws.left.length;
  const bottom =
    ws.layout === "quad" ? (ws.bottomLeft?.length ?? 0) + (ws.bottomRight?.length ?? 0) : 0;
  return ws.left.length + ws.right.length + bottom;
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
    const snap = (paneId: PaneId) => {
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
    if (settings.layout === "quad") {
      const bl = snap("bottomLeft");
      const br = snap("bottomRight");
      ws.bottomLeft = bl.paths;
      ws.bottomLeftActive = bl.active;
      ws.bottomRight = br.paths;
      ws.bottomRightActive = br.active;
    }
    const workspaces = [...get().workspaces.filter((w) => w.name !== n), ws];
    set({ workspaces });
    persist(workspaces);
  },
  apply: (name) => {
    const ws = get().workspaces.find((w) => w.name === name);
    if (!ws) return false;
    if (ws.layout !== "single") {
      // 分割保存 (2分割 / 4分割) → レイアウトごと全体を差し替え
      useSettingsStore.getState().update({ layout: ws.layout });
      useTabsStore.getState().applyWorkspace(workspacePanes(ws));
      return true;
    }
    // シングル保存
    const settings = useSettingsStore.getState();
    if (settings.layout !== "single") {
      // 現在分割表示 → どのペインに開くか選ばせる(呼び出し側でダイアログ表示)
      return false;
    }
    // 現在シングル → 設定の分割のしかたで分割し、今の表示は左 (左上) に残して右 (右上) に開く
    settings.update({ layout: settings.splitMode });
    useTabsStore.getState().applyWorkspaceToPane("right", ws.left, ws.leftActive);
    return true;
  },

  applyToPane: (name, paneId) => {
    const ws = get().workspaces.find((w) => w.name === name);
    if (!ws) return;
    useTabsStore.getState().applyWorkspaceToPane(paneId, ws.left, ws.leftActive);
  },
  remove: (name) => {
    if (!get().loaded) return;
    const workspaces = get().workspaces.filter((w) => w.name !== name);
    set({ workspaces });
    persist(workspaces);
  },
}));
