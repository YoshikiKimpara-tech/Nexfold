import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { readTextPreview } from "../../ipc/commands";
import { useUiStore } from "../../stores/uiStore";
import { formatBytes } from "../../utils/format";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "avi"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac"]);
const TEXT_EXTS = new Set([
  "txt", "md", "json", "js", "ts", "tsx", "jsx", "rs", "py", "java", "c", "cpp", "h", "hpp",
  "cs", "go", "rb", "php", "html", "css", "scss", "xml", "yml", "yaml", "toml", "ini", "log",
  "csv", "tsv", "bat", "cmd", "ps1", "sh", "sql", "gitignore", "env", "conf", "properties",
]);

export function PreviewOverlay() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "preview";
  const [text, setText] = useState<{ text: string; truncated: boolean } | null>(null);

  const ext = isOpen ? dialog.ext : "";
  const path = isOpen ? dialog.path : "";
  const isText = TEXT_EXTS.has(ext);

  useEffect(() => {
    setText(null);
    if (!isOpen || !isText) return;
    void readTextPreview(path)
      .then(setText)
      .catch(() => setText({ text: ja.preview.unsupported, truncated: false }));
  }, [isOpen, path, isText]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        // 閉じた直後にショートカット側が同じSpaceで再オープンしないよう伝播を止める
        e.stopPropagation();
        closeDialog();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, closeDialog]);

  if (!isOpen) return null;

  const src = convertFileSrc(path);
  let body;
  if (IMAGE_EXTS.has(ext)) {
    body = <img className="preview-media" src={src} alt={dialog.name} />;
  } else if (VIDEO_EXTS.has(ext)) {
    body = <video className="preview-media" src={src} controls autoPlay={false} />;
  } else if (AUDIO_EXTS.has(ext)) {
    body = <audio src={src} controls style={{ width: 480, maxWidth: "80vw" }} />;
  } else if (ext === "pdf") {
    body = <iframe className="preview-pdf" src={src} title={dialog.name} />;
  } else if (isText) {
    body = (
      <pre className="preview-text">
        {text ? text.text + (text.truncated ? `\n\n${ja.preview.truncated}` : "") : "..."}
      </pre>
    );
  } else {
    body = <div className="preview-unsupported">{ja.preview.unsupported}</div>;
  }

  return (
    <div className="dialog-backdrop preview-backdrop" onMouseDown={closeDialog}>
      <div className="preview-frame" onMouseDown={(e) => e.stopPropagation()}>
        <div className="preview-header">
          <span className="label">{dialog.name}</span>
          <span className="sub">
            {formatBytes(dialog.size)} — {ja.preview.hint}
          </span>
        </div>
        <div className="preview-body">{body}</div>
      </div>
    </div>
  );
}
