/**
 * タスクのリマインダー: 期限が今日 / 期限切れ (設定で明日も) のタスクを、設定した時刻に知らせる。
 *
 * - 見た目は設定 `taskReminderStyle` で選ぶ:
 *   popup = アプリ自前の小窓 (画面右下、テーマ色に揃う。Rust 側 reminder_popup.rs + ReminderPopup.tsx) /
 *   windows = Windows 標準のトースト (toast.rs。通知センターに残る)
 * - 判定は 30 秒ごと + ウィンドウのフォーカス復帰時。設定時刻を過ぎたら1回出し、
 *   `taskReminderRepeatMinutes` が 0 より大きければその間隔で繰り返す (起点は最後に出した日時 `taskReminderLastAt`)
 * - 設定時刻を過ぎてから起動したときは起動直後に出す (寝ていた PC を開けた朝など)
 * - 小窓は `taskReminderDismissSec` 秒で自動で消える (0 = 閉じるまで残る)
 * - 小窓の「あとで」は `reminder:snooze` イベントで戻ってきて、指定分後にもう一度出す
 * - Copilot がタスクを書き換えている可能性があるので、判定前に tasks.json を読み直す
 * - アプリが起動している間だけ動く (常駐サービスではない)
 */
import { ja } from "../i18n/ja";
import { showReminderPopup, showToast } from "../ipc/commands";
import { useSettingsStore } from "../stores/settingsStore";
import { useTaskStore, type TaskItem } from "../stores/taskStore";

/** 通知クリックで本アプリを起こす URL (Rust 側 toast.rs のプロトコル登録と対)。フロントは launchArgs.ts で受ける */
export const TASKS_LAUNCH_URL = "nexfold://tasks";

const CHECK_INTERVAL_MS = 30_000;

export type ReminderKind = "today" | "overdue" | "tomorrow";

/** 小窓に渡すタスク1件 */
export interface ReminderTask {
  title: string;
  due: string;
  kind: ReminderKind;
}

/** 小窓に渡す中身 (Rust 経由で window.__NEXFOLD_REMINDER__ に入る) */
export interface ReminderPayload {
  /** 今日 YYYY-MM-DD (期限の表示に使う) */
  date: string;
  /** 今日 → 期限切れ → 明日 の順 */
  tasks: ReminderTask[];
  /** 設定画面のテスト通知 */
  test?: boolean;
  /** 自動で消えるまでの秒数 (0 = 閉じるまで残す) */
  dismissSec: number;
}

/** ローカル日付の YYYY-MM-DD (toISOString は UTC になるので使わない) */
export function localDateStr(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 通知するタスクを期限で仕分ける */
export function classifyDue(tasks: TaskItem[], now: Date) {
  const today = localDateStr(now);
  const tomorrow = localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const overdue: TaskItem[] = [];
  const dueToday: TaskItem[] = [];
  const dueTomorrow: TaskItem[] = [];
  for (const t of tasks) {
    if (t.done || !t.due) continue;
    if (t.due < today) overdue.push(t);
    else if (t.due === today) dueToday.push(t);
    else if (t.due === tomorrow) dueTomorrow.push(t);
  }
  return { overdue, dueToday, dueTomorrow };
}

const nameOf = (t: TaskItem) => t.label || t.title;

/** 通知の中身。該当が無ければ null */
export function buildReminderPayload(
  tasks: TaskItem[],
  now: Date,
  includeTomorrow: boolean,
): ReminderPayload | null {
  const { overdue, dueToday, dueTomorrow } = classifyDue(tasks, now);
  const pick = (list: TaskItem[], kind: ReminderKind): ReminderTask[] =>
    list.map((t) => ({ title: nameOf(t), due: t.due, kind }));
  const items = [
    ...pick(dueToday, "today"),
    ...pick(overdue, "overdue"),
    ...(includeTomorrow ? pick(dueTomorrow, "tomorrow") : []),
  ];
  if (items.length === 0) return null;
  return {
    date: localDateStr(now),
    tasks: items,
    dismissSec: useSettingsStore.getState().taskReminderDismissSec,
  };
}

/** Windows トースト用: 「ラベル (n件): A、B、C ほかn件」の最大2行 */
export function buildReminderLines(payload: ReminderPayload): string[] {
  const label: Record<ReminderKind, (n: number) => string> = {
    today: ja.reminder.dueToday,
    overdue: ja.reminder.overdue,
    tomorrow: ja.reminder.dueTomorrow,
  };
  const lines: string[] = [];
  for (const kind of ["today", "overdue", "tomorrow"] as ReminderKind[]) {
    const list = payload.tasks.filter((t) => t.kind === kind);
    if (list.length === 0) continue;
    const names = list.slice(0, 3).map((t) => t.title);
    const more = list.length > 3 ? ja.reminder.more(list.length - 3) : "";
    lines.push(`${label[kind](list.length)}: ${names.join("、")}${more}`);
  }
  // ToastGeneric はタイトル + 2行まで。3種類あるときは後ろ2つを1行に詰める
  if (lines.length > 2) return [lines[0], `${lines[1]} / ${lines[2]}`];
  return lines;
}

async function sendReminder(payload: ReminderPayload) {
  if (useSettingsStore.getState().taskReminderStyle === "windows") {
    const lines = buildReminderLines(payload);
    await showToast({
      title: ja.reminder.title,
      lines: lines.length ? lines : [ja.reminder.testNothing],
      launch: TASKS_LAUNCH_URL,
      openLabel: ja.reminder.openTasks,
      dismissLabel: ja.reminder.dismiss,
      // 自動で消す設定なら通常のトースト (数秒で消える)、0 なら閉じるまで残るリマインダー型
      sticky: payload.dismissSec === 0,
    });
    return;
  }
  await showReminderPopup(payload);
}

/** 設定の "HH:MM" を今日のその時刻 (ms) にする。不正なら null */
function reminderTimeToday(time: string, now: Date): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mi).getTime();
}

