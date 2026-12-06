import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getWithRetry } from "../utils/storeLoad";
import type { ChatHistoryEntry } from "./chatHistoryStore";
import { useChatStore } from "./chatStore";
import { useDirectoryStore } from "./directoryStore";
import { useSettingsStore, type Layout } from "./settingsStore";

/** ペインの識別子。left/right が上段 (2分割ではこの2つだけ)、bottomLeft/bottomRight が4分割の下段 */
export type PaneId = "left" | "right" | "bottomLeft" | "bottomRight";

/** 全ペインの並び順 (Tabキーの巡回・4分割の配置: 左上 → 右上 → 左下 → 右下) */
export const PANE_IDS: PaneId[] = ["left", "right", "bottomLeft", "bottomRight"];

/** 今のレイアウトで画面に出ているペイン */
export function visiblePaneIds(layout: Layout): PaneId[] {
  return layout === "quad" ? PANE_IDS : layout === "dual" ? ["left", "right"] : ["left"];
}

/** 「反対側のペイン」: 2分割では左右の相方、4分割では巡回順で次のペイン */
export function otherPaneId(paneId: PaneId): PaneId {
  const visible = visiblePaneIds(useSettingsStore.getState().layout);
  const idx = visible.indexOf(paneId);
  if (idx < 0 || visible.length < 2) return paneId === "left" ? "right" : "left";
  return visible[(idx + 1) % visible.length];
}

/** ワークスペースから復元する1ペイン分 (paths が空ならまっさらなタブ1枚) */
export interface PaneSnapshot {
  paths: string[];
  active: number;
}

export interface Tab {
  id: string;
  path: string;
  history: string[];
  historyIndex: number;
  /** 省略時は通常のディレクトリタブ */
  kind?: "chat";
  /** kind === "chat" のとき chatStore のセッションID */
  chatId?: string;
  /** 仮開きタブ (サイドバーのシングルクリック)。次の仮開きで中身が置き換わる。ダブルクリック/タブ内の移動で確定 */
  preview?: boolean;
}

export interface Pane {
  id: PaneId;
  tabs: Tab[];
  activeTabId: string;
}

interface TabsState {
  panes: Record<PaneId, Pane>;
  activePaneId: PaneId;
  load: () => Promise<void>;
  setActivePane: (paneId: PaneId) => void;
  openTab: (paneId: PaneId, path: string) => void;
  /** 仮開き: 同パスのタブがあれば切替、既存の仮開きタブがあればそれを置き換え、なければ仮開きタブを追加 */
  openPreviewTab: (paneId: PaneId, path: string) => void;
  /** 仮開きタブを通常タブにする (ダブルクリックで確定) */
  pinTab: (paneId: PaneId, tabId: string) => void;
  /** Copilotチャットタブを開く (targetDir = 対象フォルダ。restore = 履歴からの復元) */
  openChatTab: (paneId: PaneId, targetDir: string, restore?: ChatHistoryEntry) => void;
  /** チャットタブの対象フォルダ表示を更新する (タブ名に反映) */
  setChatTabTarget: (chatId: string, path: string) => void;
  closeTab: (paneId: PaneId, tabId: string) => void;
  /** 指定タブ以外をすべて閉じる */
  closeOtherTabs: (paneId: PaneId, tabId: string) => void;
  /** ペインのタブをすべて閉じ、まっさらなタブ1枚にする */
  closeAllTabs: (paneId: PaneId) => void;
  activateTab: (paneId: PaneId, tabId: string) => void;
  moveTab: (fromPane: PaneId, tabId: string, toPane: PaneId, toIndex: number) => void;
  /** 全ペインをワークスペースのタブ構成に差し替える (無いペインは既定の1枚) */
  applyWorkspace: (panes: Partial<Record<PaneId, PaneSnapshot>>) => void;
  /** 指定ペインだけをワークスペースのタブ構成に差し替える */
  applyWorkspaceToPane: (paneId: PaneId, paths: string[], activeIndex: number) => void;
  /** シングルペイン時: タブを右へ切り出してデュアル化(Windowsスナップ風) */
  splitTabToRight: (tabId: string) => void;
  navigate: (paneId: PaneId, path: string) => void;
  goBack: (paneId: PaneId) => void;
  goForward: (paneId: PaneId) => void;
  goUp: (paneId: PaneId) => void;
  refresh: (paneId: PaneId) => void;
  activeTab: (paneId: PaneId) => Tab;
}

