import { useEffect, useRef } from "react";
import { GlobalToolbar } from "./components/layout/GlobalToolbar";
import { StatusBar } from "./components/layout/StatusBar";
import { PaneContainer } from "./components/pane/PaneContainer";
import { Sidebar } from "./components/sidebar/Sidebar";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { onFileOpDone, onFileOpProgress, onFolderSizeProgress } from "./ipc/events";
import { ja } from "./i18n/ja";
import { useDirectoryStore } from "./stores/directoryStore";
import { useFavoritesStore } from "./stores/favoritesStore";
import { useFileOpsStore } from "./stores/fileOpsStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useTabsStore } from "./stores/tabsStore";
import { applyTheme } from "./themes/applyTheme";
import "./styles/variables.css";
import "./styles/global.css";

if (import.meta.env.DEV) {
  // CDP経由のデバッグ用
  Object.assign(window as object, {
    __stores: {
      dir: useDirectoryStore,
      tabs: useTabsStore,
      ops: useFileOpsStore,
      settings: useSettingsStore,
    },
  });
}

export default function App() {
  const loaded = useSettingsStore((s) => s.loaded);
  const sidebarVisible = useSettingsStore((s) => s.sidebarVisible);
  const initialized = useRef(false);

  useEffect(() => {
    // 初期ロードは一度だけ。イベント購読はStrictModeの再マウントでも毎回張り直す
    if (!initialized.current) {
      initialized.current = true;
      void (async () => {
        await useSettingsStore.getState().load();
        applyTheme(useSettingsStore.getState().theme);
        await useFavoritesStore.getState().load();
        await useTabsStore.getState().load();
      })();
    }

    const unlisteners = [
      onFolderSizeProgress((p) =>
        useDirectoryStore.getState().applySizeProgress(p.scanId, p.path, p.bytes, p.done),
      ),
      onFileOpProgress((p) => useFileOpsStore.getState().applyProgress(p)),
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

  if (!loaded) return null;

  return (
    <div className="app-shell">
      <GlobalToolbar />
      <div className="app-body">
        {sidebarVisible && <Sidebar />}
        <div className="app-main">
          <PaneContainer />
        </div>
      </div>
      <StatusBar />
    </div>
  );
}
