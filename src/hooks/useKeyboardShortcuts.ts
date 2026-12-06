import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import {
  activeContext,
  copySelection,
  deleteSelection,
  newFolderInActiveDir,
  openBatchRename,
  openPreview,
  pasteIntoActiveDir,
  renameSelected,
  undoLast,
} from "../actions/fileActions";
import { eventToChord, resolveKeymap, type ActionId } from "../keymap";
import { openEntry } from "../actions/fileActions";
import { useDirectoryStore, visibleSorted } from "../stores/directoryStore";
import { useSearchStore } from "../stores/searchStore";
import { useSettingsStore } from "../stores/settingsStore";
import { visiblePaneIds } from "../stores/tabsStore";
import { useUiStore } from "../stores/uiStore";

export function useKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Alt+Enter = ウィンドウの最大化 ⇔ 元のサイズ (ダイアログ表示中や入力中でも効く)
      if (e.key === "Enter" && e.altKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        void getCurrentWindow().toggleMaximize().catch(() => {});
        return;
      }

      const ui = useUiStore.getState();
      if (ui.dialog || ui.confirm) return; // ダイアログ/確認表示中は無効
      if (useSearchStore.getState().open) return; // 検索結果表示中はそちらのキー操作を優先

      const keymapEarly = resolveKeymap(useSettingsStore.getState().keymapOverrides);
      // コマンドパレットはパス入力中などINPUTにフォーカスがあっても開けるようにする
      if (keymapEarly.get(eventToChord(e)) === "palette") {
        e.preventDefault();
        useUiStore.getState().openDialog({ kind: "palette" });
        return;
      }

      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") {
        const isFilterInput =
          target instanceof HTMLInputElement && target.dataset.filterTab != null;
        // 空のフィルタ入力欄はショートカットを妨げない
        // (CapsLock等のIME切替でフォーカスだけ移った状態でも Delete や Ctrl+Shift+N が効くように)
        const emptyFilterInput = isFilterInput && target.value === "";
        // 絞り込み中でも ↑↓/Enter は一覧の選択移動・オープンとして扱う
        // (初回の1打が無視されないように、入力中でも素通しする)
        const listNavKey =
          isFilterInput && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Enter");
        if (!emptyFilterInput && !listNavKey) return;
      }

      // インクリメンタルフィルタ中: Esc=解除 / Backspace=1文字削除
      const filterCtx = activeContext();
      const filter = filterCtx.view?.filter ?? "";
      if (filter && e.key === "Escape") {
        e.preventDefault();
        useDirectoryStore.getState().setFilter(filterCtx.tab.id, "");
        return;
      }
      if (filter && e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        useDirectoryStore.getState().setFilter(filterCtx.tab.id, filter.slice(0, -1));
        return;
      }

      // Backspace = 履歴を戻る(なければ親へ)。Shift+Backspace = 常に親フォルダへ
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const ctx = activeContext();
        if (e.shiftKey) ctx.tabs.goUp(ctx.paneId);
        else if (ctx.tab.historyIndex > 0) ctx.tabs.goBack(ctx.paneId);
        else ctx.tabs.goUp(ctx.paneId);
        return;
      }

      // Ctrl+↑ / Ctrl+↓ = 一番上 / 一番下の項目へジャンプ
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && e.ctrlKey && !e.altKey) {
        const ctx = activeContext();
        const v = ctx.view;
        if (!v) return;
        const sorted = visibleSorted(v);
        if (sorted.length === 0) return;
        e.preventDefault();
        const next = e.key === "ArrowUp" ? 0 : sorted.length - 1;
        const dirStore = useDirectoryStore.getState();
        dirStore.setSelection(ctx.tab.id, new Set([sorted[next].path]), next, next);
        dirStore.requestScroll(ctx.tab.id, next);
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
        const sorted = visibleSorted(v);
        if (sorted.length === 0) return;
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

      const action = keymapEarly.get(eventToChord(e));
      // チャットなどでテキストを選択中のCtrl+Cは、ファイルコピーではなく
      // 通常のテキストコピーとしてWebViewに任せる
      if (action === "copy") {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
      }
      if (!action) {
        // どのショートカットでもない文字キー (IME中は "Process") → フィルタ入力欄へフォーカスを移す。
        // preventDefaultせず、このキー入力自体が入力欄に流れる (日本語IMEも1文字目から効く)。
        // CapsLock・半角/全角などIME切替キーでもフォーカスを移し、入力前に日本語/英語を切り替えられるようにする
        const IME_SWITCH_KEYS = [
          "Process",
          "CapsLock",
          "ZenkakuHankaku",
          "KanaMode",
          "Alphanumeric",
          "Romaji",
          "HiraganaKatakana",
          "Hiragana",
          "Katakana",
          "Eisu",
          "KanjiMode",
          "Convert",
          "NonConvert",
        ];
        const printable =
          (e.key.length === 1 && e.key !== " ") || IME_SWITCH_KEYS.includes(e.key);
        if (printable && !e.ctrlKey && !e.altKey && !e.metaKey) {
          const ctx = activeContext();
          if (ctx.view?.path && !ctx.view.loading) {
            document
              .querySelector<HTMLInputElement>(`input[data-filter-tab="${ctx.tab.id}"]`)
              ?.focus();
          }
        }
        return;
      }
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
          // 表示中のペインを順に巡回 (2分割は左右、4分割は 左上 → 右上 → 左下 → 右下)
          const visible = visiblePaneIds(useSettingsStore.getState().layout);
          if (visible.length < 2) return;
          const idx = visible.indexOf(paneId);
          tabs.setActivePane(visible[(idx + 1) % visible.length]);
        },
        selectAll: () => {
          if (view) {
            // フィルタ中は絞り込まれた項目だけを全選択する
            useDirectoryStore
              .getState()
              .setSelection(tab.id, new Set(visibleSorted(view).map((x) => x.path)));
          }
        },
        copy: () => copySelection("copy"),
        cut: () => copySelection("cut"),
        paste: () => void pasteIntoActiveDir(),
        delete: () => void deleteSelection(),
        rename: () => renameSelected(),
        // Ctrl+Shift+N は迷わず即フォルダー作成。種別選択は Ctrl+Alt+N のダイアログで
        newFolder: () => newFolderInActiveDir(),
        newItem: () => useUiStore.getState().openDialog({ kind: "newItem" }),
        batchRename: () => openBatchRename(),
        undo: () => void undoLast(),
        preview: () => {
          if (!view || view.selection.size !== 1) return;
          const path = [...view.selection][0];
          const entry = view.entries.find((x) => x.path === path);
          if (!entry || entry.isDir) return;
          openPreview(paneId, entry);
        },
      };
      actions[action]?.();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
