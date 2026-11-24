import {
  Copy,
  Dices,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import { clearClipboard, getClipboardText, openPathShell, readTextFile, setClipboardText, writeTextFile } from "../../ipc/commands";
import {
  emptyEntry,
  generatePassword,
  sortServices,
  useAccountStore,
  type AccountEntry,
  type AccountService,
  type ServiceDraft,
} from "../../stores/accountStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";
import { Linkify } from "./shared";

const toast = (msg: string) => useFileOpsStore.getState().finishOp("", msg);

/** パスワードをコピーしてから、クリップボードに残っていれば消すまでの時間 */
const CLIPBOARD_CLEAR_MS = 30_000;

function openUrl(url: string) {
  const u = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
  void openPathShell(u).catch((err) => toast(String(err)));
}

/** ID をコピー */
function copyId(v: string) {
  if (!v) return;
  void setClipboardText(v).then(() => toast(ja.accounts.copiedId));
}

/** パスワードをコピー。30秒後にまだ同じ内容なら消す (他のものをコピーしていたら触らない) */
function copyPassword(v: string) {
  if (!v) return;
  void setClipboardText(v).then(() => {
    toast(ja.accounts.copiedPassword);
    window.setTimeout(() => {
      void getClipboardText()
        .then((now) => (now === v ? clearClipboard() : undefined))
        .catch(() => {});
    }, CLIPBOARD_CLEAR_MS);
  });
}

/** 1組の ID / パスワードの表示 */
function EntryView({ entry }: { entry: AccountEntry }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="account-entry">
      {entry.label && <div className="account-entry-label">{entry.label}</div>}
      <div className="account-row">
        <span className="account-k">ID</span>
        <span className="account-v" title={entry.loginId}>
          {entry.loginId || "—"}
        </span>
        <button className="icon-button" title={ja.accounts.copyId} disabled={!entry.loginId} onClick={() => copyId(entry.loginId)}>
          <Copy size={13} />
        </button>
      </div>
      <div className="account-row">
        <span className="account-k">PW</span>
        <span className={clsx("account-v mono", !shown && "masked")}>
          {entry.password ? (shown ? entry.password : "••••••••••") : "—"}
        </span>
        <button
          className="icon-button"
          title={shown ? ja.accounts.hide : ja.accounts.show}
          disabled={!entry.password}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
        <button
          className="icon-button"
          title={ja.accounts.copyPassword}
          disabled={!entry.password}
          onClick={() => copyPassword(entry.password)}
        >
          <Copy size={13} />
        </button>
      </div>
    </div>
  );
}

/** サービス1件のカード (名前だけ。クリックで詳細のポップアップを開く。高さを揃えるため中身は出さない) */
function ServiceCard({ svc, onOpen }: { svc: AccountService; onOpen: () => void }) {
  return (
    <button className="account-card" title={`${svc.name}\n${ja.accounts.openDetail}`} onClick={onOpen}>
      <KeyRound size={14} className="account-icon" />
      <span className="account-name">{svc.name}</span>
    </button>
  );
}

