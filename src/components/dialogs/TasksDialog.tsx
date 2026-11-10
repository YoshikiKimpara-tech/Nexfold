import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  Globe,
  SquareArrowOutUpRight,
  StickyNote,
  Trash2,
} from "lucide-react";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell, pathKind, setClipboardText } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { sortTasks, useTaskStore } from "../../stores/taskStore";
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

function TasksColumn() {
  const tasks = useTaskStore((s) => s.tasks);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [due, setDue] = useState("");
  /** メモを開いているタスクのid */
  const [openNotes, setOpenNotes] = useState<Set<string>>(() => new Set());
  /** 選択中のタスク (Ctrl+C でコピーする対象) */
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Ctrl+C: 選択中のタスクを「タイトル(+改行+メモ)」でクリップボードへ。
  // 入力欄にフォーカスがあるときや文字列を範囲選択しているときは通常のコピーに任せる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c" || e.shiftKey || e.altKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      if (window.getSelection()?.toString()) return;
      const t = selectedId ? useTaskStore.getState().tasks.find((x) => x.id === selectedId) : undefined;
      if (!t) return;
      e.preventDefault();
      void setClipboardText(t.note ? `${t.title}\n${t.note}` : t.title);
      useFileOpsStore.getState().finishOp("", ja.tasks.copied);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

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
            return (
            <div
              key={t.id}
              className={clsx("task-item", open && "open", selectedId === t.id && "selected")}
            >
            {/* 行クリックで選択 (Ctrl+C のコピー対象)。チェック・削除のクリックも選択にはなるが害はない */}
            <div className="cleanup-row task-row" onClick={() => setSelectedId(t.id)}>
              <input
                type="checkbox"
                checked={t.done}
                onChange={() => useTaskStore.getState().toggle(t.id)}
              />
              {/* メモ付きはタイトルをクリックで開閉 (一覧にはタイトルだけ出す) */}
              <span
                className={clsx("label task-title", t.done && "task-done", hasNote && "has-note")}
                title={hasNote ? (open ? ja.tasks.hideNote : ja.tasks.showNote) : t.title}
                onClick={hasNote ? () => toggleNote(t.id) : undefined}
              >
                {hasNote &&
                  (open ? (
                    <ChevronDown size={13} className="task-note-chevron" />
                  ) : (
                    <ChevronRight size={13} className="task-note-chevron" />
                  ))}
                {t.title}
                {hasNote && !open && <StickyNote size={12} className="task-note-mark" />}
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
      <div className="dialog tasks-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.tasks.dialogTitle}</div>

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
