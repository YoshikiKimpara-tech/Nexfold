import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect } from "react";
import { transferItems } from "../actions/fileActions";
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

/** エクスプローラーなどOS側からのファイルドロップを受け付ける */
export function useOsDrop() {
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      const ui = useUiStore.getState();
      if (event.payload.type === "over") {
        ui.setOsDropDir(dropDirAtPoint(event.payload.position.x, event.payload.position.y));
      } else if (event.payload.type === "drop") {
        const dir = dropDirAtPoint(event.payload.position.x, event.payload.position.y);
        ui.setOsDropDir(null);
        if (dir && event.payload.paths.length > 0) {
          void transferItems(event.payload.paths, dir, "copy");
        }
      } else {
        ui.setOsDropDir(null);
      }
    });
    return () => {
      void unlisten.then((f) => f());
    };
  }, []);
}
