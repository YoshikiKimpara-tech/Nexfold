import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  Globe,
  Pencil,
  SquareArrowOutUpRight,
  StickyNote,
  Trash2,
} from "lucide-react";
import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell, pathKind, setClipboardText } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { sortTasks, useTaskStore, type TaskItem } from "../../stores/taskStore";
import { useTabsStore } from "../../stores/tabsStore";
import {
  isUrl,
  useTempPathsStore,
  type TempEntry,
  type TempGroup,
} from "../../stores/tempPathsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";
import { DatePicker, formatDueShort } from "./DatePicker";

/** ローカル日付の YYYY-MM-DD (期限比較用。UTCずれを避けるため toISOString は使わない) */
function todayStr(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 文中の http(s) URL をブラウザで開くリンクにする (タイトルに雑に URL だけ書いたときなど)。
    末尾の句読点・閉じ括弧は URL に含めない */
const URL_RE = /https?:\/\/[^\s<>"'）」』】、。]+/g;
function Linkify({ text }: { text: string }) {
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

/** タスク1件の編集フォーム (タイトル / 期限 / メモ)。Enter で保存 (メモは Ctrl+Enter)、Esc でやめる */
function TaskEditor({ task, onDone }: { task: TaskItem; onDone: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note);
  const [due, setDue] = useState(task.due);
  const [label, setLabel] = useState(task.label ?? "");
  const titleRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    titleRef.current?.focus();
    titleRef.current?.select();
  }, []);
  const save = () => {
    if (!title.trim()) return;
    useTaskStore.getState().update(task.id, title, note, due, label);
    onDone();
  };
  // Esc はダイアログを閉じる window のリスナーより先に受けて、編集の取りやめに使う
  const onKey = (e: React.KeyboardEvent, enterSaves: boolean) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      onDone();
    } else if (e.key === "Enter" && (enterSaves || e.ctrlKey)) {
      e.preventDefault();
      save();
    }
  };
  return (
    <div className="task-item editing">
      <div className="task-edit-row">
        <input
          ref={titleRef}
          value={title}
          placeholder={ja.tasks.titlePlaceholder}
          spellCheck={false}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => onKey(e, true)}
        />
        <DatePicker value={due} onChange={setDue} />
      </div>
      <input
        value={label}
        placeholder={ja.tasks.labelPlaceholder}
        spellCheck={false}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => onKey(e, true)}
      />
      <textarea
        className="task-input"
        value={note}
        placeholder={ja.tasks.editNotePlaceholder}
        spellCheck={false}
        rows={Math.min(8, Math.max(2, note.split("\n").length))}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => onKey(e, false)}
      />
      <div className="task-edit-actions">
        <span className="task-edit-hint">{ja.tasks.editHint}</span>
        <button className="button secondary" onClick={onDone}>
          {ja.tasks.cancel}
        </button>
        <button className="button primary" disabled={!title.trim()} onClick={save}>
          {ja.tasks.save}
        </button>
      </div>
    </div>
  );
}

