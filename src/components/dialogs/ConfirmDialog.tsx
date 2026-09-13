import { useEffect, useRef } from "react";
import { ja } from "../../i18n/ja";
import { useUiStore } from "../../stores/uiStore";

/** ネイティブMessageBoxの代替となる、テーマ追従のアプリ内確認ダイアログ。
 *  他のダイアログ(クリーンアップ等)の上にも重ねて表示できる独立スロット */
export function ConfirmDialog() {
  const state = useUiStore((s) => s.confirm);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const done = (ok: boolean) => {
    const current = useUiStore.getState().confirm;
    useUiStore.getState().closeConfirm();
    current?.onResult(ok);
  };

  useEffect(() => {
    if (!state) return;
    okRef.current?.focus();
    // グローバルショートカットより先に(capture)拾う
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done(false);
      } else if (e.key === "Enter") {
        e.stopPropagation();
        // フォーカス中のボタンを実行 (←→で選択可能)
        done(document.activeElement !== cancelRef.current);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Tab") {
        e.stopPropagation();
        e.preventDefault();
        if (!useUiStore.getState().confirm?.okOnly) {
          (document.activeElement === okRef.current ? cancelRef : okRef).current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (!state) return null;

  return (
    <div className="dialog-backdrop confirm-layer" onMouseDown={() => done(false)}>
      <div className="dialog confirm-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{state.title}</div>
        <div className="confirm-message">{state.message}</div>
        <div className="dialog-buttons">
          {!state.okOnly && (
            <button ref={cancelRef} className="button secondary" onClick={() => done(false)}>
              {state.cancelLabel ?? ja.dialogs.cancel}
            </button>
          )}
          <button
            ref={okRef}
            className={state.danger ? "button danger" : "button primary"}
            onClick={() => done(true)}
          >
            {state.okLabel ?? ja.dialogs.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