/** tasks.json を読み直して、該当があれば通知する。通知したら true */
async function showReminderNow(): Promise<boolean> {
  const taskStore = useTaskStore.getState();
  if (!taskStore.loaded) return false;
  await taskStore.reload();
  const payload = buildReminderPayload(
    useTaskStore.getState().tasks,
    new Date(),
    useSettingsStore.getState().taskReminderTomorrow,
  );
  if (!payload) return false;
  await sendReminder(payload);
  return true;
}

let checking = false;

/** 今日の分をまだ出していなくて時刻を過ぎていれば通知する。出した後は繰り返し間隔ごとに再通知 */
export async function checkTaskReminders() {
  if (checking) return;
  const s = useSettingsStore.getState();
  if (!s.loaded || !s.taskReminderEnabled) return;
  const now = new Date();
  const at = reminderTimeToday(s.taskReminderTime, now);
  if (at == null || now.getTime() < at) return;
  const last = s.taskReminderLastAt ? new Date(s.taskReminderLastAt) : null;
  const lastValid = last != null && !Number.isNaN(last.getTime());
  const firedToday = lastValid && localDateStr(last) === localDateStr(now);
  if (firedToday) {
    const repeat = s.taskReminderRepeatMinutes;
    if (repeat <= 0 || now.getTime() - last.getTime() < repeat * 60_000) return;
  }
  if (!useTaskStore.getState().loaded) return;
  checking = true;
  try {
    // 該当タスクが無いときも「確認済み」の時刻を進めて、30秒ごとに読み直さない
    useSettingsStore.getState().update({ taskReminderLastAt: now.toISOString() });
    await showReminderNow();
  } catch {
    // 通知の失敗は致命的ではない (次の日にまた試す)
  } finally {
    checking = false;
  }
}

let snoozeTimer: ReturnType<typeof setTimeout> | null = null;

/** 小窓の「あとで」: 指定分後にもう一度 (その時点で残っている該当タスクだけ) */
export function snoozeReminder(minutes: number) {
  if (snoozeTimer) clearTimeout(snoozeTimer);
  const ms = Math.max(1, Math.min(24 * 60, minutes)) * 60_000;
  snoozeTimer = setTimeout(() => {
    snoozeTimer = null;
    void showReminderNow().catch(() => {});
  }, ms);
}

/** 設定画面の「テスト通知」: 今の該当タスクで通知を出す。該当が無くても小窓はその旨で出す */
export async function sendTestReminder(): Promise<void> {
  await useTaskStore.getState().reload();
  const now = new Date();
  const payload = buildReminderPayload(
    useTaskStore.getState().tasks,
    now,
    useSettingsStore.getState().taskReminderTomorrow,
  ) ?? {
    date: localDateStr(now),
    tasks: [],
    dismissSec: useSettingsStore.getState().taskReminderDismissSec,
  };
  await sendReminder({ ...payload, test: true });
}

let started = false;

/** アプリ起動時に一度だけ呼ぶ (設定・タスクの読み込み後) */
export function startTaskReminders() {
  if (started) return;
  started = true;
  void checkTaskReminders();
  window.setInterval(() => void checkTaskReminders(), CHECK_INTERVAL_MS);
  // スリープ復帰などでタイマーが飛んでいても、戻ってきた時点で確認する
  window.addEventListener("focus", () => void checkTaskReminders());
}
