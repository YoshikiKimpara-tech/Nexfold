import { useEffect } from "react";
import {
  activeContext,
  copySelection,
  deleteSelection,
  newFolderInActiveDir,
  openBatchRename,
  pasteIntoActiveDir,
  renameSelected,
  undoLast,
} from "../actions/fileActions";
import { eventToChord, resolveKeymap, type ActionId } from "../keymap";
import { useDirectoryStore } from "../stores/directoryStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useUiStore } from "../stores/uiStore";

export function useKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      if (useUiStore.getState().dialog) return; // ダイアログ表示中は無効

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
        copy: () => copySelection("copy"),
        cut: () => copySelection("cut"),
        paste: () => void pasteIntoActiveDir(),
        delete: () => void deleteSelection(),
        rename: () => renameSelected(),
        newFolder: () => newFolderInActiveDir(),
        batchRename: () => openBatchRename(),
        undo: () => void undoLast(),
        preview: () => {
          if (!view || view.selection.size !== 1) return;
          const path = [...view.selection][0];
          const entry = view.entries.find((x) => x.path === path);
          if (!entry || entry.isDir) return;
          useUiStore.getState().openDialog({
            kind: "preview",
            path: entry.path,
            name: entry.name,
            ext: entry.ext,
            size: entry.size,
          });
        },
      };
      actions[action]?.();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
