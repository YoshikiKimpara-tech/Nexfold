import clsx from "clsx";
import { useMemo, useState } from "react";
import { ja } from "../../i18n/ja";
import { applyBatchRename } from "../../ipc/commands";
import { sortEntries, useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useUiStore } from "../../stores/uiStore";
import { useUndoStore } from "../../stores/undoStore";

type Mode = "replace" | "sequence" | "regex";

interface PreviewRow {
  oldPath: string;
  oldName: string;
  newName: string;
  status: "ok" | "unchanged" | "invalid" | "conflict";
}

const INVALID_CHARS = /[\\/:*?"<>|]/;

function computePreview(
  rows: { path: string; name: string }[],
  allNamesInDir: Set<string>,
  mode: Mode,
  p: { search: string; replace: string; pattern: string; start: number; digits: number; regex: string; regexReplace: string },
): PreviewRow[] {
  const selectedNames = new Set(rows.map((r) => r.name));
  let regexp: RegExp | null = null;
  if (mode === "regex" && p.regex) {
    try {
      regexp = new RegExp(p.regex, "g");
    } catch {
      regexp = null;
    }
  }

  const newNames = rows.map((r, i) => {
    switch (mode) {
      case "replace":
        return p.search ? r.name.split(p.search).join(p.replace) : r.name;
      case "sequence": {
        const num = String(p.start + i).padStart(p.digits, "0");
        const dot = r.name.lastIndexOf(".");
        const ext = dot > 0 ? r.name.slice(dot) : "";
        const base = p.pattern.includes("{n}") ? p.pattern.replaceAll("{n}", num) : `${p.pattern}${num}`;
        return base + ext;
      }
      case "regex":
        return regexp ? r.name.replace(regexp, p.regexReplace) : r.name;
    }
  });

  const counts = new Map<string, number>();
  for (const n of newNames) counts.set(n.toLowerCase(), (counts.get(n.toLowerCase()) ?? 0) + 1);

  return rows.map((r, i) => {
    const newName = newNames[i];
    let status: PreviewRow["status"] = "ok";
    if (newName === r.name) status = "unchanged";
    else if (!newName.trim() || INVALID_CHARS.test(newName) || newName.endsWith(".") || newName.endsWith(" "))
      status = "invalid";
    else if (
      (counts.get(newName.toLowerCase()) ?? 0) > 1 ||
      (allNamesInDir.has(newName.toLowerCase()) && !selectedNames.has(newName))
    )
      status = "conflict";
    return { oldPath: r.path, oldName: r.name, newName, status };
  });
}

export function BatchRenameDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "batchRename";
  const tabId = isOpen ? dialog.tabId : "";
  const view = useDirectoryStore((s) => (tabId ? s.views[tabId] : undefined));

  const [mode, setMode] = useState<Mode>("replace");
  const [search, setSearch] = useState("");
  const [replace, setReplace] = useState("");
  const [pattern, setPattern] = useState("{n}");
  const [start, setStart] = useState(1);
  const [digits, setDigits] = useState(3);
  const [regex, setRegex] = useState("");
  const [regexReplace, setRegexReplace] = useState("");
  const [applying, setApplying] = useState(false);

  const rows = useMemo(() => {
    if (!isOpen || !view) return [];
    return sortEntries(view.entries, view.sortKey, view.sortAsc)
      .filter((e) => view.selection.has(e.path))
      .map((e) => ({ path: e.path, name: e.name }));
  }, [isOpen, view]);

  const allNamesInDir = useMemo(
    () => new Set((view?.entries ?? []).map((e) => e.name.toLowerCase())),
    [view?.entries],
  );

  const preview = useMemo(
    () =>
      computePreview(rows, allNamesInDir, mode, {
        search,
        replace,
        pattern,
        start,
        digits,
        regex,
        regexReplace,
      }),
    [rows, allNamesInDir, mode, search, replace, pattern, start, digits, regex, regexReplace],
  );

  if (!isOpen || !view) return null;

  const applicable = preview.filter((r) => r.status === "ok");
  const hasBlocking = preview.some((r) => r.status === "invalid" || r.status === "conflict");

  const apply = async () => {
    setApplying(true);
    try {
      const results = await applyBatchRename(
        applicable.map((r) => ({ oldPath: r.oldPath, newName: r.newName })),
      );
      const okPairs = results
        .filter((r) => r.ok && r.newPath)
        .map((r) => ({ from: r.oldPath, to: r.newPath as string }));
      if (okPairs.length > 0) {
        useUndoStore.getState().push({
          kind: "rename",
          pairs: okPairs,
          desc: ja.undo.renameDesc(okPairs.length),
        });
      }
      const okCount = results.filter((r) => r.ok).length;
      const errCount = results.length - okCount;
      useFileOpsStore
        .getState()
        .finishOp(
          "",
          errCount > 0
            ? `${ja.batchRename.resultOk(okCount)} / ${ja.batchRename.resultError(errCount)}`
            : ja.batchRename.resultOk(okCount),
        );
      useDirectoryStore.getState().reloadByPath(view.path);
      closeDialog();
    } finally {
      setApplying(false);
    }
  };

  const statusLabel = (s: PreviewRow["status"]) =>
    s === "invalid" ? ja.batchRename.invalid : s === "conflict" ? ja.batchRename.conflict : s === "unchanged" ? ja.batchRename.unchanged : "";

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog batch-rename" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.batchRename.title}</div>

        <div className="mode-tabs">
          {(["replace", "sequence", "regex"] as Mode[]).map((m) => (
            <button
              key={m}
              className={clsx("mode-tab", { active: mode === m })}
              onClick={() => setMode(m)}
            >
              {m === "replace"
                ? ja.batchRename.modeReplace
                : m === "sequence"
                  ? ja.batchRename.modeSequence
                  : ja.batchRename.modeRegex}
            </button>
          ))}
        </div>

        <div className="rename-fields">
          {mode === "replace" && (
            <>
              <label>
                {ja.batchRename.search}
                <input value={search} onChange={(e) => setSearch(e.target.value)} spellCheck={false} />
              </label>
              <label>
                {ja.batchRename.replaceWith}
                <input value={replace} onChange={(e) => setReplace(e.target.value)} spellCheck={false} />
              </label>
            </>
          )}
          {mode === "sequence" && (
            <>
              <label>
                {ja.batchRename.pattern}
                <input value={pattern} onChange={(e) => setPattern(e.target.value)} spellCheck={false} />
              </label>
              <label style={{ maxWidth: 90 }}>
                {ja.batchRename.start}
                <input
                  type="number"
                  value={start}
                  onChange={(e) => setStart(Number(e.target.value) || 0)}
                />
              </label>
              <label style={{ maxWidth: 90 }}>
                {ja.batchRename.digits}
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={digits}
                  onChange={(e) => setDigits(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                />
              </label>
            </>
          )}
          {mode === "regex" && (
            <>
              <label>
                {ja.batchRename.regexPattern}
                <input value={regex} onChange={(e) => setRegex(e.target.value)} spellCheck={false} />
              </label>
              <label>
                {ja.batchRename.regexReplace}
                <input
                  value={regexReplace}
                  onChange={(e) => setRegexReplace(e.target.value)}
                  spellCheck={false}
                />
              </label>
            </>
          )}
        </div>

        <div className="rename-preview">
          <div className="preview-header">{ja.batchRename.preview}</div>
          <div className="preview-body">
            {preview.map((r) => (
              <div key={r.oldPath} className={clsx("preview-row", r.status)}>
                <span className="old">{r.oldName}</span>
                <span className="arrow">→</span>
                <span className="new">{r.newName}</span>
                <span className="status">{statusLabel(r.status)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          <button
            className="button primary"
            disabled={applying || applicable.length === 0 || hasBlocking}
            onClick={() => void apply()}
          >
            {ja.batchRename.apply} ({applicable.length})
          </button>
        </div>
      </div>
    </div>
  );
}
