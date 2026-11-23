import {
  ClipboardPaste,
  Copy,
  File,
  Folder,
  FolderInput,
  Globe,
  Pencil,
  Pin,
  PinOff,
  Scissors,
  Search,
  Trash2,
  X,
} from "lucide-react";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ja } from "../../i18n/ja";
import { clipboardSequence, getClipboardFiles, openPathShell, setClipboardText } from "../../ipc/commands";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import {
  scrapImagePath,
  scrapImageSrc,
  sortScraps,
  useScrapStore,
  type ScrapItem,
} from "../../stores/scrapStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { useTabsStore } from "../../stores/tabsStore";
import { isUrl } from "../../stores/tempPathsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";
import { Linkify, openEntry } from "./shared";

const toast = (msg: string) => useFileOpsStore.getState().finishOp("", msg);

/** 投稿時刻の短い表示 ("11/23 14:05"。年が違えば年も付ける) */
function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  const y = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}/` : "";
  return `${y}${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** パスの末尾 (ファイル名 / フォルダ名)。URL はそのまま */
function baseName(p: string): string {
  if (isUrl(p)) return p;
  const trimmed = p.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed;
}

/** 拡張子の有無でフォルダらしさを推定する (アイコン用。開くときは pathKind で本当の種類を見る) */
function looksLikeFile(p: string): boolean {
  return /\.[^\\/.]{1,8}$/.test(p.replace(/[\\/]+$/, ""));
}

function PathChip({ path, onOpen }: { path: string; onOpen: () => void }) {
  const Icon = isUrl(path) ? Globe : looksLikeFile(path) ? File : Folder;
  return (
    <button className="scrap-path-chip" title={`${path}\n${ja.scraps.openPath}`} onClick={onOpen}>
      <Icon size={12} />
      <span className="scrap-path-name">{baseName(path)}</span>
    </button>
  );
}

/** 1件の表示 (本文 / 画像 / パス) と、ピン留め・コピー・編集・削除 */
function ScrapCard({ item }: { item: ScrapItem }) {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (editing) {
      setDraft(item.text);
      editRef.current?.focus();
    }
  }, [editing, item.text]);

  const saveEdit = () => {
    useScrapStore.getState().update(item.id, draft);
    setEditing(false);
  };
  const remove = () => {
    void appConfirm(ja.scraps.removeConfirm(item), { danger: true, okLabel: ja.scraps.remove }).then(
      (ok) => {
        if (ok) useScrapStore.getState().remove(item.id);
      },
    );
  };

  return (
    <div className={clsx("scrap-item", item.pinned && "pinned")}>
      <div className="scrap-head">
        {item.pinned && <Pin size={12} className="scrap-pin-mark" />}
        <span className="scrap-time">{fmtTime(item.createdAt)}</span>
        <span className="spacer" />
        <button
          className={clsx("icon-button", item.pinned && "active")}
          title={item.pinned ? ja.scraps.unpin : ja.scraps.pin}
          onClick={() => useScrapStore.getState().togglePin(item.id)}
        >
          {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
        {item.text && (
          <button
            className="icon-button"
            title={ja.scraps.copyText}
            onClick={() => {
              void setClipboardText(item.text);
              toast(ja.scraps.copied);
            }}
          >
            <Copy size={13} />
          </button>
        )}
        <button className="icon-button" title={ja.scraps.edit} onClick={() => setEditing((v) => !v)}>
          <Pencil size={13} />
        </button>
        <button className="icon-button" title={ja.scraps.remove} onClick={remove}>
          <Trash2 size={13} />
        </button>
      </div>

      {editing ? (
        <div className="scrap-edit">
          <textarea
            ref={editRef}
            className="task-input"
            value={draft}
            placeholder={ja.scraps.editPlaceholder}
            spellCheck={false}
            rows={Math.min(10, Math.max(2, draft.split("\n").length))}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditing(false);
              } else if (e.key === "Enter" && e.ctrlKey) {
                e.preventDefault();
                saveEdit();
              }
            }}
          />
          <div className="task-edit-actions">
            <span className="task-edit-hint">{ja.scraps.editHint}</span>
            <button className="button secondary" onClick={() => setEditing(false)}>
              {ja.tasks.cancel}
            </button>
            <button className="button primary" onClick={saveEdit}>
              {ja.tasks.save}
            </button>
          </div>
        </div>
      ) : (
        item.text && (
          <div className="scrap-text">
            <Linkify text={item.text} />
          </div>
        )
      )}

      {item.images.length > 0 && (
        <div className="scrap-images">
          {item.images.map((n) => (
            <img
              key={n}
              className="scrap-thumb"
              src={scrapImageSrc(n)}
              alt=""
              title={ja.scraps.openImage}
              draggable={false}
              onClick={() => void openPathShell(scrapImagePath(n)).catch(() => {})}
            />
          ))}
        </div>
      )}

      {item.paths.length > 0 && (
        <div className="scrap-paths">
          {item.paths.map((p) => (
            <PathChip key={p} path={p} onOpen={() => openEntry(p, closeDialog)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** useOsDrop がスクラップのダイアログへのドロップを知らせる window イベント (detail = パスの配列) */
export const SCRAPS_DROP_EVENT = "nexfold:scraps-drop";

/** 切り取りツールの完了を待つ上限 (ms) と間隔 */
const SNIP_TIMEOUT_MS = 120_000;
const SNIP_POLL_MS = 400;

export function ScrapsDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "scraps";
  const colorMode = useSettingsStore((s) => s.tasksDialogColor);
  const savedSize = useSettingsStore((s) => s.scrapsDialogSize);
  const items = useScrapStore((s) => s.items);

  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  /** 貼り付け済みで未投稿の画像 (attachments 内のファイル名) とパス。ダイアログを閉じても残る */
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [snipping, setSnipping] = useState(false);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // 大きさ: 右下のつまみで変えた値を設定に保存し、次回も同じ大きさで開く (タスク画面と同じ仕組み)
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
      useSettingsStore
        .getState()
        .update({ scrapsDialogSize: { width: el.offsetWidth, height: el.offsetHeight } });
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

  // Copilot が書き換えている可能性があるので開くたびに読み直し、入力欄にフォーカス
  useEffect(() => {
    if (!isOpen) return;
    void useScrapStore.getState().reload();
    window.setTimeout(() => textRef.current?.focus(), 0);
  }, [isOpen]);

  // エクスプローラーからダイアログへのドロップ (useOsDrop が判定して投げる) → 貼り付け済みに入れる
  useEffect(() => {
    if (!isOpen) return;
    const onDrop = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (!paths?.length) return;
      void addPendingPaths(paths).then(() => textRef.current?.focus());
    };
    window.addEventListener(SCRAPS_DROP_EVENT, onDrop);
    return () => window.removeEventListener(SCRAPS_DROP_EVENT, onDrop);
  }, [isOpen]);

  // Esc で閉じる (確認ダイアログが上にあるときはそちらに任せる)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !useUiStore.getState().confirm) useUiStore.getState().closeDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const sorted = sortScraps(items);
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    // 本文・パス (フルパスなので "png" や ".png" で拡張子検索になる)・添付画像のファイル名 (元の名前と拡張子を含む)
    return sorted.filter(
      (s) =>
        s.text.toLowerCase().includes(q) ||
        s.paths.some((p) => p.toLowerCase().includes(q)) ||
        s.images.some((n) => n.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const canPost = !!text.trim() || pendingImages.length > 0 || pendingPaths.length > 0;
  const post = () => {
    if (!canPost) return;
    const item = useScrapStore.getState().add(text, pendingImages, pendingPaths);
    if (!item) return;
    setText("");
    setPendingImages([]);
    setPendingPaths([]);
    setQuery("");
    listRef.current?.scrollTo({ top: 0 });
  };

  /** 入力欄への貼り付け: 画像 → 添付、エクスプローラーでコピーしたファイル → パス、テキストは通常どおり */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const images = items
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is globalThis.File => !!f);
    if (images.length) {
      e.preventDefault();
      void (async () => {
        const names: string[] = [];
        for (const f of images) names.push(await useScrapStore.getState().saveImageFile(f));
        setPendingImages((prev) => [...prev, ...names]);
      })().catch((err) => toast(String(err)));
      return;
    }
    const hasText = items.some((it) => it.kind === "string" && it.type === "text/plain");
    if (!hasText) {
      // 文字も画像も無い = エクスプローラーでコピーしたファイル (WebView には中身が渡らないので Rust 側で読む)
      e.preventDefault();
      void getClipboardFiles()
        .then((files) => {
          if (files?.paths.length) void addPendingPaths(files.paths);
          else toast(ja.scraps.clipboardEmpty);
        })
        .catch(() => {});
    }
  };

  /** パスを「貼り付け済み」に足す。画像ファイルは attachments に取り込んでサムネイルにする (ドロップや Ctrl+V と同じ見た目に) */
  const addPendingPaths = async (paths: string[]) => {
    const { images, paths: rest } = await useScrapStore.getState().importPaths(paths);
    if (images.length) setPendingImages((prev) => [...prev, ...images]);
    if (rest.length) setPendingPaths((prev) => [...new Set([...prev, ...rest])]);
  };

  /** Windows の切り取りツールを呼び、クリップボードに画像が入ったらそのまま1件として投稿する */
  const snip = async () => {
    if (snipping) return;
    setSnipping(true);
    try {
      const seq0 = await clipboardSequence();
      await openPathShell("ms-screenclip:");
      const deadline = Date.now() + SNIP_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, SNIP_POLL_MS));
        if ((await clipboardSequence()) === seq0) continue;
        const name = await useScrapStore.getState().saveClipboardImage();
        if (name) {
          useScrapStore.getState().add("", [name]);
          listRef.current?.scrollTo({ top: 0 });
          toast(ja.scraps.captured);
        } else {
          toast(ja.scraps.captureNoImage);
        }
        return;
      }
      toast(ja.scraps.captureTimeout);
    } catch (err) {
      toast(ja.scraps.captureFailed(String(err)));
    } finally {
      setSnipping(false);
    }
  };

  /** アクティブなタブで選択中のファイル・フォルダを1件として投稿する */
  const postSelection = () => {
    const tabs = useTabsStore.getState();
    const tab = tabs.activeTab(tabs.activePaneId);
    const view = useDirectoryStore.getState().views[tab.id];
    const paths = view ? [...view.selection] : [];
    if (paths.length === 0) {
      toast(ja.scraps.noSelection);
      return;
    }
    void useScrapStore
      .getState()
      .addPaths("", paths)
      .then(() => listRef.current?.scrollTo({ top: 0 }));
  };

  const postClipboard = () => {
    void useScrapStore
      .getState()
      .addFromClipboard()
      .then((kind) => {
        if (!kind) toast(ja.scraps.clipboardEmpty);
        else listRef.current?.scrollTo({ top: 0 });
      })
      .catch((err) => toast(String(err)));
  };

  if (!isOpen) return null;

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div
        ref={dialogRef}
        className={clsx("dialog tasks-dialog scraps-dialog", colorMode === "gray" && "gray")}
        style={sizeStyle}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={onPointerDown}
      >
        <div
          className="dialog-title"
          title={ja.tasks.resizeHint}
          onDoubleClick={() => useSettingsStore.getState().update({ scrapsDialogSize: null })}
        >
          {ja.scraps.dialogTitle}
        </div>

        <div className="scraps-toolbar">
          <Search size={14} color="var(--color-text-muted)" />
          <input
            value={query}
            placeholder={ja.scraps.searchPlaceholder}
            spellCheck={false}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="scraps-count">
            {query.trim() ? ja.scraps.countFiltered(filtered.length, items.length) : ja.scraps.count(items.length)}
          </span>
        </div>

        <div ref={listRef} className="scraps-list">
          {items.length === 0 ? (
            <div className="cleanup-hint scraps-empty">{ja.scraps.empty}</div>
          ) : filtered.length === 0 ? (
            <div className="cleanup-hint scraps-empty">{ja.scraps.noMatch}</div>
          ) : (
            filtered.map((item) => <ScrapCard key={item.id} item={item} />)
          )}
        </div>

        <div className="scraps-composer">
          {(pendingImages.length > 0 || pendingPaths.length > 0) && (
            <div className="scraps-pending">
              {pendingImages.map((n) => (
                <span key={n} className="scraps-pending-image">
                  <img src={scrapImageSrc(n)} alt="" draggable={false} />
                  <button
                    className="scraps-pending-remove"
                    title={ja.scraps.pendingRemove}
                    onClick={() => {
                      setPendingImages((prev) => prev.filter((x) => x !== n));
                      // 投稿前に外した画像はファイルも要らない
                      void import("../../ipc/commands").then((m) =>
                        m.deleteToTrash([scrapImagePath(n)]).catch(() => {}),
                      );
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              {pendingPaths.map((p) => (
                <span key={p} className="scrap-path-chip pending" title={p}>
                  {isUrl(p) ? <Globe size={12} /> : looksLikeFile(p) ? <File size={12} /> : <Folder size={12} />}
                  <span className="scrap-path-name">{baseName(p)}</span>
                  <button
                    className="scraps-pending-remove inline"
                    title={ja.scraps.pendingRemove}
                    onClick={() => setPendingPaths((prev) => prev.filter((x) => x !== p))}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={textRef}
            className="task-input scraps-input"
            value={text}
            placeholder={ja.scraps.placeholder}
            spellCheck={false}
            rows={Math.min(8, Math.max(2, text.split("\n").length))}
            onChange={(e) => setText(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              // Ctrl+Enter で投稿 (Enter は改行。メモを数行書くことが多いので誤投稿しないように)
              if (e.key === "Enter" && e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                post();
              }
            }}
          />
          <div className="scraps-composer-actions">
            <button
              className={clsx("button secondary scraps-tool", snipping && "busy")}
              title={ja.scraps.snipTitle}
              disabled={snipping}
              onClick={() => void snip()}
            >
              <Scissors size={14} />
              {snipping ? ja.scraps.snipWaiting : ja.scraps.snip}
            </button>
            <button className="button secondary scraps-tool" title={ja.scraps.pasteClipboardTitle} onClick={postClipboard}>
              <ClipboardPaste size={14} />
              {ja.scraps.pasteClipboard}
            </button>
            <button className="button secondary scraps-tool" title={ja.scraps.pasteSelectionTitle} onClick={postSelection}>
              <FolderInput size={14} />
              {ja.scraps.pasteSelection}
            </button>
            <span className="scraps-hint">{ja.scraps.hint}</span>
            <button className="button primary" disabled={!canPost} onClick={post}>
              {ja.scraps.post}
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
