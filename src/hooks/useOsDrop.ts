import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useEffect } from "react";
import { installOsDropTarget } from "../ipc/commands";
import { transferItems } from "../actions/fileActions";
import { ja } from "../i18n/ja";
import { useSettingsStore } from "../stores/settingsStore";
import { useUiStore } from "../stores/uiStore";

/** 物理座標のドロップ位置から対象ディレクトリを求める */
function dropDirAtPoint(physX: number, physY: number): string | null {
  const x = physX / window.devicePixelRatio;
  const y = physY / window.devicePixelRatio;
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const row = el.closest<HTMLElement>('[data-is-dir="1"]');
  if (row?.dataset.path) return row.dataset.path;
  const list = el.closest<HTMLElement>("[data-dir]");
  return list?.dataset.dir ?? null;
}

interface DropPayload {
  paths: string[];
  x: number;
  y: number;
  /** Outlook等の仮想ファイルをTEMPへ取り出したもの (moveで回収する) */
  virtual: boolean;
}

/**
 * OS側からのドロップを受け付ける。
 * Rust側の自前IDropTarget (drop_target.rs) が emit するイベントを購読する。
 * エクスプローラー等の実ファイル (CF_HDROP) に加えて、Outlookのメール/添付のような
 * 仮想ファイルドラッグにも対応 (Rust側でTEMPに取り出したパスが届く)。
 */
export function useOsDrop() {
  useEffect(() => {
    // Chromiumの子ウィンドウはWebView生成後にできるため、マウント後に登録し直す
    void installOsDropTarget().catch(() => {});
    const subs: Promise<UnlistenFn>[] = [
      listen<{ x: number; y: number }>("os-drop:over", (e) => {
        useUiStore.getState().setOsDropDir(dropDirAtPoint(e.payload.x, e.payload.y));
      }),
      listen("os-drop:leave", () => {
        useUiStore.getState().setOsDropDir(null);
      }),
      listen<DropPayload>("os-drop:drop", (e) => {
        const { paths, x, y } = e.payload;
        const isVirtual = e.payload.virtual;
        const dir = dropDirAtPoint(x, y);
        useUiStore.getState().setOsDropDir(null);
        if (!dir || paths.length === 0) return;
        void (async () => {
          if (useSettingsStore.getState().confirmDrop) {
            const ok = await confirm(ja.dnd.confirmTransfer(paths.length, dir, "copy"), {
              title: ja.dnd.copyTitle,
            });
            if (!ok) return;
          }
          // 仮想ファイルはTEMPからの回収なので move (残骸を残さない)
          await transferItems(paths, dir, isVirtual ? "move" : "copy");
        })();
      }),
    ];
    return () => {
      for (const s of subs) void s.then((f) => f());
    };
  }, []);
}
