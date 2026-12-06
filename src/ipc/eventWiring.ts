/**
 * Rust側 (Tauriイベント) → 各store への配線。
 *
 * Reactコンポーネントの useEffect ではなく、モジュール読み込み時に一度だけ購読する。
 * 理由: 開発中の HMR で store モジュール (や i18n など store が import しているもの) だけが
 * 差し替わると、新しい store インスタンスが作られる一方で、App の useEffect(..., []) は
 * 再実行されず、購読のクロージャが「古い store」を掴んだままになる。
 * その状態では Copilot の返答などが画面に出ている store に届かず、見かけ上「考え中のまま」止まる。
 *
 * このモジュール自身を HMR の境界 (self-accepting) にしておけば、依存する store が差し替わったとき
 * 旧購読を dispose で外し、新しい store に対して張り直せる。
 * リリースビルドでは import.meta.hot は undefined なので、単に起動時に一度購読するだけ。
 */
import { handleLaunchArgs } from "../actions/launchArgs";
import { ja } from "../i18n/ja";
import { snoozeReminder } from "../reminders/taskReminders";
import { useChatStore } from "../stores/chatStore";
import { useDirectoryStore } from "../stores/directoryStore";
import { useFileOpsStore } from "../stores/fileOpsStore";
import { useSearchStore } from "../stores/searchStore";
import {
  onCopilotCommands,
  onCopilotDone,
  onCopilotOutput,
  onCopilotStatus,
  onFileOpDone,
  onFileOpProgress,
  onFolderSizeProgress,
  onFsChanged,
  onOpenFolder,
  onReminderSnooze,
  onSearchDone,
  onSearchResult,
} from "./events";

function wire(): Promise<() => void> {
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
    onCopilotCommands((p) => useChatStore.getState().setCommands(p.chatId, p.commands)),
    onFsChanged((watchId) => {
      if (watchId.startsWith("watch-")) {
        void useDirectoryStore.getState().softReload(watchId.slice("watch-".length));
      }
    }),
    // 2つ目のインスタンスに渡された引数 (フォルダ → タブで開く / nexfold://tasks → タスク画面)
    onOpenFolder(handleLaunchArgs),
    onReminderSnooze(snoozeReminder),
    onFileOpDone((p) => {
      useFileOpsStore
        .getState()
        .finishOp(
          p.opId,
          p.canceled ? ja.fileOp.canceled : p.error ? ja.fileOp.error(p.error) : null,
        );
    }),
  ];
  return Promise.all(unlisteners).then((fns) => () => {
    for (const f of fns) f();
  });
}

const wired = wire();

if (import.meta.hot) {
  // 自分を境界にする (依存の store が変わっても、ここで止めて張り直す)
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    void wired.then((unlisten) => unlisten());
  });
}
