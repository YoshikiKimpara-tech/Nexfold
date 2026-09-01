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
import { openEntry } from "../actions/fileActions";
import { sortEntries, useDirectoryStore } from "../stores/directoryStore";
import { useSearchStore } from "../stores/searchStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useUiStore } from "../stores/uiStore";

export function useKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      const ui = useUiStore.getState();
      if (ui.dialog || ui.confirm) return; // ダイアログ/確認表示中は無効
      if (useSearchStore.getState().open) return; // 検索結果表示中はそちらのキー操作を優先

      // Backspace = 履歴を戻る(なければ親へ)。Shift+Backspace = 常に親フォルダへ
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const ctx = activeContext();
        if (e.shiftKey) ctx.tabs.goUp(ctx.paneId);
        else if (ctx.tab.historyIndex > 0) ctx.tabs.goBack(ctx.paneId);
        else ctx.tabs.goUp(ctx.paneId);
        return;
      }

      // 上下キーでファイル選択を移動 (Shiftで範囲拡張、Enterで開く)
      if (
        (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Enter") &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const ctx = activeContext();
        const v = ctx.view;
        if (!v || v.entries.length === 0) return;
        const sorted = sortEntries(v.entries, v.sortKey, v.sortAsc, v.folderSizes);
        const dirStore = useDirectoryStore.getState();
        if (e.key === "Enter") {
          if (v.focusIndex != null && sorted[v.focusIndex]) {
            e.preventDefault();
            openEntry(ctx.paneId, sorted[v.focusIndex]);
          }
          return;
        }
        e.preventDefault();
        const step = e.key === "ArrowUp" ? -1 : 1;
        const current = v.focusIndex ?? v.anchorIndex ?? (step === 1 ? -1 : sorted.length);
        const next = Math.min(sorted.length - 1, Math.max(0, current + step));
        if (e.shiftKey && v.anchorIndex != null) {
          const [from, to] = [Math.min(v.anchorIndex, next), Math.max(v.anchorIndex, next)];
          dirStore.setSelection(
            ctx.tab.id,
            new Set(sorted.slice(from, to + 1).map((x) => x.path)),
            v.anchorIndex,
            next,
          );
        } else {
          dirStore.setSelection(ctx.tab.id, new Set([sorted[next].path]), next, next);
        }
        dirStore.requestScroll(ctx.tab.id, next);
        return;
      }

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
        newTab: () => tabs.openTab(paneId, ""), // まっさらなタブを開く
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