/** 完了のお祝い: クラッカーのように紙吹雪が弾ける (CSSアニメーション。向き・距離・色・形は毎回ランダム) */
const CONFETTI_COLORS = ["#f94144", "#f3722c", "#f9c74f", "#90be6d", "#43aa8b", "#577590", "#f72585"];
function Confetti({ origin }: { origin: { x: number; y: number } }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => {
        // 右上〜左上に扇状に飛ばす (画面座標なので上は負)
        const angle = ((-170 + Math.random() * 160) * Math.PI) / 180;
        const dist = 70 + Math.random() * 130;
        return {
          i,
          dx: Math.cos(angle) * dist,
          dy: Math.sin(angle) * dist,
          rot: (Math.random() - 0.5) * 900,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          round: i % 4 === 0,
          delay: Math.random() * 80,
        };
      }),
    [],
  );
  return (
    <div className="task-confetti" style={{ left: origin.x, top: origin.y }} aria-hidden>
      {pieces.map((p) => (
        <span
          key={p.i}
          className={clsx("task-confetti-piece", p.round && "round")}
          style={
            {
              "--dx": `${p.dx}px`,
              "--dy": `${p.dy}px`,
              "--rot": `${p.rot}deg`,
              background: p.color,
              animationDelay: `${p.delay}ms`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** 完了ボタンを押してから一覧から消えるまでの演出時間 (ms): 紙吹雪 → カードが縮んで消える */
const CELEBRATE_BURST_MS = 950;
const CELEBRATE_COLLAPSE_MS = 300;

function TasksColumn() {
  const tasks = useTaskStore((s) => s.tasks);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  /** メモを開いているタスクのid */
  const [openNotes, setOpenNotes] = useState<Set<string>>(() => new Set());
  /** 編集中のタスクのid (一度に1件) */
  const [editingId, setEditingId] = useState<string | null>(null);
  /** 完了済みを一覧の下に出すか (既定は隠す) */
  const [showDone, setShowDone] = useState(false);
  /** 完了のお祝い中のタスク (burst=紙吹雪 / collapse=縮んで消える)。終わったら done にする。
      origin は紙吹雪の発射点 (完了ボタンの右端、画面座標) */
  const [celebrating, setCelebrating] = useState<{
    id: string;
    phase: "burst" | "collapse";
    origin: { x: number; y: number };
  } | null>(null);
  const today = todayStr();
  const complete = (id: string, button: HTMLElement) => {
    if (celebrating) return;
    const r = button.getBoundingClientRect();
    const origin = { x: r.right, y: r.top + r.height / 2 };
    setCelebrating({ id, phase: "burst", origin });
    window.setTimeout(() => setCelebrating({ id, phase: "collapse", origin }), CELEBRATE_BURST_MS);
    window.setTimeout(() => {
      const t = useTaskStore.getState().tasks.find((x) => x.id === id);
      if (t && !t.done) useTaskStore.getState().toggle(id);
      setCelebrating(null);
    }, CELEBRATE_BURST_MS + CELEBRATE_COLLAPSE_MS);
  };
  const activeTasks = sortTasks(tasks.filter((t) => !t.done));
  const doneTasks = sortTasks(tasks.filter((t) => t.done));
  const listed = showDone ? [...activeTasks, ...doneTasks] : activeTasks;
  const add = () => {
    if (!title.trim()) return;
    useTaskStore.getState().add(title, note, due);
    setTitle("");
    setNote("");
    setDue("");
  };
  const toggleNote = (id: string) =>
    setOpenNotes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="tasks-col">
      <div className="tasks-col-title">{ja.tasks.title}</div>
      {/* 紙吹雪はスクロール領域に切られないよう、画面座標の固定位置に一覧の外から描く */}
      {celebrating?.phase === "burst" && <Confetti origin={celebrating.origin} />}
      {tasks.length === 0 ? (
        <div className="cleanup-hint tasks-col-body">{ja.tasks.empty}</div>
      ) : (
        <div className="cleanup-list tasks-col-body">
          {activeTasks.length === 0 && <div className="cleanup-hint">{ja.tasks.allDone}</div>}
          {listed.map((t) => {
            const hasNote = !!t.note;
            const open = hasNote && openNotes.has(t.id);
            const celeb = celebrating?.id === t.id ? celebrating.phase : null;
            if (editingId === t.id) {
              return (
                <div key={t.id} className="task-slot">
                  <TaskEditor task={t} onDone={() => setEditingId(null)} />
                </div>
              );
            }
            return (
            <div key={t.id} className={clsx("task-slot", celeb === "collapse" && "collapsing")}>
            <div
              className={clsx("task-item", open && "open", t.done && "done", celeb && "celebrating")}
            >
            <div className="cleanup-row task-row">
              {t.done ? (
                <input
                  type="checkbox"
                  checked
                  title={ja.tasks.undo}
                  onChange={() => useTaskStore.getState().toggle(t.id)}
                />
              ) : (
                <button
                  className="task-complete-btn"
                  title={ja.tasks.completeTitle}
                  onClick={(ev) => complete(t.id, ev.currentTarget)}
                >
                  <Check size={12} strokeWidth={3} />
                  {ja.tasks.complete}
                </button>
              )}
              {/* メモ付きはタイトルをクリックで開閉 (一覧にはタイトルだけ出す)。
                  文字をドラッグして範囲選択した直後のクリックでは開閉しない (選択→Ctrl+Cでコピーできるように) */}
              <span
                className={clsx("label task-title", t.done && "task-done", hasNote && "has-note")}
                title={hasNote ? (open ? ja.tasks.hideNote : ja.tasks.showNote) : t.title}
                onClick={
                  hasNote
                    ? () => {
                        if (window.getSelection()?.toString()) return;
                        toggleNote(t.id);
                      }
                    : undefined
                }
              >
                {hasNote &&
                  (open ? (
                    <ChevronDown size={13} className="task-note-chevron" />
                  ) : (
                    <ChevronRight size={13} className="task-note-chevron" />
                  ))}
                {/* 別名があれば別名を主に (タイトルが URL ならリンクに)、タイトルは小さく添える */}
                {t.label ? (
                  <>
                    <span className="task-title-text">
                      {isUrl(t.title) ? (
                        <a
                          className="task-link"
                          href={t.title}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void openPathShell(t.title).catch(() => {});
                          }}
                        >
                          {t.label}
                        </a>
                      ) : (
                        t.label
                      )}
                    </span>
                    <span className="task-title-sub" title={t.title}>
                      {t.title}
                    </span>
                  </>
                ) : (
                  <span className="task-title-text">
                    <Linkify text={t.title} />
                  </span>
                )}
              </span>
              {t.due && (
                <span
                  className={
                    t.done
                      ? "task-due"
                      : t.due < today
                        ? "task-due overdue"
                        : t.due === today
                          ? "task-due today"
                          : "task-due"
                  }
                >
                  {t.due === today && !t.done ? ja.tasks.today : formatDueShort(t.due, today)}
                </span>
              )}
              <button
                className="icon-button"
                title={ja.tasks.edit}
                onClick={() => setEditingId(t.id)}
              >
                <Pencil size={14} />
              </button>
              <button
                className="icon-button"
                title={ja.tasks.remove}
                onClick={() => useTaskStore.getState().remove(t.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {open && (
              <div className="task-note">
                <Linkify text={t.note} />
              </div>
            )}
            </div>
            </div>
            );
          })}
          <div className="tasks-copy-hint">
            {ja.tasks.copyHint}
            {doneTasks.length > 0 && (
              <button className="link-button" onClick={() => setShowDone((v) => !v)}>
                {showDone ? ja.tasks.hideDone(doneTasks.length) : ja.tasks.showDone(doneTasks.length)}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="field">
        {ja.tasks.add}
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={title}
            placeholder={ja.tasks.titlePlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
            }}
          />
          <DatePicker value={due} onChange={setDue} />
          <button className="button primary" disabled={!title.trim()} onClick={add}>
            {ja.tasks.addButton}
          </button>
        </div>
        {/* メモ・詳細 (任意、複数行)。Ctrl+Enterで追加 */}
        <textarea
          className="task-input"
          value={note}
          placeholder={ja.tasks.notePlaceholder}
          spellCheck={false}
          rows={Math.min(8, Math.max(2, note.split("\n").length))}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.ctrlKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
        />
      </div>
    </div>
  );
}

/** パス/URLをそれぞれの方法で開く (フォルダ=タブ / ファイル=既定アプリ / URL=ブラウザ) */
function openEntry(value: string, closeDialog: () => void) {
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

/** 作業セット1件の編集フォーム (別名 / パス・URL / メモ)。Enter で保存 (メモは Ctrl+Enter)、Esc でやめる */
function TempEntryEditor({
  groupId,
  entry,
  onDone,
}: {
  groupId: string;
  entry: TempEntry;
  onDone: () => void;
}) {
  const [label, setLabel] = useState(entry.label ?? "");
  const [value, setValue] = useState(entry.value);
  const [note, setNote] = useState(entry.note ?? "");
  const labelRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    labelRef.current?.focus();
    labelRef.current?.select();
  }, []);
  const save = () => {
    if (!value.trim()) return;
    useTempPathsStore.getState().updateEntry(groupId, entry.id, { value, label, note });
    onDone();
  };
  // Esc はダイアログを閉じる window のリスナーより先に受けて、編集の取りやめに使う
  const onKey = (e: React.KeyboardEvent, enterSaves: boolean) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      onDone();
    } else if (e.key === "Enter" && (enterSaves || e.ctrlKey)) {
      e.preventDefault();
      save();
    }
  };
  return (
    <div className="temp-entry-editing">
      <input
        ref={labelRef}
        value={label}
        placeholder={ja.tempPaths.labelPlaceholder}
        spellCheck={false}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => onKey(e, true)}
      />
      <input
        value={value}
        placeholder={ja.tempPaths.valuePlaceholder}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => onKey(e, true)}
      />
      <textarea
        className="task-input"
        value={note}
        placeholder={ja.tempPaths.notePlaceholder}
        rows={3}
        spellCheck={false}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => onKey(e, false)}
      />
      <div className="task-edit-actions">
        <span className="task-edit-hint">{ja.tempPaths.editHint}</span>
        <button className="button secondary" onClick={onDone}>
          {ja.tempPaths.cancel}
        </button>
        <button className="button primary" disabled={!value.trim()} onClick={save}>
          {ja.tempPaths.save}
        </button>
      </div>
    </div>
  );
}

/** メモの小さなポップアップ。ボタンの下 (入らなければ上) に固定表示し、外側クリック / Esc で閉じる */
function TempNotePopover({
  anchor,
  note,
  onClose,
  onEdit,
}: {
  anchor: HTMLElement;
  note: string;
  onClose: () => void;
  onEdit: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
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

  const r = anchor.getBoundingClientRect();
  const maxH = 260;
  const below = r.bottom + 4 + maxH <= window.innerHeight - 8;
  const style: CSSProperties = {
    right: Math.max(8, window.innerWidth - r.right),
    ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }),
  };
  return (
    <div ref={ref} className="temp-note-pop" style={style}>
      <div className="temp-note-text">{note}</div>
      <div className="temp-note-actions">
        <button
          className="icon-button"
          title={ja.tempPaths.noteCopy}
          onClick={() => {
            void setClipboardText(note);
            useFileOpsStore.getState().finishOp("", ja.tempPaths.noteCopied);
          }}
        >
          <Copy size={14} />
        </button>
        <button className="icon-button" title={ja.tempPaths.edit} onClick={onEdit}>
          <Pencil size={14} />
        </button>
      </div>
    </div>
  );
}

function TempGroupBlock({ group }: { group: TempGroup }) {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [value, setValue] = useState("");
  // 別名・メモを編集中の項目 (一度に1件)
  const [editingId, setEditingId] = useState<string | null>(null);
  // メモのポップアップを開いている項目とそのボタン (位置決めに使う)
  const [notePop, setNotePop] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const closeNotePop = useCallback(() => setNotePop(null), []);
  const startEdit = (id: string) => {
    setNotePop(null);
    setEditingId(id);
  };

  const add = () => {
    if (!value.trim()) return;
    useTempPathsStore.getState().addEntry(group.id, value);
    setValue("");
  };

  const removeGroup = () => {
    if (group.entries.length === 0) {
      useTempPathsStore.getState().removeGroup(group.id);
      return;
    }
    void appConfirm(ja.tempPaths.removeGroupConfirm(group.name, group.entries.length), {
      danger: true,
    }).then((ok) => {
      if (ok) useTempPathsStore.getState().removeGroup(group.id);
    });
  };

  const collapsed = !!group.collapsed;

  return (
    <div className="temp-group">
      <div
        className="temp-group-header clickable"
        onClick={() => useTempPathsStore.getState().toggleGroup(group.id)}
      >
        {collapsed ? (
          <ChevronRight size={14} color="var(--color-text-muted)" />
        ) : (
          <ChevronDown size={14} color="var(--color-text-muted)" />
        )}
        <span className="label" title={group.name}>
          {group.name}
        </span>
        <span className="sub">{group.entries.length} 件</span>
        <button
          className="icon-button"
          title={ja.tempPaths.removeGroup}
          onClick={(e) => {
            e.stopPropagation();
            removeGroup();
          }}
        >
          <Trash2 size={14} />
        </button>
      </div>

      {collapsed ? null : (
        <>
          {group.entries.length === 0 && (
            <div className="temp-group-empty">{ja.tempPaths.emptyGroup}</div>
          )}
          {group.entries.map((e) =>
            editingId === e.id ? (
              <TempEntryEditor
                key={e.id}
                groupId={group.id}
                entry={e}
                onDone={() => setEditingId(null)}
              />
            ) : (
        <div key={e.id} className="cleanup-row temp-path-row">
          {isUrl(e.value) ? (
            <Globe size={13} color="var(--color-text-muted)" />
          ) : (
            <Folder size={13} color="var(--color-text-muted)" />
          )}
          <span
            className="label temp-path-path"
            title={e.label ? `${e.label}\n${e.value}` : e.value}
          >
            {e.label ? (
              <>
                <span className="temp-path-label">{e.label}</span>
                <span className="temp-path-sub">{e.value}</span>
              </>
            ) : (
              e.value
            )}
          </span>
          <button
            className={clsx("icon-button", e.note && "active")}
            title={e.note ? ja.tempPaths.note : ja.tempPaths.noteEmpty}
            onClick={(ev) => {
              if (!e.note) {
                startEdit(e.id);
                return;
              }
              const anchor = ev.currentTarget;
              setNotePop((cur) => (cur?.id === e.id ? null : { id: e.id, anchor }));
            }}
          >
            <StickyNote size={14} />
          </button>
          {notePop?.id === e.id && e.note && (
            <TempNotePopover
              anchor={notePop.anchor}
              note={e.note}
              onClose={closeNotePop}
              onEdit={() => startEdit(e.id)}
            />
          )}
          <button
            className="icon-button"
            title={ja.tempPaths.open}
            onClick={() => openEntry(e.value, closeDialog)}
          >
            <SquareArrowOutUpRight size={14} />
          </button>
          <button
            className="icon-button"
            title={ja.tempPaths.copy}
            onClick={() => {
              void setClipboardText(e.value);
              useFileOpsStore.getState().finishOp("", ja.tempPaths.copied);
            }}
          >
            <Copy size={14} />
          </button>
          <button
            className="icon-button"
            title={ja.tempPaths.edit}
            onClick={() => startEdit(e.id)}
          >
            <Pencil size={14} />
          </button>
          <button
            className="icon-button"
            title={ja.tempPaths.remove}
            onClick={() => useTempPathsStore.getState().removeEntry(group.id, e.id)}
          >
            <Trash2 size={14} />
          </button>
        </div>
            ),
          )}

          <div className="temp-group-add">
            <input
              value={value}
              placeholder={ja.tempPaths.entryPlaceholder}
              spellCheck={false}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
              }}
            />
            <button
              className="icon-button"
              title={ja.tempPaths.useCurrent}
              onClick={() => {
                const tabs = useTabsStore.getState();
                const active = tabs.activeTab(tabs.activePaneId);
                if (active.path) setValue(active.path);
              }}
            >
              <FolderInput size={15} />
            </button>
            <button className="button primary" disabled={!value.trim()} onClick={add}>
              {ja.tempPaths.addButton}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TempPathsColumn() {
  const groups = useTempPathsStore((s) => s.groups);
  const [name, setName] = useState("");

  const addGroup = () => {
    if (!name.trim()) return;
    useTempPathsStore.getState().addGroup(name);
    setName("");
  };

  return (
    <div className="tasks-col">
      <div className="tasks-col-title">{ja.tempPaths.title}</div>
      {groups.length === 0 ? (
        <div className="cleanup-hint tasks-col-body">{ja.tempPaths.empty}</div>
      ) : (
        <div className="tasks-col-body temp-group-list">
          {groups.map((g) => (
            <TempGroupBlock key={g.id} group={g} />
          ))}
        </div>
      )}

      <div className="field">
        {ja.tempPaths.addGroup}
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={name}
            placeholder={ja.tempPaths.groupPlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) addGroup();
            }}
          />
          <button className="button primary" disabled={!name.trim()} onClick={addGroup}>
            {ja.tempPaths.addButton}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TasksDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "tasks";
  // 配色: 明るいグレー固定 (gray) / テーマに合わせる (theme)
  const colorMode = useSettingsStore((s) => s.tasksDialogColor);
  // 大きさ: 右下のつまみ (CSS resize) で変えた値を設定に保存し、次回も同じ大きさで開く
  const savedSize = useSettingsStore((s) => s.tasksDialogSize);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const sizeAtPointerDown = useRef<{ w: number; h: number } | null>(null);
  const onPointerDown = () => {
    const el = dialogRef.current;
    if (el) sizeAtPointerDown.current = { w: el.offsetWidth, h: el.offsetHeight };
  };
  // つまみのドラッグが終わった (pointerup) 時点で大きさが変わっていれば保存する
  useEffect(() => {
    if (!isOpen) return;
    const onUp = () => {
      const el = dialogRef.current;
      const before = sizeAtPointerDown.current;
      sizeAtPointerDown.current = null;
      if (!el || !before) return;
      if (el.offsetWidth === before.w && el.offsetHeight === before.h) return;
      useSettingsStore
        .getState()
        .update({ tasksDialogSize: { width: el.offsetWidth, height: el.offsetHeight } });
    };
    window.addEventListener("pointerup", onUp);
    return () => window.removeEventListener("pointerup", onUp);
  }, [isOpen]);
  // 保存値は今のウィンドウに収まるように詰める (別の画面サイズで保存した場合)
  const sizeStyle: CSSProperties | undefined = savedSize
    ? {
        width: Math.max(640, Math.min(savedSize.width, window.innerWidth - 24)),
        height: Math.max(420, Math.min(savedSize.height, window.innerHeight - 24)),
      }
    : undefined;

  // Copilotがチャット経由で書き換えている可能性があるので、開くたびに読み直す
  useEffect(() => {
    if (isOpen) void useTaskStore.getState().reload();
  }, [isOpen]);

  // Escで閉じる (上に確認ダイアログが出ているときはそちらに任せる)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !useUiStore.getState().confirm) {
        useUiStore.getState().closeDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div
        ref={dialogRef}
        className={clsx("dialog tasks-dialog", colorMode === "gray" && "gray")}
        style={sizeStyle}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={onPointerDown}
      >
        <div
          className="dialog-title"
          title={ja.tasks.resizeHint}
          onDoubleClick={() => useSettingsStore.getState().update({ tasksDialogSize: null })}
        >
          {ja.tasks.dialogTitle}
        </div>

        <div className="tasks-columns">
          <TasksColumn />
          <TempPathsColumn />
        </div>

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.cleanup.close}
          </button>
        </div>
      </div>
    </div>
  );
}