/** カードをクリックしたときのポップアップ: ID / パスワード、メモ、URL、編集・削除。閉じると表示中のパスワードも伏せ字に戻る */
function ServiceDetail({ svc, onClose, onEdit }: { svc: AccountService; onClose: () => void; onEdit: () => void }) {
  const remove = () => {
    void appConfirm(ja.accounts.removeConfirm(svc.name, svc.entries.length), {
      danger: true,
      okLabel: ja.accounts.remove,
    }).then((ok) => {
      if (ok) void useAccountStore.getState().remove(svc.id).then(onClose).catch((err) => toast(String(err)));
    });
  };
  return (
    <div className="dialog-backdrop account-detail-layer" onMouseDown={onClose}>
      <div className="dialog account-detail" onMouseDown={(e) => e.stopPropagation()}>
        <div className="account-head">
          <KeyRound size={14} className="account-icon" />
          <span className="account-name" title={svc.name}>
            {svc.name}
          </span>
          {svc.url && (
            <button className="icon-button" title={`${svc.url}\n${ja.accounts.openUrl}`} onClick={() => openUrl(svc.url)}>
              <Globe size={13} />
            </button>
          )}
          <span className="spacer" />
          <button className="icon-button" title={ja.accounts.edit} onClick={onEdit}>
            <Pencil size={13} />
          </button>
          <button className="icon-button" title={ja.accounts.remove} onClick={remove}>
            <Trash2 size={13} />
          </button>
          <button className="icon-button" title={ja.cleanup.close} onClick={onClose}>
            <X size={13} />
          </button>
        </div>
        <div className="account-detail-body">
          {svc.entries.length === 0 ? (
            <div className="account-none">{ja.accounts.noEntries}</div>
          ) : (
            svc.entries.map((e) => <EntryView key={e.id} entry={e} />)
          )}
          {svc.note && (
            <div className="account-note">
              <Linkify text={svc.note} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 追加 / 編集フォーム */
function ServiceForm({
  initial,
  isNew,
  onSave,
  onCancel,
}: {
  initial: ServiceDraft;
  isNew: boolean;
  onSave: (d: ServiceDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<ServiceDraft>(initial);
  const [shownIds, setShownIds] = useState<Set<string>>(new Set());
  const nameRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const setEntry = (id: string, patch: Partial<AccountEntry>) =>
    setDraft((d) => ({ ...d, entries: d.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
  const removeEntry = (id: string) => setDraft((d) => ({ ...d, entries: d.entries.filter((e) => e.id !== id) }));
  const addEntry = () => setDraft((d) => ({ ...d, entries: [...d.entries, emptyEntry()] }));
  const toggleShown = (id: string) =>
    setShownIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const save = () => {
    if (!draft.name.trim()) {
      toast(ja.accounts.nameRequired);
      nameRef.current?.focus();
      return;
    }
    onSave(draft);
  };

  return (
    <div
      className="account-form"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        } else if (e.key === "Enter" && e.ctrlKey) {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="account-form-title">{isNew ? ja.accounts.formTitleNew : ja.accounts.formTitleEdit}</div>
      <div className="account-form-grid">
        <label>{ja.accounts.name}</label>
        <input
          ref={nameRef}
          className="task-input"
          value={draft.name}
          placeholder={ja.accounts.namePlaceholder}
          spellCheck={false}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <label>{ja.accounts.url}</label>
        <input
          className="task-input"
          value={draft.url}
          placeholder={ja.accounts.urlPlaceholder}
          spellCheck={false}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        />
      </div>

      <div className="account-form-entries">
        <div className="account-form-section">{ja.accounts.entries}</div>
        {draft.entries.map((e) => (
          <div key={e.id} className="account-form-entry">
            <input
              className="task-input"
              value={e.label}
              placeholder={ja.accounts.entryLabelPlaceholder}
              title={ja.accounts.entryLabel}
              spellCheck={false}
              onChange={(ev) => setEntry(e.id, { label: ev.target.value })}
            />
            <input
              className="task-input"
              value={e.loginId}
              placeholder={ja.accounts.loginId}
              title={ja.accounts.loginId}
              spellCheck={false}
              autoComplete="off"
              onChange={(ev) => setEntry(e.id, { loginId: ev.target.value })}
            />
            <span className="account-form-pw">
              <input
                className="task-input mono"
                type={shownIds.has(e.id) ? "text" : "password"}
                value={e.password}
                placeholder={ja.accounts.password}
                title={ja.accounts.password}
                spellCheck={false}
                autoComplete="new-password"
                onChange={(ev) => setEntry(e.id, { password: ev.target.value })}
              />
              <button
                className="icon-button"
                title={shownIds.has(e.id) ? ja.accounts.hide : ja.accounts.show}
                onClick={() => toggleShown(e.id)}
              >
                {shownIds.has(e.id) ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              <button
                className="icon-button"
                title={ja.accounts.generate}
                onClick={() => {
                  setEntry(e.id, { password: generatePassword() });
                  setShownIds((s) => new Set(s).add(e.id));
                  toast(ja.accounts.generated);
                }}
              >
                <Dices size={13} />
              </button>
            </span>
            <button className="icon-button" title={ja.accounts.removeEntry} onClick={() => removeEntry(e.id)}>
              <X size={13} />
            </button>
          </div>
        ))}
        <button className="button secondary account-form-add" onClick={addEntry}>
          <Plus size={13} />
          {ja.accounts.addEntry}
        </button>
      </div>

      <div className="account-form-grid">
        <label>{ja.accounts.note}</label>
        <textarea
          className="task-input"
          value={draft.note}
          placeholder={ja.accounts.notePlaceholder}
          spellCheck={false}
          rows={Math.min(6, Math.max(2, draft.note.split("\n").length))}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
        />
      </div>

      <div className="task-edit-actions">
        <span className="task-edit-hint">{ja.scraps.editHint}</span>
        <button className="button secondary" onClick={onCancel}>
          {ja.accounts.cancel}
        </button>
        <button className="button primary" onClick={save}>
          {ja.accounts.save}
        </button>
      </div>
    </div>
  );
}

export function AccountsDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "accounts";
  const colorMode = useSettingsStore((s) => s.tasksDialogColor);
  const savedSize = useSettingsStore((s) => s.accountsDialogSize);
  const services = useAccountStore((s) => s.services);
  const loadError = useAccountStore((s) => s.loadError);

  const [query, setQuery] = useState("");
  /** 編集中: id (新規は null) とフォームの初期値。key でフォームを作り直す */
  const [editing, setEditing] = useState<{ id: string | null; initial: ServiceDraft; key: number } | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** ポップアップで開いているサービスの id (一覧から探す: 編集・削除で変わっても追従する) */
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailRef = useRef(detailId);
  detailRef.current = detailId;

  // 大きさ: 右下のつまみで変えた値を設定に保存 (タスク / スクラップ画面と同じ仕組み)
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const sizeAtPointerDown = useRef<{ w: number; h: number } | null>(null);
  const onPointerDown = () => {
    const el = dialogRef.current;
    if (el) sizeAtPointerDown.current = { w: el.offsetWidth, h: el.offsetHeight };
  };
  useEffect(() => {
    if (!isOpen) return;
    const onUp = () => {
      const el = dialogRef.current;
      const before = sizeAtPointerDown.current;
      sizeAtPointerDown.current = null;
      if (!el || !before) return;
      if (el.offsetWidth === before.w && el.offsetHeight === before.h) return;
      useSettingsStore.getState().update({ accountsDialogSize: { width: el.offsetWidth, height: el.offsetHeight } });
    };
    window.addEventListener("pointerup", onUp);
    return () => window.removeEventListener("pointerup", onUp);
  }, [isOpen]);
  const sizeStyle: CSSProperties | undefined = savedSize
    ? {
        width: Math.max(560, Math.min(savedSize.width, window.innerWidth - 24)),
        height: Math.max(420, Math.min(savedSize.height, window.innerHeight - 24)),
      }
    : undefined;

  // 開くたびに検索と編集状態を戻す (パスワードを表示したままにしない)
  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setEditing(null);
    setDetailId(null);
  }, [isOpen]);

  // Esc で閉じる (ポップアップが開いていればそれだけ閉じる。フォーム編集中はフォーム側が止める。確認ダイアログが上にあるときはそちらに任せる)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || useUiStore.getState().confirm || editingRef.current) return;
      if (detailRef.current) {
        setDetailId(null);
        return;
      }
      useUiStore.getState().closeDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const sorted = sortServices(services);
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q) ||
        s.entries.some((e) => e.loginId.toLowerCase().includes(q) || e.label.toLowerCase().includes(q)),
    );
  }, [services, query]);

  const startNew = () =>
    setEditing({ id: null, initial: { name: "", url: "", note: "", entries: [emptyEntry()] }, key: Date.now() });
  const startEdit = (svc: AccountService) => {
    setDetailId(null);
    setEditing({
      id: svc.id,
      initial: { name: svc.name, url: svc.url, note: svc.note, entries: svc.entries.map((e) => ({ ...e })) },
      key: Date.now(),
    });
  };
  const detail = detailId ? services.find((s) => s.id === detailId) : undefined;
  const saveForm = (d: ServiceDraft) => {
    const st = useAccountStore.getState();
    const p = editing?.id ? st.update(editing.id, d) : st.add(d).then(() => undefined);
    void p.then(() => setEditing(null)).catch((err) => toast(String(err)));
  };

  const exportJson = async () => {
    if (!(await appConfirm(ja.accounts.exportConfirm, { danger: true, okLabel: ja.accounts.exportJson }))) return;
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: "nexfold-accounts.json", filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return;
    const st = useAccountStore.getState();
    await writeTextFile(path, st.exportJson());
    toast(ja.accounts.exported(st.services.length, path));
  };
  const importJson = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!picked || typeof picked !== "string") return;
    try {
      const n = await useAccountStore.getState().importJson(await readTextFile(picked));
      toast(ja.accounts.imported(n));
    } catch (err) {
      toast(ja.accounts.importFailed(String(err)));
    }
  };

  if (!isOpen) return null;

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div
        ref={dialogRef}
        className={clsx("dialog tasks-dialog accounts-dialog", colorMode === "gray" && "gray")}
        style={sizeStyle}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={onPointerDown}
      >
        <div
          className="dialog-title"
          title={ja.tasks.resizeHint}
          onDoubleClick={() => useSettingsStore.getState().update({ accountsDialogSize: null })}
        >
          {ja.accounts.dialogTitle}
        </div>

        <div className="scraps-toolbar">
          <Search size={14} color="var(--color-text-muted)" />
          <input
            value={query}
            placeholder={ja.accounts.searchPlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="scraps-count">
            {query.trim() ? ja.accounts.countFiltered(filtered.length, services.length) : ja.accounts.count(services.length)}
          </span>
          <button className="button primary accounts-add" disabled={!!loadError || !!editing} onClick={startNew}>
            <Plus size={14} />
            {ja.accounts.add}
          </button>
        </div>

        {loadError && <div className="accounts-error">{ja.accounts.loadError(loadError)}</div>}

        <div className="accounts-body">
          {editing && (
            <ServiceForm
              key={editing.key}
              initial={editing.initial}
              isNew={!editing.id}
              onSave={saveForm}
              onCancel={() => setEditing(null)}
            />
          )}
          {services.length === 0 && !editing ? (
            <div className="cleanup-hint scraps-empty">{ja.accounts.empty}</div>
          ) : filtered.length === 0 && !editing ? (
            <div className="cleanup-hint scraps-empty">{ja.accounts.noMatch}</div>
          ) : (
            <div className="accounts-grid">
              {filtered.map((svc) => (
                <ServiceCard key={svc.id} svc={svc} onOpen={() => setDetailId(svc.id)} />
              ))}
            </div>
          )}
        </div>

        <div className="accounts-note" title={ja.accounts.storageNote}>
          {ja.accounts.storageNote}
        </div>

        {detail && <ServiceDetail svc={detail} onClose={() => setDetailId(null)} onEdit={() => startEdit(detail)} />}

        <div className="dialog-buttons">
          <button className="button secondary" disabled={!!loadError} onClick={() => void exportJson()}>
            {ja.accounts.exportJson}
          </button>
          <button className="button secondary" disabled={!!loadError} onClick={() => void importJson()}>
            {ja.accounts.importJson}
          </button>
          <span className="spacer" />
          <button className="button secondary" onClick={closeDialog}>
            {ja.cleanup.close}
          </button>
        </div>
      </div>
    </div>
  );
}
