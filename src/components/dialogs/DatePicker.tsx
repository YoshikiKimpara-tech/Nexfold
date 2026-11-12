import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import clsx from "clsx";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";

/** YYYY-MM-DD ⇄ ローカル日付。UTC ずれを避けるため Date.UTC / toISOString は使わない */
export function ymd(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
function parseYmd(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}
function addDays(d: Date, n: number): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

/** 欄に出す短い表記: 今年なら「11/12 (木)」、他の年なら「2027/1/5 (火)」 */
export function formatDueShort(s: string, today: string): string {
  const d = parseYmd(s);
  if (!d) return s;
  const wd = ja.tasks.weekdays[d.getDay()];
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === Number(today.slice(0, 4))
    ? `${md} (${wd})`
    : `${d.getFullYear()}/${md} (${wd})`;
}

/** 期限の入力欄。欄のどこを押してもカレンダーが開く (ネイティブの input[type=date] はアイコンだけが反応するので使わない)。
    値は YYYY-MM-DD か空文字 */
export function DatePicker({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const fieldRef = useRef<HTMLButtonElement | null>(null);
  const today = ymd(new Date());
  return (
    <>
      <button
        ref={fieldRef}
        type="button"
        className={clsx("date-field", value && "has-value", open && "open")}
        title={ja.tasks.dueLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <CalendarDays size={14} className="date-field-icon" />
        <span className="date-field-text">
          {value ? formatDueShort(value, today) : (placeholder ?? ja.tasks.dueNone)}
        </span>
        {value && (
          <span
            role="button"
            className="date-field-clear"
            title={ja.tasks.dueClear}
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
              setOpen(false);
            }}
          >
            <X size={12} />
          </span>
        )}
      </button>
      {open && fieldRef.current && (
        <CalendarPopover
          anchor={fieldRef.current}
          value={value}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function CalendarPopover({
  anchor,
  value,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  value: string;
  onPick: (v: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const todayDate = new Date();
  const today = ymd(todayDate);
  const selected = parseYmd(value);
  // キーボードで動かす注目日 (開いた時は選択日、無ければ今日)
  const [cursor, setCursor] = useState<Date>(() => selected ?? todayDate);
  const [view, setView] = useState(() => ({
    y: (selected ?? todayDate).getFullYear(),
    m: (selected ?? todayDate).getMonth(),
  }));

  useEffect(() => {
    ref.current?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      onClose();
    };
    // Esc はダイアログを閉じる window のリスナー (bubble) より先に capture で受け止める
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  const moveCursor = (n: number) => {
    const d = addDays(cursor, n);
    setCursor(d);
    setView({ y: d.getFullYear(), m: d.getMonth() });
  };
  const shiftMonth = (n: number) =>
    setView((v) => {
      const d = new Date(v.y, v.m + n, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") moveCursor(-1);
    else if (e.key === "ArrowRight") moveCursor(1);
    else if (e.key === "ArrowUp") moveCursor(-7);
    else if (e.key === "ArrowDown") moveCursor(7);
    else if (e.key === "PageUp") shiftMonth(-1);
    else if (e.key === "PageDown") shiftMonth(1);
    else if (e.key === "Enter" || e.key === " ") onPick(ymd(cursor));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // 表示月の 1 日が含まれる週の日曜から 6 週分 (42 マス) を並べる
  const first = new Date(view.y, view.m, 1);
  const start = addDays(first, -first.getDay());
  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) cells.push(addDays(start, i));
  const cursorStr = ymd(cursor);

  // 欄の下に出す。入りきらなければ上に
  const r = anchor.getBoundingClientRect();
  const popH = 330;
  const popW = 272;
  const below = r.bottom + 6 + popH <= window.innerHeight - 8;
  const left = Math.min(Math.max(8, r.left), window.innerWidth - popW - 8);
  const style: CSSProperties = {
    left,
    ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }),
  };
  const quick: { label: string; v: string }[] = [
    { label: ja.tasks.today, v: today },
    { label: ja.tasks.tomorrow, v: ymd(addDays(todayDate, 1)) },
    { label: ja.tasks.nextWeek, v: ymd(addDays(todayDate, 7)) },
  ];

  return (
    <div ref={ref} className="date-pop" style={style} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="date-pop-head">
        <button
          type="button"
          className="date-pop-nav"
          title={ja.tasks.prevMonth}
          onClick={() => shiftMonth(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="date-pop-month"
          title={ja.tasks.thisMonth}
          onClick={() => setView({ y: todayDate.getFullYear(), m: todayDate.getMonth() })}
        >
          <span className="date-pop-year">{view.y}</span>
          <span className="date-pop-mon">{ja.tasks.monthLabel(view.m + 1)}</span>
        </button>
        <button
          type="button"
          className="date-pop-nav"
          title={ja.tasks.nextMonth}
          onClick={() => shiftMonth(1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="date-pop-grid">
        {ja.tasks.weekdays.map((w, i) => (
          <div key={w} className={clsx("date-pop-wd", i === 0 && "sun", i === 6 && "sat")}>
            {w}
          </div>
        ))}
        {cells.map((d) => {
          const s = ymd(d);
          const wd = d.getDay();
          return (
            <button
              type="button"
              key={s}
              className={clsx(
                "date-pop-day",
                d.getMonth() !== view.m && "other",
                wd === 0 && "sun",
                wd === 6 && "sat",
                s === today && "today",
                s === value && "selected",
                s === cursorStr && "cursor",
              )}
              onClick={() => onPick(s)}
              onMouseEnter={() => setCursor(d)}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
      <div className="date-pop-quick">
        {quick.map((q) => (
          <button
            type="button"
            key={q.label}
            className={clsx("date-pop-chip", q.v === value && "selected")}
            onClick={() => onPick(q.v)}
          >
            {q.label}
          </button>
        ))}
        {value && (
          <button type="button" className="date-pop-chip clear" onClick={() => onPick("")}>
            {ja.tasks.dueClear}
          </button>
        )}
      </div>
    </div>
  );
}
