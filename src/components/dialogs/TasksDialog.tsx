import { Copy, FolderInput, SquareArrowOutUpRight, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { openPathShell, pathKind, setClipboardText } from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { sortTasks, useTaskStore } from "../../stores/taskStore";
import { useTabsStore } from "../../stores/tabsStore";
import { useTempPathsStore } from "../../stores/tempPathsStore";
import { useUiStore } from "../../stores/uiStore";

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
  const [due, setDue] = useState("");

  const today = todayStr();
  const add = () => {
    if (!title.trim()) return;
    useTaskStore.getState().add(title, due);
    setTitle("");
    setDue("");
  };

  return (
    <div className="tasks-col">
      <div className="tasks-col-title">{ja.tasks.title}</div>
      {tasks.length === 0 ? (
        <div className="cleanup-hint tasks-col-body">{ja.tasks.empty}</div>
      ) : (
        <div className="cleanup-list tasks-col-body">
          {sortTasks(tasks).map((t) => (
            <div key={t.id} className="cleanup-row task-row">
              <input
                type="checkbox"
                checked={t.done}
                onChange={() => useTaskStore.getState().toggle(t.id)}
              />
              <span className={t.done ? "label task-done" : "label"} title={t.title}>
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
                title={ja.tasks.remove}
                onClick={() => useTaskStore.getState().remove(t.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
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
      </div>
    </div>
  );
}

function TempPathsColumn() {
  const items = useTempPathsStore((s) => s.items);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [path, setPath] = useState("");
  const [note, setNote] = useState("");

  const add = () => {
    if (!path.trim()) return;
    useTempPathsStore.getState().add(path, note);
    setPath("");
    setNote("");
  };

  /** フォルダなら新しいタブで開き、ファイルなら関連付けで開く */
  const openItem = (p: string) => {
    void pathKind(p).then((kind) => {
      if (kind === "dir") {
        const tabs = useTabsStore.getState();
        tabs.openTab(tabs.activePaneId, p);
        closeDialog();
      } else if (kind === "file") {
        void openPathShell(p);
      } else {
        useFileOpsStore.getState().finishOp("", ja.tempPaths.missing(p));
      }
    });
  };

  return (
    <div className="tasks-col">
      <div className="tasks-col-title">{ja.tempPaths.title}</div>
      {items.length === 0 ? (
        <div className="cleanup-hint tasks-col-body">{ja.tempPaths.empty}</div>
      ) : (
        <div className="cleanup-list tasks-col-body">
          {[...items].reverse().map((i) => (
            <div key={i.id} className="cleanup-row temp-path-row">
              <div className="temp-path-main" title={i.path}>
                {i.note && <div className="temp-path-note">{i.note}</div>}
                <div className="temp-path-path">{i.path}</div>
              </div>
              <button
                className="icon-button"
                title={ja.tempPaths.open}
                onClick={() => openItem(i.path)}
              >
                <SquareArrowOutUpRight size={14} />
              </button>
              <button
                className="icon-button"
                title={ja.tempPaths.copy}
                onClick={() => {
                  void setClipboardText(i.path);
                  useFileOpsStore.getState().finishOp("", ja.tempPaths.copied);
                }}
              >
                <Copy size={14} />
              </button>
              <button
                className="icon-button"
                title={ja.tempPaths.remove}
                onClick={() => useTempPathsStore.getState().remove(i.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="field">
        {ja.tempPaths.add}
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={path}
            placeholder={ja.tempPaths.pathPlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setPath(e.target.value)}
          />
          <button
            className="icon-button"
            title={ja.tempPaths.useCurrent}
            onClick={() => {
              const tabs = useTabsStore.getState();
              const active = tabs.activeTab(tabs.activePaneId);
              if (active.path) setPath(active.path);
            }}
          >
            <FolderInput size={15} />
          </button>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={note}
            placeholder={ja.tempPaths.notePlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
            }}
          />
          <button className="button primary" disabled={!path.trim()} onClick={add}>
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
