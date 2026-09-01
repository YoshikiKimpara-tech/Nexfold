import { appConfirm } from "../../stores/uiStore";
import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { activeContext } from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import {
  deleteJunk,
  runCleanup,
  scanCleanup,
  scanJunk,
  type CleanupCategory,
  type JunkItem,
} from "../../ipc/commands";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useUiStore } from "../../stores/uiStore";
import { formatBytes } from "../../utils/format";

const CATEGORY_LABELS: Record<string, string> = {
  user_temp: ja.cleanup.userTemp,
  windows_temp: ja.cleanup.windowsTemp,
  recycle_bin: ja.cleanup.recycleBin,
};

export function CleanupDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "cleanup";

  const [categories, setCategories] = useState<CleanupCategory[] | null>(null);
  const [checkedCats, setCheckedCats] = useState<Set<string>>(new Set());
  const [junk, setJunk] = useState<JunkItem[] | null>(null);
  const [checkedJunk, setCheckedJunk] = useState<Set<string>>(new Set());
  const [permanent, setPermanent] = useState(true);
  const [scanningJunk, setScanningJunk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [scanDir, setScanDir] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setCategories(null);
    setCheckedCats(new Set());
    setJunk(null);
    setCheckedJunk(new Set());
    setMessage(null);
    setScanDir(activeContext().view?.path ?? "");
    void scanCleanup()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [isOpen]);

  const catTotal = useMemo(
    () =>
      (categories ?? [])
        .filter((c) => checkedCats.has(c.id))
        .reduce((sum, c) => sum + c.bytes, 0),
    [categories, checkedCats],
  );

  const junkTotal = useMemo(
    () => (junk ?? []).filter((j) => checkedJunk.has(j.path)).reduce((s, j) => s + j.bytes, 0),
    [junk, checkedJunk],
  );

  if (!isOpen) return null;

  const toggleCat = (id: string) => {
    const next = new Set(checkedCats);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCheckedCats(next);
  };

  const toggleJunk = (path: string) => {
    const next = new Set(checkedJunk);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setCheckedJunk(next);
  };

  const doSystemCleanup = async () => {
    if (checkedCats.size === 0) return;
    const ok = await appConfirm(ja.cleanup.confirmSystem(formatBytes(catTotal)), {
      title: ja.cleanup.title,
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const report = await runCleanup([...checkedCats]);
      setMessage(ja.cleanup.result(formatBytes(report.freedBytes), report.deleted, report.failed));
      const fresh = await scanCleanup();
      setCategories(fresh);
      setCheckedCats(new Set());
    } finally {
      setBusy(false);
    }
  };

  const doJunkScan = async () => {
    setScanningJunk(true);
    setJunk(null);
    try {
      const items = await scanJunk(scanDir);
      setJunk(items);
      setCheckedJunk(new Set(items.map((i) => i.path)));
    } finally {
      setScanningJunk(false);
    }
  };

  const doJunkDelete = async () => {
    const paths = [...checkedJunk];
    if (paths.length === 0) return;
    const ok = await appConfirm(
      ja.cleanup.confirmJunk(paths.length, formatBytes(junkTotal), permanent),
      { title: ja.cleanup.title, danger: true },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const report = await deleteJunk(paths, permanent);
      setMessage(ja.cleanup.result(formatBytes(report.freedBytes), report.deleted, report.failed));
      setJunk((prev) => prev?.filter((j) => !checkedJunk.has(j.path)) ?? null);
      setCheckedJunk(new Set());
      useDirectoryStore.getState().reloadByPath(scanDir);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog cleanup" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.cleanup.title}</div>

        <div className="cleanup-section-title">{ja.cleanup.system}</div>
        {categories === null ? (
          <div className="cleanup-scanning">{ja.cleanup.scanning}</div>
        ) : (
          <div className="cleanup-list">
            {categories.map((c) => (
              <label key={c.id} className="cleanup-row" title={c.path ?? ""}>
                <input
                  type="checkbox"
                  checked={checkedCats.has(c.id)}
                  onChange={() => toggleCat(c.id)}
                />
                <span className="label">{CATEGORY_LABELS[c.id] ?? c.id}</span>
                <span className="sub">{ja.cleanup.itemsOf(c.count, formatBytes(c.bytes))}</span>
              </label>
            ))}
          </div>
        )}
        <div className="cleanup-actions">
          <button
            className="button primary"
            disabled={busy || checkedCats.size === 0}
            onClick={() => void doSystemCleanup()}
          >
            {ja.cleanup.runSystem} ({formatBytes(catTotal)})
          </button>
        </div>

        <div className="cleanup-section-title">{ja.cleanup.folderScan}</div>
        <div className="cleanup-hint" title={scanDir}>
          {ja.cleanup.folderScanHint(scanDir)}
        </div>
        <div className="cleanup-actions">
          <button className="button secondary" disabled={scanningJunk} onClick={() => void doJunkScan()}>
            {scanningJunk ? ja.cleanup.scanning : ja.cleanup.scanButton}
          </button>
          {junk && junk.length > 0 && (
            <span className="cleanup-hint">
              {ja.cleanup.junkFound(junk.length, formatBytes(junk.reduce((s, j) => s + j.bytes, 0)))}
            </span>
          )}
        </div>
        {junk && junk.length === 0 && <div className="cleanup-hint">{ja.cleanup.noJunk}</div>}
        {junk && junk.length > 0 && (
          <>
            <div className="cleanup-list junk">
              {junk.map((j) => (
                <label key={j.path} className="cleanup-row" title={j.path}>
                  <input
                    type="checkbox"
                    checked={checkedJunk.has(j.path)}
                    onChange={() => toggleJunk(j.path)}
                  />
                  <span className={clsx("kind-badge")}>{j.kind}</span>
                  <span className="label">{j.path.slice(scanDir.length + 1) || j.path}</span>
                  <span className="sub">{formatBytes(j.bytes)}</span>
                </label>
              ))}
            </div>
            <div className="cleanup-actions">
              <label className="check">
                <input
                  type="checkbox"
                  checked={permanent}
                  onChange={(e) => setPermanent(e.target.checked)}
                />
                <span style={{ color: permanent ? "var(--color-danger)" : undefined }}>
                  {ja.cleanup.permanent}
                </span>
              </label>
              <button
                className="button primary"
                disabled={busy || checkedJunk.size === 0}
                onClick={() => void doJunkDelete()}
              >
                {ja.cleanup.deleteSelected} ({formatBytes(junkTotal)})
              </button>
            </div>
          </>
        )}

        {message && <div className="cleanup-message">{message}</div>}

        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.cleanup.close}
          </button>
        </div>
      </div>
    </div>
  );
}
