import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  Globe,
  Pencil,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";
import clsx from "clsx";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell, pathKind, setClipboardText } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { sortTasks, useTaskStore, type TaskItem } from "../../stores/taskStore";
import { useTabsStore } from "../../stores/tabsStore";
import { isUrl, useTempPathsStore, type TempGroup } from "../../stores/tempPathsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";

/** ローカル日付の YYYY-MM-DD (期限比較用。UTCずれを避けるため toISOString は使わない) */
function todayStr(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** タスク1件の編集フォーム (タイトル / 期限 / メモ)。Enter で保存 (メモは Ctrl+Enter)、Esc でやめる */
function TaskEditor({ task, onDone }: { task: TaskItem; onDone: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note);
  const [due, setDue] = useState(task.due);
  const titleRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    titleRef.current?.focus();
    titleRef.current?.select();
  }, []);
  const save = () => {
    if (!title.trim()) return;
    useTaskStore.getState().update(task.id, title, note, due);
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
        <input
          type="date"
          value={due}
          title={ja.tasks.dueLabel}
          onChange={(e) => setDue(e.target.value)}
          onKeyDown={(e) => onKey(e, true)}
        />
      </div>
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

function TasksColumn() {
  const tasks = useTaskStore((s) => s.tasks);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  /** メモを開いているタスクのid */
  const [openNotes, setOpenNotes] = useState<Set<string>>(() => new Set());
  /** 編集中のタスクのid (一度に1件) */
  const [editingId, setEditingId] = useState<string | null>(null);
  const today = todayStr();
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
      {tasks.length === 0 ? (
        <div className="cleanup-hint tasks-col-body">{ja.tasks.empty}</div>
      ) : (
        <div className="cleanup-list tasks-col-body">
          {sortTasks(tasks).map((t) => {
            const hasNote = !!t.note;
            const open = hasNote && openNotes.has(t.id);
            if (editingId === t.id) {
              return <TaskEditor key={t.id} task={t} onDone={() => setEditingId(null)} />;
            }
            return (
            <div key={t.id} className={clsx("task-item", open && "open", t.done && "done")}>
            <div className="cleanup-row task-row">
              <input
                type="checkbox"
                checked={t.done}
                onChange={() => useTaskStore.getState().toggle(t.id)}
              />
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
                {t.title}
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
                  {t.due === today && !t.done ? ja.tasks.today : t.due}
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
            {open && <div className="task-note">{t.note}</div>}
            </div>
            );
          })}
          <div className="tasks-copy-hint">{ja.tasks.copyHint}</div>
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
          <input
            type="date"
            value={due}
            title={ja.tasks.dueLabel}
            onChange={(e) => setDue(e.target.value)}
          />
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

function TempGroupBlock({ group }: { group: TempGroup }) {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [value, setValue] = useState("");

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
          {group.entries.map((e) => (
        <div key={e.id} className="cleanup-row temp-path-row">
          {isUrl(e.value) ? (
            <Globe size={13} color="var(--color-text-muted)" />
          ) : (
            <Folder size={13} color="var(--color-text-muted)" />
          )}
          <span className="label temp-path-path" title={e.value}>
            {e.value}
          </span>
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
            title={ja.tempPaths.remove}
            onClick={() => useTempPathsStore.getState().removeEntry(group.id, e.id)}
          >
            <Trash2 size={14} />
          </button>
        </div>
          ))}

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
