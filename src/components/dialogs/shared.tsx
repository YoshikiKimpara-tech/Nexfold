import { ja } from "../../i18n/ja";
import { openPathShell, pathKind } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { isUrl } from "../../stores/tempPathsStore";

/** 文中の http(s) URL をブラウザで開くリンクにする (タイトルに雑に URL だけ書いたときなど)。
    末尾の句読点・閉じ括弧は URL に含めない */
const URL_RE = /https?:\/\/[^\s<>"'）」』】、。]+/g;
export function Linkify({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const url = m[0].replace(/[.,;:!?)]+$/, "");
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a
        key={start}
        className="task-link"
        href={url}
        title={url}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation(); // タイトルクリックのメモ開閉を起こさない
          void openPathShell(url).catch(() => {});
        }}
      >
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** パス/URLをそれぞれの方法で開く (フォルダ=タブ / ファイル=既定アプリ / URL=ブラウザ) */
export function openEntry(value: string, closeDialog: () => void) {
  if (isUrl(value)) {
    void openPathShell(value).catch(() => {});
    return;
  }
  void pathKind(value).then((kind) => {
    if (kind === "dir") {
      const tabs = useTabsStore.getState();
      tabs.openTab(tabs.activePaneId, value);
      closeDialog();
    } else if (kind === "file") {
      void openPathShell(value);
    } else {
      useFileOpsStore.getState().finishOp("", ja.tempPaths.missing(value));
    }
  });
}
