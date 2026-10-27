import { useEffect, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import { useUiStore } from "../../stores/uiStore";

/** Windowsのファイル名に使えない文字 (NTFS/OSの制約。Rust側 validate_name と同一) */
const INVALID_NAME_CHARS = /[\\/:*?"<>|]/;

/** ファイル/フォルダ名の問題点を返す (問題なければ null) */
function nameProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return null; // 空はOKボタン側の既存挙動 (キャンセル扱い) に任せる
  if (INVALID_NAME_CHARS.test(v)) return ja.dialogs.invalidNameChars;
  if (v.endsWith(".") || v.endsWith(" ")) return ja.dialogs.invalidNameTail;
  return null;
}

export function InputDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const inputRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const isInput = dialog?.kind === "input";

  useEffect(() => {
    if (!isInput || !inputRef.current) return;
    setProblem(null);
    const input = inputRef.current;
    input.focus();
    if (dialog.selectBaseName && dialog.initial) {
      const dot = dialog.initial.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : dialog.initial.length);
    } else {
      input.select();
    }
  }, [isInput]);

  if (!isInput) return null;

  const submit = () => {
    const value = inputRef.current?.value.trim() ?? "";
    if (dialog.validateName && nameProblem(value)) return; // 禁止文字入りは確定させない
    closeDialog();
    if (value || dialog.allowEmpty) dialog.onSubmit(value);
  };

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{dialog.title}</div>
        <input
          ref={inputRef}
          defaultValue={dialog.initial}
          placeholder={dialog.placeholder}
          spellCheck={false}
          onChange={(e) => {
            if (dialog.validateName) setProblem(nameProblem(e.target.value));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") closeDialog();
          }}
        />
        {problem && <div className="dialog-input-warning">{problem}</div>}
        <div className="dialog-buttons">
          {dialog.altAction && (
            <button
              className="button secondary alt-action"
              onClick={() => {
                const act = dialog.altAction;
                closeDialog();
                act?.onClick();
              }}
            >
              {dialog.altAction.label}
            </button>
          )}
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          <button className="button primary" disabled={problem != null} onClick={submit}>
            {ja.dialogs.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
