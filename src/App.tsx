import { useEffect, useRef } from "react";
import { BatchRenameDialog } from "./components/dialogs/BatchRenameDialog";
import { CleanupDialog } from "./components/dialogs/CleanupDialog";
import { CommandPalette } from "./components/dialogs/CommandPalette";
import { NewItemDialog } from "./components/dialogs/NewItemDialog";
import { FavExportDialog, FavImportDialog } from "./components/dialogs/FavPortDialogs";
import { ConfirmDialog } from "./components/dialogs/ConfirmDialog";
import { InputDialog } from "./components/dialogs/InputDialog";
import { PaneChoiceDialog } from "./components/dialogs/PaneChoiceDialog";
import { PreviewOverlay } from "./components/dialogs/PreviewOverlay";
import { SearchDialog } from "./components/dialogs/SearchDialog";
import { SearchResultsOverlay } from "./components/dialogs/SearchResultsOverlay";
import { SettingsDialog } from "./components/dialogs/SettingsDialog";
import { TasksDialog } from "./components/dialogs/TasksDialog";
import { WorkspacesDialog } from "./components/dialogs/WorkspacesDialog";
import { GlobalToolbar } from "./components/layout/GlobalToolbar";
import { OpsPanel } from "./components/layout/OpsPanel";
import { StatusBar } from "./components/layout/StatusBar";
import { ContextMenu } from "./components/menu/ContextMenu";
import { PaneContainer } from "./components/pane/PaneContainer";
import { Sidebar, SidebarResizer } from "./components/sidebar/Sidebar";
import { DndProvider } from "./dnd/DndProvider";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useOsDrop } from "./hooks/useOsDrop";
import {
  onCopilotDone,
  onCopilotOutput,
  onCopilotStatus,
  onFileOpDone,
  onFileOpProgress,
  onFolderSizeProgress,
  onFsChanged,
  onOpenFolder,
  onSearchDone,
  onSearchResult,
} from "./ipc/events";
import { takeStartupDirs } from "./ipc/commands";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import { useChatStore } from "./stores/chatStore";
import { useSearchStore } from "./stores/searchStore";
import { useTaskStore } from "./stores/taskStore";
import { ja } from "./i18n/ja";
import { useDirectoryStore } from "./stores/directoryStore";
import { useFavoritesStore } from "./stores/favoritesStore";
import { useFileOpsStore } from "./stores/fileOpsStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useTabsStore } from "./stores/tabsStore";
import { applyBackground, applyFont, applyTheme, loadUserThemes } from "./themes/applyTheme";
import "./styles/variables.css";
import "./styles/global.css";

if (import.meta.env.DEV) {
  // CDP経由のデバッグ用
  void import("./actions/fileActions").then((actions) => {
    Object.assign(window as object, { __actions: actions });
  });
  void import("./stores/uiStore").then((m) => {
    Object.assign(window as object, { __ui: m.useUiStore });
  });
  void import("./stores/tempPathsStore").then((m) => {
    Object.assign(window as object, { __tempPaths: m.useTempPathsStore });
  });
  void import("./stores/chatHistoryStore").then((m) => {
    Object.assign(window as object, { __chatHistory: m.useChatHistoryStore });
  });
  Object.assign(window as object, {
    __stores: {
      dir: useDirectoryStore,
      tabs: useTabsStore,
      ops: useFileOpsStore,
      settings: useSettingsStore,
      fav: useFavoritesStore,
      search: useSearchStore,
      chat: useChatStore,
      task: useTaskStore,
    },
  });
}

/** クイックオープン (Win+R相当): ウィンドウを前面化して空タブのパス入力へ */
async function quickOpen() {
  const win = getCurrentWindow();
  await win.show().catch(() => {});
  await win.unminimize().catch(() => {});
  await win.setFocus().catch(() => {});
  const tabs = useTabsStore.getState();
  const active = tabs.activeTab(tabs.activePaneId);
  if (active.path) {
    tabs.openTab(tabs.activePaneId, ""); // 空タブ (パス入力にautofocus)
  } else {
    // すでに空タブなら入力欄へフォーカスし直す
    document.querySelector<HTMLInputElement>(".path-bar input")?.focus();
  }
}

