import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { sortTasks, useTaskStore } from "../../stores/taskStore";
import { useUiStore } from "../../stores/uiStore";

/** ローカル日付の YYYY-MM-DD (期限比較用。UTCずれを避けるため toISOString は使わない) */
function todayStr(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function TasksDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const tasks = useTaskStore((s) => s.tasks);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const isOpen = dialog?.kind === "tasks";

  // Copilotがチャット経由で書き換えている可能性があるので、開くたびに読み直す
  useEffect(() => {
    if (isOpen) void useTaskStore.getState().reload();
  }, [isOpen]);

  if (!isOpen) return null;

  const today = todayStr();
  const add = () => {
    if (!title.trim()) return;
    useTaskStore.getState().add(title, due);
    setTitle("");
    setDue("");
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.tasks.title}</div>

        {tasks.length === 0 ? (
          <div className="cleanup-hint">{ja.tasks.empty}</div>
        ) : (
          <div className="cleanup-list task-list">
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

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.cleanup.close}
          </button>
        </div>
      </div>
    </div>
  );
}
