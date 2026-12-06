/**
 * リマインダーの小窓の中身。別ウィンドウ (label "reminder") で、メインと同じバンドルを
 * `window.__NEXFOLD_REMINDER__` 付きで読み込んだときだけ描画される (main.tsx)。
 * テーマ・フォントは設定を読んでアプリと同じ CSS 変数に流すので、見た目が揃う。
 * 中身の高さを測って Rust (reminder_popup_resize) に伝え、窓を右下に合わせてもらう。
 */
import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatDueShort } from "../components/dialogs/DatePicker";
import { ja } from "../i18n/ja";
import { reminderPopupAction, reminderPopupResize } from "../ipc/commands";
import { useSettingsStore } from "../stores/settingsStore";
import { applyFont, applyTheme, loadUserThemes } from "../themes/applyTheme";
import type { ReminderKind, ReminderPayload } from "./taskReminders";

declare global {
  interface Window {
    __NEXFOLD_REMINDER__?: ReminderPayload;
  }
}

/** 一覧に出す最大件数 (それ以上は「ほか n 件」) */
const MAX_ROWS = 8;
const SNOOZE_MINUTES = 60;

const pillLabel = (kind: ReminderKind, due: string, today: string) => {
  if (kind === "today") return ja.tasks.today;
  if (kind === "tomorrow") return ja.tasks.tomorrow;
  return `${ja.reminder.overdueShort} ${formatDueShort(due, today)}`;
};

export function ReminderPopup({ payload }: { payload: ReminderPayload }) {
  const [ready, setReady] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  // 自動で消えるまでの残り (ms)。マウスが乗っている間は止める
  const dismissMs = Math.max(0, payload.dismissSec || 0) * 1000;
  const [remaining, setRemaining] = useState(dismissMs);
  const hoverRef = useRef(false);

  useEffect(() => {
    if (!ready || dismissMs <= 0) return;
    const tick = 100;
    const timer = window.setInterval(() => {
      if (hoverRef.current) return;
      setRemaining((r) => {
        const next = r - tick;
        if (next <= 0) {
          window.clearInterval(timer);
          void reminderPopupAction("close");
          return 0;
        }
        return next;
      });
    }, tick);
    return () => window.clearInterval(timer);
  }, [ready, dismissMs]);

  // テーマ・フォントをアプリと同じにする (設定を読むだけ。この窓からは書き込まない)
  useEffect(() => {
    document.documentElement.classList.add("reminder-mode");
    void (async () => {
      try {
        await useSettingsStore.getState().load();
        await loadUserThemes();
        const s = useSettingsStore.getState();
        applyTheme(s.theme);
        applyFont(s.fontFamily, s.fontSize);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  // 中身の高さに窓を合わせる (フォント読み込みなどで変わるので監視)
  useLayoutEffect(() => {
    if (!ready || !cardRef.current) return;
    const el = cardRef.current;
    const report = () => void reminderPopupResize(Math.ceil(el.getBoundingClientRect().height) + 24);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void reminderPopupAction("close");
      if (e.key === "Enter") void reminderPopupAction("open");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!ready) return null;

  const rows = payload.tasks.slice(0, MAX_ROWS);
  const rest = payload.tasks.length - rows.length;
  const d = new Date(payload.date + "T00:00:00");
  const dateLabel = `${d.getMonth() + 1}/${d.getDate()} (${ja.tasks.weekdays[d.getDay()]})`;

  return (
    <div className="reminder-pop">
      <div
        ref={cardRef}
        className="reminder-card"
        onClick={() => void reminderPopupAction("open")}
        onMouseEnter={() => (hoverRef.current = true)}
        onMouseLeave={() => (hoverRef.current = false)}
        title={ja.reminder.openTasks}
      >
        {/* 自動で消えるまでの残り時間バー (マウスが乗っている間は止まる) */}
        {dismissMs > 0 && (
          <div className="reminder-timer" style={{ width: `${(remaining / dismissMs) * 100}%` }} />
        )}
        <button
          className="icon-button reminder-close"
          title={ja.reminder.dismiss}
          onClick={(e) => {
            e.stopPropagation();
            void reminderPopupAction("close");
          }}
        >
          <X size={14} />
        </button>

        <div className="reminder-head">
          <img className="reminder-ghost" src="/nexfold.png" alt="" draggable={false} />
          <div className="reminder-head-text">
            <div className="reminder-title">{ja.reminder.title}</div>
            <div className="reminder-sub">
              {payload.test ? ja.reminder.testBadge : ja.reminder.subtitle(payload.tasks.length)}
              <span className="reminder-date">{dateLabel}</span>
            </div>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="reminder-empty">{ja.reminder.testNothing}</div>
        ) : (
          <ul className="reminder-list">
            {rows.map((t, i) => (
              <li key={i} className={`reminder-row ${t.kind}`}>
                <span className="reminder-dot" />
                <span className="reminder-name" title={t.title}>
                  {t.title}
                </span>
                <span className={`reminder-pill ${t.kind}`}>
                  {pillLabel(t.kind, t.due, payload.date)}
                </span>
              </li>
            ))}
            {rest > 0 && <li className="reminder-more">{ja.reminder.more(rest).trim()}</li>}
          </ul>
        )}

        <div className="reminder-actions">
          <button
            className="button secondary"
            onClick={(e) => {
              e.stopPropagation();
              void reminderPopupAction("snooze", SNOOZE_MINUTES);
            }}
          >
            {ja.reminder.snooze(SNOOZE_MINUTES)}
          </button>
          <button
            className="button primary"
            onClick={(e) => {
              e.stopPropagation();
              void reminderPopupAction("open");
            }}
          >
            {ja.reminder.openTasks}
          </button>
        </div>
      </div>
    </div>
  );
}