export default function App() {
  const loaded = useSettingsStore((s) => s.loaded);
  const sidebarVisible = useSettingsStore((s) => s.sidebarVisible);
  const quickOpenHotkey = useSettingsStore((s) => s.quickOpenHotkey);
  const initialized = useRef(false);

  // グローバルホットキーの登録 (設定変更で再登録。空欄なら解除のみ)
  useEffect(() => {
    if (!loaded) return;
    void (async () => {
      await unregisterAll().catch(() => {});
      const accel = quickOpenHotkey.trim();
      if (!accel) return;
      try {
        await register(accel, (e) => {
          if (e.state === "Pressed") void quickOpen();
        });
      } catch (err) {
        useFileOpsStore.getState().finishOp("", ja.settings.hotkeyError(String(err)));
      }
    })();
  }, [loaded, quickOpenHotkey]);

  useEffect(() => {
    // 初期ロードは一度だけ。イベント購読はStrictModeの再マウントでも毎回張り直す
    if (!initialized.current) {
      initialized.current = true;
      void (async () => {
        await useSettingsStore.getState().load();
        await loadUserThemes();
        const s = useSettingsStore.getState();
        applyTheme(s.theme);
        applyFont(s.fontFamily, s.fontSize);
        applyBackground(
          s.backgroundImage,
          s.backgroundOpacity,
          s.backgroundPosX,
          s.backgroundPosY,
          s.backgroundScale,
        );
        await useFavoritesStore.getState().load();
        const { useRecentDirsStore } = await import("./stores/recentDirsStore");
        await useRecentDirsStore.getState().load();
        const { useWorkspacesStore } = await import("./stores/workspacesStore");
        await useWorkspacesStore.getState().load();
        await useTabsStore.getState().load();
        await useTaskStore.getState().load();
        const { useChatHistoryStore } = await import("./stores/chatHistoryStore");
        await useChatHistoryStore.getState().load();
        const { useTempPathsStore } = await import("./stores/tempPathsStore");
        await useTempPathsStore.getState().load();
        // 「既定のフォルダーアプリ」としてフォルダ引数付きで起動された場合はタブで開く
        const dirs = await takeStartupDirs().catch(() => [] as string[]);
        const tabs = useTabsStore.getState();
        for (const d of dirs) tabs.openTab(tabs.activePaneId, d);
      })();
    }

    const unlisteners = [
      onFolderSizeProgress((p) =>
        useDirectoryStore.getState().applySizeProgress(p.scanId, p.path, p.bytes, p.done),
      ),
      onFileOpProgress((p) => useFileOpsStore.getState().applyProgress(p)),
      onSearchResult((p) => useSearchStore.getState().append(p.scanId, p.entries)),
      onSearchDone((p) => useSearchStore.getState().finish(p.scanId, p.truncated)),
      onCopilotOutput((p) => useChatStore.getState().appendChunk(p.chatId, p.chunk)),
      onCopilotDone((p) => useChatStore.getState().finish(p.chatId, p.ok, p.canceled, p.error)),
      onCopilotStatus((p) => useChatStore.getState().setStatus(p.chatId, p.status)),
      onFsChanged((watchId) => {
        if (watchId.startsWith("watch-")) {
          void useDirectoryStore.getState().softReload(watchId.slice("watch-".length));
        }
      }),
      // 2つ目のインスタンスに渡されたフォルダを既存ウィンドウのタブで開く
      onOpenFolder((dirs) => {
        const tabs = useTabsStore.getState();
        for (const d of dirs) tabs.openTab(tabs.activePaneId, d);
      }),
      onFileOpDone((p) => {
        useFileOpsStore
          .getState()
          .finishOp(
            p.opId,
            p.canceled ? ja.fileOp.canceled : p.error ? ja.fileOp.error(p.error) : null,
          );
      }),
    ];
    return () => {
      for (const u of unlisteners) void u.then((f) => f());
    };
  }, []);

  useKeyboardShortcuts();
  useOsDrop();

  if (!loaded) return null;

  return (
    <DndProvider>
      <div className="app-shell">
        <GlobalToolbar />
        <div className="app-body">
          {sidebarVisible && (
            <>
              <Sidebar />
              <SidebarResizer />
            </>
          )}
          <div className="app-main">
            <PaneContainer />
          </div>
        </div>
        <StatusBar />
        <OpsPanel />
      </div>
      <ContextMenu />
      <InputDialog />
      <BatchRenameDialog />
      <SettingsDialog />
      <CleanupDialog />
      <CommandPalette />
      <NewItemDialog />
      <FavExportDialog />
      <FavImportDialog />
      <SearchDialog />
      <SearchResultsOverlay />
      <PreviewOverlay />
      <WorkspacesDialog />
      <TasksDialog />
      <PaneChoiceDialog />
      <ConfirmDialog />
    </DndProvider>
  );
}
