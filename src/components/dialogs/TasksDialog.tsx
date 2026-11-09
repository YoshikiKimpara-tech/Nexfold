import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  Globe,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";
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
              <span className={t.done ? "label task-title task-done" : "label task-title"}>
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
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          {/* メモ的に使えるよう複数行OK。Enterで追加、Shift+Enterで改行 (チャット入力欄と同じ操作感) */}
          <textarea
            className="task-input"
            value={title}
            placeholder={ja.tasks.titlePlaceholder}
            spellCheck={false}
            rows={Math.min(6, Math.max(1, title.split("\n").length))}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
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
