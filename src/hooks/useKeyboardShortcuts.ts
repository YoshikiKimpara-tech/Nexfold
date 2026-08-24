import { confirm } from "@tauri-apps/plugin-dialog";
import { useEffect } from "react";
import { ja } from "../i18n/ja";
import {
  copyItems,
  deleteToTrash,
  existsConflicts,
  moveItems,
} from "../ipc/commands";
import { eventToChord, resolveKeymap, type ActionId } from "../keymap";
import { useDirectoryStore } from "../stores/directoryStore";
import { useFileOpsStore } from "../stores/fileOpsStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";

function activeContext() {
  const tabs = useTabsStore.getState();
  const paneId = tabs.activePaneId;
  const tab = tabs.activeTab(paneId);
  const view = useDirectoryStore.getState().views[tab.id];
  return { tabs, paneId, tab, view };
}

export async function pasteIntoActiveDir() {
  const { view } = activeContext();
  const clipboard = useFileOpsStore.getState().clipboard;
  if (!view || !clipboard || clipboard.paths.length === 0) return;

  const destDir = view.path;
  const conflicts = await existsConflicts(clipboard.paths, destDir);
  let overwrite = false;
  if (conflicts.length > 0) {
    overwrite = await confirm(
      `${ja.dialogs.conflictBody(conflicts)}\n${ja.dialogs.overwrite}しますか?(いいえ = ${ja.dialogs.skip})`,
      { title: ja.dialogs.conflictTitle },
    );
  }
  const opId = crypto.randomUUID();
  try {
    if (clipboard.mode === "cut") {
      await moveItems(opId, clipboard.paths, destDir, overwrite);
      useFileOpsStore.getState().setClipboard(null);
      // 移動元のビューも更新する
      const sourceDirs = new Set(
        clipboard.paths.map((p) => p.slice(0, p.lastIndexOf("\\")) || p),
      );
      for (const dir of sourceDirs) useDirectoryStore.getState().reloadByPath(dir);
    } else {
      await copyItems(opId, clipboard.paths, destDir, overwrite);
    }
  } finally {
    useDirectoryStore.getState().reloadByPath(destDir);
  }
}

export async function deleteSelection() {
  const { view } = activeContext();
  if (!view || view.selection.size === 0) return;
  const paths = [...view.selection];
  const ok = await confirm(ja.dialogs.confirmDelete(paths.length), {
    title: ja.dialogs.confirmDeleteTitle,
  });
  if (!ok) return;
  await deleteToTrash(paths);
  useDirectoryStore.getState().reloadByPath(view.path);
}

export function useKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;

      const keymap = resolveKeymap(useSettingsStore.getState().keymapOverrides);
      const action = keymap.get(eventToChord(e));
      if (!action) return;
      e.preventDefault();

      const { tabs, paneId, tab, view } = activeContext();
      const actions: Partial<Record<ActionId, () => void>> = {
        back: () => tabs.goBack(paneId),
        forward: () => tabs.goForward(paneId),
        up: () => tabs.goUp(paneId),
        refresh: () => tabs.refresh(paneId),
        newTab: () => tabs.openTab(paneId, tab.path),
        closeTab: () => tabs.closeTab(paneId, tab.id),
        switchPane: () => {
          if (useSettingsStore.getState().layout === "dual") {
            tabs.setActivePane(paneId === "left" ? "right" : "left");
          }
        },
        selectAll: () => {
          if (view) {
            useDirectoryStore
              .getState()
              .setSelection(tab.id, new Set(view.entries.map((x) => x.path)));
          }
        },
        copy: () => {
          if (view && view.selection.size > 0) {
            useFileOpsStore.getState().setClipboard({ paths: [...view.selection], mode: "copy" });
          }
        },
        cut: () => {
          if (view && view.selection.size > 0) {
            useFileOpsStore.getState().setClipboard({ paths: [...view.selection], mode: "cut" });
          }
        },
        paste: () => void pasteIntoActiveDir(),
        delete: () => void deleteSelection(),
      };
      actions[action]?.();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
