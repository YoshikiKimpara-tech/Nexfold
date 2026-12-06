/**
 * 起動引数 (`take_startup_dirs` / `app:open-folder` イベント) の処理。
 * - フォルダのパス → アクティブペインの新しいタブで開く (既定のフォルダーアプリ機能)
 * - `nexfold://tasks` → タスク画面を開く (トースト通知のクリック。reminders/taskReminders.ts)
 */
import { TASKS_LAUNCH_URL } from "../reminders/taskReminders";
import { useTabsStore } from "../stores/tabsStore";
import { useUiStore } from "../stores/uiStore";

export function handleLaunchArgs(args: string[]) {
  const tabs = useTabsStore.getState();
  for (const a of args) {
    if (/^nexfold:\/\//i.test(a)) {
      if (a.replace(/\/+$/, "").toLowerCase() === TASKS_LAUNCH_URL) {
        useUiStore.getState().openDialog({ kind: "tasks" });
      }
      continue;
    }
    tabs.openTab(tabs.activePaneId, a);
  }
}