const store = new LazyStore("session.json");

const DEFAULT_PATH = "C:\\";

let nextTabId = 1;
const newTabId = () => `tab-${nextTabId++}`;

function makeTab(path: string): Tab {
  return { id: newTabId(), path, history: [path], historyIndex: 0 };
}

function makePane(id: PaneId): Pane {
  const tab = makeTab(DEFAULT_PATH);
  return { id, tabs: [tab], activeTabId: tab.id };
}

interface SavedSession {
  panes: Record<PaneId, { paths: string[]; activeIndex: number }>;
  activePaneId: PaneId;
}

// セッション読込が完了するまで書き込まない(復元前の状態での上書き防止)
let canPersistSession = false;

function persist(state: TabsState) {
  if (!canPersistSession) return;
  // チャットタブは復元できない (CLIプロセスの文脈) ので保存対象から外す
  const paneSession = (pane: Pane) => {
    const dirTabs = pane.tabs.filter((t) => t.kind !== "chat");
    const idx = dirTabs.findIndex((t) => t.id === pane.activeTabId);
    return {
      paths: dirTabs.map((t) => t.path),
      activeIndex: idx >= 0 ? idx : 0,
    };
  };
  const session: SavedSession = {
    activePaneId: state.activePaneId,
    panes: Object.fromEntries(
      PANE_IDS.map((id) => [id, paneSession(state.panes[id])]),
    ) as SavedSession["panes"],
  };
  void store.set("session", session).then(() => store.save());
}

/** タブが握っているリソースを解放する (ディレクトリビュー / チャットセッション) */
function disposeTab(tab: Tab) {
  if (tab.kind === "chat") {
    if (tab.chatId) useChatStore.getState().dispose(tab.chatId);
  } else {
    useDirectoryStore.getState().dispose(tab.id);
  }
}

