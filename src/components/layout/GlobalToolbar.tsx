import {
  Columns2,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  LayoutGrid,
  KeyRound,
  ListTodo,
  Moon,
  NotebookPen,
  PanelLeft,
  Rows2,
  Search,
  Settings,
  Square,
  Star,
  Sun,
} from "lucide-react";
import { homeDir } from "@tauri-apps/api/path";
import { openFavExport, pickFavImport } from "../../actions/favPortActions";
import { CopilotIcon } from "../icons/CopilotIcon";
import { ja } from "../../i18n/ja";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useUiStore } from "../../stores/uiStore";
import { applyTheme } from "../../themes/applyTheme";

export function GlobalToolbar() {
  const settings = useSettingsStore();

  const reloadAll = () => {
    // 隠しファイル切替は全ビューに効くので全タブ再読込
    const views = useDirectoryStore.getState().views;
    for (const [tabId, view] of Object.entries(views)) {
      void useDirectoryStore.getState().load(tabId, view.path);
    }
    void useTabsStore.getState();
  };

  return (
    <div className="global-toolbar">
      <button
        className={settings.sidebarVisible ? "icon-button active" : "icon-button"}
        title={ja.toolbar.toggleSidebar}
        onClick={() => settings.update({ sidebarVisible: !settings.sidebarVisible })}
      >
        <PanelLeft size={16} />
      </button>
      {/* 分割 ⇔ シングル。分割のしかた (2分割 / 4分割) は設定 splitMode で選ぶ */}
      <button
        className="icon-button"
        title={
          settings.layout !== "single"
            ? ja.toolbar.layoutSingle
            : settings.splitMode === "quad"
              ? ja.toolbar.layoutQuad
              : ja.toolbar.layoutDual
        }
        onClick={() =>
          settings.update({ layout: settings.layout !== "single" ? "single" : settings.splitMode })
        }
      >
        {settings.layout !== "single" ? (
          <Square size={15} />
        ) : settings.splitMode === "quad" ? (
          <LayoutGrid size={16} />
        ) : settings.paneDirection === "column" ? (
          <Rows2 size={16} />
        ) : (
          <Columns2 size={16} />
        )}
      </button>
      <button
        className={settings.showHidden ? "icon-button active" : "icon-button"}
        title={ja.toolbar.showHidden}
        onClick={() => {
          settings.update({ showHidden: !settings.showHidden });
          reloadAll();
        }}
      >
        {settings.showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
      </button>
      <button
        className="icon-button"
        title={ja.search.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "search" })}
      >
        <Search size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.cleanup.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "cleanup" })}
      >
        <Eraser size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.workspace.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "workspaces" })}
      >
        <Layers size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.toolbar.favPort}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          useUiStore.getState().openMenu(r.left, r.bottom + 4, [
            { label: ja.sidebar.exportFavorites, onClick: openFavExport },
            { label: ja.sidebar.importFavorites, onClick: () => void pickFavImport() },
          ]);
        }}
      >
        <Star size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.tasks.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "tasks" })}
      >
        <ListTodo size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.scraps.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "scraps" })}
      >
        <NotebookPen size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.accounts.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "accounts" })}
      >
        <KeyRound size={16} />
      </button>
      <button
        className="icon-button"
        title={ja.chat.open}
        onClick={() => {
          const tabs = useTabsStore.getState();
          const paneId = tabs.activePaneId;
          const s = useSettingsStore.getState();
          if (s.copilotCwdMode !== "target") {
            // 固定: アクティブフォルダに関係なく設定のフォルダ (空ならユーザーフォルダ) を対象にする
            if (s.copilotFixedDir) {
              tabs.openChatTab(paneId, s.copilotFixedDir);
            } else {
              void homeDir().then((home) =>
                useTabsStore.getState().openChatTab(paneId, home.replace(/[\\/]+$/, "")),
              );
            }
            return;
          }
          // 追従: チャットタブ上で押したら同じ対象フォルダ、ディレクトリタブならそのフォルダを対象にする
          tabs.openChatTab(paneId, tabs.activeTab(paneId).path);
        }}
      >
        <CopilotIcon size={16} />
      </button>
      <span className="spacer" />
      <button
        className="icon-button"
        title={settings.theme === "dark" ? "ライトテーマ" : "ダークテーマ"}
        onClick={() => {
          const theme = settings.theme === "dark" ? "light" : "dark";
          settings.update({ theme });
          applyTheme(theme);
        }}
      >
        {settings.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
      </button>
      <button
        className="icon-button"
        title={ja.settings.open}
        onClick={() => useUiStore.getState().openDialog({ kind: "settings" })}
      >
        <Settings size={16} />
      </button>
    </div>
  );
}
