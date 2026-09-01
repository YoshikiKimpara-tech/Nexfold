import { useEffect, useRef } from "react";
import { ja } from "../../i18n/ja";
import { useUiStore } from "../../stores/uiStore";

export function InputDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const inputRef = useRef<HTMLInputElement>(null);

  const isInput = dialog?.kind === "input";

  useEffect(() => {
    if (!isInput || !inputRef.current) return;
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
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") closeDialog();
          }}
        />
        <div className="dialog-buttons">
          <button className="button secondary" onClick={closeDialog}>
            {ja.dialogs.cancel}
          </button>
          <button className="button primary" onClick={submit}>
            {ja.dialogs.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