export const useTabsStore = create<TabsState>((set, get) => {
  const loadDir = (tabId: string, path: string) => {
    void useDirectoryStore.getState().load(tabId, path);
  };

  const updateTab = (paneId: PaneId, tabId: string, patch: Partial<Tab>) => {
    set((s) => {
      const pane = s.panes[paneId];
      return {
        panes: {
          ...s.panes,
          [paneId]: {
            ...pane,
            tabs: pane.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)),
          },
        },
      };
    });
  };

  return {
    panes: Object.fromEntries(PANE_IDS.map((id) => [id, makePane(id)])) as Record<PaneId, Pane>,
    activePaneId: "left",

    load: async () => {
      try {
        const saved = await getWithRetry<SavedSession>(store, "session");
        canPersistSession = true;
        if (saved) {
          const restore = (id: PaneId): Pane => {
            const paths = saved.panes[id]?.paths?.length ? saved.panes[id].paths : [DEFAULT_PATH];
            const tabs = paths.map(makeTab);
            const idx = Math.min(Math.max(saved.panes[id]?.activeIndex ?? 0, 0), tabs.length - 1);
            return { id, tabs, activeTabId: tabs[idx].id };
          };
          // 旧バージョンのセッション (left/right のみ) では下段は既定の1枚になる
          set({
            panes: Object.fromEntries(PANE_IDS.map((id) => [id, restore(id)])) as Record<
              PaneId,
              Pane
            >,
            activePaneId: PANE_IDS.includes(saved.activePaneId) ? saved.activePaneId : "left",
          });
        }
      } catch {
        // 保存なしはデフォルトのまま
      }
      const s = get();
      for (const pane of Object.values(s.panes)) {
        for (const tab of pane.tabs) loadDir(tab.id, tab.path);
      }
    },

    setActivePane: (paneId) => set({ activePaneId: paneId }),

    activeTab: (paneId) => {
      const pane = get().panes[paneId];
      return pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0];
    },

    openTab: (paneId, path) => {
      const tab = makeTab(path);
      set((s) => {
        const pane = s.panes[paneId];
        return {
          panes: {
            ...s.panes,
            [paneId]: { ...pane, tabs: [...pane.tabs, tab], activeTabId: tab.id },
          },
          activePaneId: paneId,
        };
      });
      loadDir(tab.id, path);
      persist(get());
    },

    openPreviewTab: (paneId, path) => {
      const s = get();
      const pane = s.panes[paneId];
      const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
      const existing = pane.tabs.find((t) => t.kind !== "chat" && norm(t.path) === norm(path));
      if (existing) {
        s.activateTab(paneId, existing.id);
        return;
      }
      // 既存の仮開きタブ、またはまっさらなアクティブタブを使い回す
      const active = pane.tabs.find((t) => t.id === pane.activeTabId);
      const reuse =
        pane.tabs.find((t) => t.preview && t.kind !== "chat") ??
        (active && active.kind !== "chat" && !active.path ? active : undefined);
      if (reuse) {
        updateTab(paneId, reuse.id, { path, history: [path], historyIndex: 0, preview: true });
        set((st) => ({
          panes: { ...st.panes, [paneId]: { ...st.panes[paneId], activeTabId: reuse.id } },
          activePaneId: paneId,
        }));
        loadDir(reuse.id, path);
        persist(get());
        return;
      }
      const tab: Tab = { ...makeTab(path), preview: true };
      set((st) => {
        const p = st.panes[paneId];
        return {
          panes: { ...st.panes, [paneId]: { ...p, tabs: [...p.tabs, tab], activeTabId: tab.id } },
          activePaneId: paneId,
        };
      });
      loadDir(tab.id, path);
      persist(get());
    },

    pinTab: (paneId, tabId) => {
      const tab = get().panes[paneId].tabs.find((t) => t.id === tabId);
      if (tab?.preview) updateTab(paneId, tabId, { preview: false });
    },

    openChatTab: (paneId, targetDir, restore) => {
      const chatId = useChatStore.getState().createChat(targetDir, restore);
      const tab: Tab = {
        id: newTabId(),
        path: targetDir,
        history: [],
        historyIndex: 0,
        kind: "chat",
        chatId,
      };
      set((s) => {
        const pane = s.panes[paneId];
        return {
          panes: {
            ...s.panes,
            [paneId]: { ...pane, tabs: [...pane.tabs, tab], activeTabId: tab.id },
          },
          activePaneId: paneId,
        };
      });
      persist(get());
    },

    setChatTabTarget: (chatId, path) => {
      set((s) => {
        const panes = { ...s.panes };
        for (const pid of Object.keys(panes) as PaneId[]) {
          const pane = panes[pid];
          if (!pane.tabs.some((t) => t.chatId === chatId)) continue;
          panes[pid] = {
            ...pane,
            tabs: pane.tabs.map((t) => (t.chatId === chatId ? { ...t, path } : t)),
          };
        }
        return { panes };
      });
    },

    closeTab: (paneId, tabId) => {
      const s = get();
      const pane = s.panes[paneId];
      if (pane.tabs.length <= 1) {
        const layout = useSettingsStore.getState().layout;
        if (layout === "single") return;
        if (layout === "quad") {
          // 4分割では畳まず、そのペインをまっさらなタブ1枚にする
          get().closeAllTabs(paneId);
          return;
        }
        // 2分割表示中なら最後の1枚も閉じられる → シングルペインへ畳む
        disposeTab(pane.tabs[0]);
        const other: PaneId = paneId === "left" ? "right" : "left";
        const survivor = s.panes[other];
        const freshTab = makeTab(DEFAULT_PATH);
        set({
          panes: {
            ...s.panes,
            left: { id: "left", tabs: survivor.tabs, activeTabId: survivor.activeTabId },
            right: { id: "right", tabs: [freshTab], activeTabId: freshTab.id },
          },
          activePaneId: "left",
        });
        loadDir(freshTab.id, freshTab.path);
        useSettingsStore.getState().update({ layout: "single" });
        persist(get());
        return;
      }
      const idx = pane.tabs.findIndex((t) => t.id === tabId);
      const tabs = pane.tabs.filter((t) => t.id !== tabId);
      const activeTabId =
        pane.activeTabId === tabId ? tabs[Math.min(idx, tabs.length - 1)].id : pane.activeTabId;
      set({ panes: { ...s.panes, [paneId]: { ...pane, tabs, activeTabId } } });
      disposeTab(pane.tabs[idx]);
      persist(get());
    },

    closeOtherTabs: (paneId, tabId) => {
      const s = get();
      const pane = s.panes[paneId];
      const keep = pane.tabs.find((t) => t.id === tabId);
      if (!keep || pane.tabs.length <= 1) return;
      for (const t of pane.tabs) {
        if (t.id !== tabId) disposeTab(t);
      }
      set({ panes: { ...s.panes, [paneId]: { ...pane, tabs: [keep], activeTabId: keep.id } } });
      persist(get());
    },

    closeAllTabs: (paneId) => {
      const s = get();
      const pane = s.panes[paneId];
      for (const t of pane.tabs) disposeTab(t);
      const fresh = makeTab("");
      set({ panes: { ...s.panes, [paneId]: { ...pane, tabs: [fresh], activeTabId: fresh.id } } });
      loadDir(fresh.id, fresh.path); // ビューを作らないとFileListが何も描画しない
      persist(get());
    },

    activateTab: (paneId, tabId) => {
      set((s) => ({
        panes: { ...s.panes, [paneId]: { ...s.panes[paneId], activeTabId: tabId } },
        activePaneId: paneId,
      }));
      persist(get());
    },

    moveTab: (fromPane, tabId, toPane, toIndex) => {
      const s = get();
      const from = s.panes[fromPane];
      const tab = from.tabs.find((t) => t.id === tabId);
      if (!tab) return;

      if (fromPane === toPane) {
        // 同一ペイン内の並び替え
        const tabs = from.tabs.filter((t) => t.id !== tabId);
        const idx = Math.min(Math.max(toIndex, 0), tabs.length);
        tabs.splice(idx, 0, tab);
        set({ panes: { ...s.panes, [fromPane]: { ...from, tabs } } });
      } else if (from.tabs.length <= 1 && useSettingsStore.getState().layout === "quad") {
        // 4分割: 最後の1枚を別ペインへ移動しても畳まず、移動元にはまっさらなタブを残す
        const to = s.panes[toPane];
        const toTabs = [...to.tabs];
        toTabs.splice(Math.min(Math.max(toIndex, 0), toTabs.length), 0, tab);
        const fresh = makeTab("");
        set({
          panes: {
            ...s.panes,
            [fromPane]: { ...from, tabs: [fresh], activeTabId: fresh.id },
            [toPane]: { ...to, tabs: toTabs, activeTabId: tab.id },
          },
          activePaneId: toPane,
        });
        loadDir(fresh.id, fresh.path);
      } else if (from.tabs.length <= 1) {
        // 2分割: 最後の1枚を反対ペインへ移動 → 移動先に挿入してシングルペインへ畳む
        const to = s.panes[toPane];
        const toTabs = [...to.tabs];
        toTabs.splice(Math.min(Math.max(toIndex, 0), toTabs.length), 0, tab);
        const fresh = makeTab(DEFAULT_PATH);
        set({
          panes: {
            ...s.panes,
            left: { id: "left", tabs: toTabs, activeTabId: tab.id },
            right: { id: "right", tabs: [fresh], activeTabId: fresh.id },
          },
          activePaneId: "left",
        });
        loadDir(fresh.id, fresh.path);
        useSettingsStore.getState().update({ layout: "single" });
      } else {
        const to = s.panes[toPane];
        const removedIdx = from.tabs.findIndex((t) => t.id === tabId);
        const fromTabs = from.tabs.filter((t) => t.id !== tabId);
        const fromActive =
          from.activeTabId === tabId
            ? fromTabs[Math.min(removedIdx, fromTabs.length - 1)].id
            : from.activeTabId;
        const toTabs = [...to.tabs];
        toTabs.splice(Math.min(Math.max(toIndex, 0), toTabs.length), 0, tab);
        set({
          panes: {
            ...s.panes,
            [fromPane]: { ...from, tabs: fromTabs, activeTabId: fromActive },
            [toPane]: { ...to, tabs: toTabs, activeTabId: tab.id },
          },
          activePaneId: toPane,
        });
      }
      persist(get());
    },

    applyWorkspace: (snapshots) => {
      // 既存タブのビューを破棄して構成を差し替える
      for (const pane of Object.values(get().panes)) {
        for (const tab of pane.tabs) disposeTab(tab);
      }
      const build = (id: PaneId): Pane => {
        const snap = snapshots[id];
        const paths = snap?.paths ?? [];
        const tabs = (paths.length ? paths : [DEFAULT_PATH]).map(makeTab);
        const active = snap?.active ?? 0;
        return {
          id,
          tabs,
          activeTabId: tabs[Math.min(Math.max(active, 0), tabs.length - 1)].id,
        };
      };
      const panes = Object.fromEntries(PANE_IDS.map((id) => [id, build(id)])) as Record<
        PaneId,
        Pane
      >;
      set({ panes, activePaneId: "left" });
      for (const pane of Object.values(panes)) {
        for (const tab of pane.tabs) loadDir(tab.id, tab.path);
      }
      persist(get());
    },

    applyWorkspaceToPane: (paneId, paths, activeIndex) => {
      for (const tab of get().panes[paneId].tabs) disposeTab(tab);
      const tabs = (paths.length ? paths : [DEFAULT_PATH]).map(makeTab);
      const pane: Pane = {
        id: paneId,
        tabs,
        activeTabId: tabs[Math.min(Math.max(activeIndex, 0), tabs.length - 1)].id,
      };
      set((s) => ({ panes: { ...s.panes, [paneId]: pane }, activePaneId: paneId }));
      for (const tab of tabs) loadDir(tab.id, tab.path);
      persist(get());
    },

    splitTabToRight: (tabId) => {
      const s = get();
      const left = s.panes.left;
      const tab = left.tabs.find((t) => t.id === tabId);
      if (!tab || left.tabs.length <= 1) return; // 1枚しかないときは分割不可
      // 右ペインの隠れタブは破棄して、ドラッグしたタブだけにする
      for (const t of s.panes.right.tabs) disposeTab(t);
      const removedIdx = left.tabs.findIndex((t) => t.id === tabId);
      const leftTabs = left.tabs.filter((t) => t.id !== tabId);
      const leftActive =
        left.activeTabId === tabId
          ? leftTabs[Math.min(removedIdx, leftTabs.length - 1)].id
          : left.activeTabId;
      set({
        panes: {
          ...s.panes,
          left: { ...left, tabs: leftTabs, activeTabId: leftActive },
          right: { id: "right", tabs: [tab], activeTabId: tab.id },
        },
        activePaneId: "right",
      });
      useSettingsStore.getState().update({ layout: "dual" });
      persist(get());
    },

    navigate: (paneId, path) => {
      const tab = get().activeTab(paneId);
      if (tab.kind === "chat") return;
      const history = [...tab.history.slice(0, tab.historyIndex + 1), path];
      // タブ内で移動したら仮開きは解除 (次の仮開きで消えないように)
      updateTab(paneId, tab.id, { path, history, historyIndex: history.length - 1, preview: false });
      loadDir(tab.id, path);
      persist(get());
    },

    goBack: (paneId) => {
      const tab = get().activeTab(paneId);
      if (tab.kind === "chat" || tab.historyIndex <= 0) return;
      const idx = tab.historyIndex - 1;
      updateTab(paneId, tab.id, { path: tab.history[idx], historyIndex: idx });
      loadDir(tab.id, tab.history[idx]);
      persist(get());
    },

    goForward: (paneId) => {
      const tab = get().activeTab(paneId);
      if (tab.kind === "chat" || tab.historyIndex >= tab.history.length - 1) return;
      const idx = tab.historyIndex + 1;
      updateTab(paneId, tab.id, { path: tab.history[idx], historyIndex: idx });
      loadDir(tab.id, tab.history[idx]);
      persist(get());
    },

    goUp: (paneId) => {
      const tab = get().activeTab(paneId);
      if (tab.kind === "chat") return;
      const trimmed = tab.path.replace(/[\\/]+$/, "");
      const idx = trimmed.lastIndexOf("\\");
      if (idx < 0) return;
      let parent = trimmed.slice(0, idx);
      if (/^[A-Za-z]:$/.test(parent)) parent += "\\";
      if (!parent) return;
      get().navigate(paneId, parent);
    },

    refresh: (paneId) => {
      const tab = get().activeTab(paneId);
      if (tab.kind === "chat") return;
      loadDir(tab.id, tab.path);
    },
  };
});
