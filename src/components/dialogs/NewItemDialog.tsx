import { Folder, FilePlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createNewFileInActiveDir, newFolderInActiveDir } from "../../actions/fileActions";
import { ja } from "../../i18n/ja";
import { listShellNew, type ShellNewType } from "../../ipc/commands";
import { useUiStore } from "../../stores/uiStore";

// 種別一覧はレジストリ由来で変わらないため一度だけ取得する
let cachedTypes: ShellNewType[] | null = null;

/** Ctrl+Shift+N: フォルダー or ファイル種別を選んで新規作成するダイアログ */
export function NewItemDialog() {
  const dialog = useUiStore((s) => s.dialog);
  if (dialog?.kind !== "newItem") return null;
  return <NewItemInner />;
}

function NewItemInner() {
  const closeDialog = useUiStore((s) => s.closeDialog);
  const [types, setTypes] = useState<ShellNewType[]>(cachedTypes ?? []);
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cachedTypes) return;
    void listShellNew()
      .then((t) => {
        cachedTypes = t;
        setTypes(t);
      })
      .catch(() => {});
  }, []);

  // 先頭は「フォルダー」、以降はShellNewの種別。フィルタは全行に効く
  const items = useMemo(() => {
    const all = [{ ext: "", label: ja.dialogs.newItemFolder }, ...types];
    const f = filter.trim().toLowerCase();
    if (!f) return all;
    return all.filter(
      (t) => t.label.toLowerCase().includes(f) || t.ext.toLowerCase().includes(f),
    );
  }, [types, filter]);

  useEffect(() => setIndex(0), [filter]);

  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (item: { ext: string; label: string }) => {
    closeDialog();
    if (item.ext === "") {
      newFolderInActiveDir();
    } else {
      createNewFileInActiveDir(item.ext, item.label);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog new-item-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.dialogs.newItemTitle}</div>
        <input
          autoFocus
          value={filter}
          placeholder={ja.dialogs.newItemFilter}
          spellCheck={false}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              closeDialog();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(items.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && items[index]) {
              e.preventDefault();
              pick(items[index]);
            }
          }}
        />
        <div className="palette-list new-item-list" ref={listRef}>
          {items.map((item, i) => (
            <button
              key={item.ext || "__folder"}
              className={i === index ? "palette-item selected" : "palette-item"}
              onMouseMove={() => setIndex(i)}
              onClick={() => pick(item)}
            >
              {item.ext === "" ? <Folder size={14} /> : <FilePlus size={14} />}
              <span className="palette-name" style={{ maxWidth: "none", flex: 1 }}>
                {item.label}
              </span>
              {item.ext !== "" && <span className="palette-badge">{item.ext}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
