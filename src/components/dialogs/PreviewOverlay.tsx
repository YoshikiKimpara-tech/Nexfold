import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import DOMPurify from "dompurify";
import { Code, Copy, Eye, FileText, Maximize2, Minimize2, Presentation, Search, X } from "lucide-react";
import { marked } from "marked";
import { useEffect, useMemo, useRef, useState } from "react";
import { ja } from "../../i18n/ja";
import {
  openPathShell,
  pptxSlideCount,
  pptxSlideText,
  previewKeysStart,
  previewKeysStop,
  previewHostResize,
  previewHostSlide,
  previewHostSlideDelta,
  previewHostStart,
  previewHostStop,
  readTextPreview,
  setClipboardText,
  type TextPreview,
} from "../../ipc/commands";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useUiStore } from "../../stores/uiStore";
import { formatBytes } from "../../utils/format";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif"]);
// Windowsのプレビューハンドラ (Office同梱) に任せる形式
const NATIVE_EXTS = new Set(["ppt", "pptx", "pps", "ppsx"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "avi"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac"]);
const TEXT_EXTS = new Set([
  "txt", "md", "json", "js", "ts", "tsx", "jsx", "rs", "py", "java", "c", "cpp", "h", "hpp",
  "cs", "go", "rb", "php", "html", "css", "scss", "xml", "yml", "yaml", "toml", "ini", "log",
  "csv", "tsv", "bat", "cmd", "ps1", "sh", "sql", "gitignore", "env", "conf", "properties",
]);

/** pdf.js による自前PDFビューア。DOMなのでキー操作・スクロールが素直に効く */
function PdfView({ src }: { src: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const zoomRef = useRef(1); // ホイール操作中の目標倍率
  const renderedZoomRef = useRef(1); // 実描画済みの倍率
  // ズーム確定時の再レイアウト処理 (ロード完了後にセットされる)
  const relayoutRef = useRef<(() => void) | null>(null);

  // Ctrl+ホイールで拡大縮小。即時はCSS zoomで反映し、操作が止まったら実解像度で描き直す
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const next = Math.min(
        4,
        Math.max(0.4, zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1)),
      );
      zoomRef.current = next;
      innerRef.current?.style.setProperty("zoom", String(next / renderedZoomRef.current));
      clearTimeout(timer);
      timer = setTimeout(() => relayoutRef.current?.(), 250);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("wheel", onWheel);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let doc: { destroy: () => unknown } | null = null;
    let io: IntersectionObserver | null = null;
    zoomRef.current = 1;
    renderedZoomRef.current = 1;
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdfjs.getDocument({ url: src });
      doc = task;
      const loaded = await task.promise;
      const outer = containerRef.current;
      const container = innerRef.current;
      if (cancelled || !outer || !container) return;
      container.innerHTML = "";
      container.style.setProperty("zoom", "1");
      const baseWidth = Math.min(outer.clientWidth - 28, 1200); // 倍率1のページ幅
      const pageWidthOf = (z: number) => baseWidth * z;

      // ページのプレースホルダを並べ、見えたものだけレンダリングする
      const first = await loaded.getPage(1);
      const vp1 = first.getViewport({ scale: 1 });
      const defaultAspect = vp1.height / vp1.width;
      for (let i = 1; i <= loaded.numPages; i++) {
        const holder = document.createElement("div");
        holder.className = "pdf-page";
        holder.dataset.page = String(i);
        holder.dataset.aspect = String(defaultAspect);
        holder.style.minHeight = `${pageWidthOf(1) * defaultAspect}px`;
        holder.style.width = `${pageWidthOf(1)}px`;
        container.appendChild(holder);
      }

      // 1ページを現在の倍率で描画し、完成してから中身を差し替える (点滅させない)
      const renderPage = async (el: HTMLElement) => {
        const want = renderedZoomRef.current;
        if (el.dataset.renderedZoom === String(want) || el.dataset.renderingZoom === String(want))
          return;
        el.dataset.renderingZoom = String(want);
        try {
          const pageWidth = pageWidthOf(want);
          const page = await loaded.getPage(Number(el.dataset.page));
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const cssScale = pageWidth / base.width;
          const cssVp = page.getViewport({ scale: cssScale });
          const vp = page.getViewport({ scale: cssScale * window.devicePixelRatio });
          const canvas = document.createElement("canvas");
          canvas.width = vp.width;
          canvas.height = vp.height;
          canvas.style.width = `${pageWidth}px`;
          canvas.style.height = `${cssVp.height}px`;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
          // テキストレイヤー: 透明な文字を重ねて選択・コピーできるようにする
          const textDiv = document.createElement("div");
          textDiv.className = "pdf-text-layer";
          textDiv.style.setProperty("--scale-factor", String(cssScale));
          const textLayer = new pdfjs.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textDiv,
            viewport: cssVp,
          });
          await textLayer.render();
          // 選択ドラッグの暴れ防止 (pdf.js公式のendOfContentパターン)
          const eoc = document.createElement("div");
          eoc.className = "pdf-end-of-content";
          textDiv.appendChild(eoc);
          // ズームがさらに変わっていたら破棄 (次の描画に任せる)
          if (cancelled || renderedZoomRef.current !== want) return;
          el.dataset.aspect = String(base.height / base.width);
          el.style.minHeight = "";
          el.style.width = `${pageWidth}px`;
          el.style.height = `${cssVp.height}px`;
          el.replaceChildren(canvas, textDiv);
          el.dataset.renderedZoom = String(want);
        } finally {
          delete el.dataset.renderingZoom;
        }
      };

      io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            void renderPage(en.target as HTMLElement).catch(() => {});
          }
        },
        { root: outer, rootMargin: "800px" },
      );
      for (const el of container.children) io.observe(el);

      // ズーム確定: 旧描画をCSSで新寸法に引き伸ばしたままレイアウトし直し、
      // 見えているページから順に実解像度で描き替える (中身は完成後に差し替え)
      relayoutRef.current = () => {
        if (cancelled) return;
        const z = zoomRef.current;
        const prev = renderedZoomRef.current;
        renderedZoomRef.current = z;
        const ratio = outer.scrollTop / Math.max(1, outer.scrollHeight);
        for (const el of container.children as HTMLCollectionOf<HTMLElement>) {
          const pw = pageWidthOf(z);
          const ph = pw * Number(el.dataset.aspect ?? defaultAspect);
          el.style.width = `${pw}px`;
          if (el.dataset.renderedZoom) {
            el.style.height = `${ph}px`;
            // 旧倍率のcanvas/テキストレイヤーをCSSで新寸法へ (差し替えまでのつなぎ)
            const canvas = el.querySelector("canvas");
            if (canvas) {
              canvas.style.width = `${pw}px`;
              canvas.style.height = `${ph}px`;
            }
            const tl = el.querySelector<HTMLElement>(".pdf-text-layer");
            const tlZoom = Number(el.dataset.renderedZoom) || prev;
            tl?.style.setProperty("zoom", String(z / tlZoom));
          } else {
            el.style.minHeight = `${ph}px`;
          }
        }
        container.style.setProperty("zoom", "1");
        outer.scrollTop = ratio * outer.scrollHeight;
        // 監視し直して、見えているページの再描画を発火させる
        for (const el of container.children) {
          io?.unobserve(el);
          io?.observe(el);
        }
      };
    })().catch(() => {
      if (!cancelled) setError(true);
    });
    // 選択中フラグ (endOfContentの当たり判定を広げ、ドラッグ選択を安定させる)
    const el = containerRef.current;
    const onDown = (e: MouseEvent) => {
      if (e.button === 0) el?.classList.add("pdf-selecting");
      // ホイールクリックのドラッグでパン (拡大時の移動用)
      if (e.button === 1 && el) {
        e.preventDefault(); // 既定のオートスクロールを止める
        const sx = e.clientX;
        const sy = e.clientY;
        const sl = el.scrollLeft;
        const st = el.scrollTop;
        el.classList.add("pdf-panning");
        const move = (me: MouseEvent) => {
          el.scrollLeft = sl - (me.clientX - sx);
          el.scrollTop = st - (me.clientY - sy);
        };
        const up = () => {
          el.classList.remove("pdf-panning");
          window.removeEventListener("mousemove", move);
          window.removeEventListener("mouseup", up);
        };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
      }
    };
    const onUp = () => el?.classList.remove("pdf-selecting");
    el?.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    return () => {
      cancelled = true;
      relayoutRef.current = null;
      io?.disconnect();
      void doc?.destroy();
      el?.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
    };
  }, [src]);

  if (error) return <div className="preview-unsupported">{ja.preview.unsupported}</div>;
  return (
    <div className="preview-pdf-view" ref={containerRef}>
      <div className="pdf-inner" ref={innerRef} />
    </div>
  );
}

/** テーマの背景色が暗いか (mermaidの配色切替用) */
function isDarkTheme(): boolean {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--color-bg").trim();
  const m = /^#([0-9a-f]{6})$/i.exec(bg);
  if (!m) return true;
  const v = parseInt(m[1], 16);
  const lum =
    (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
  return lum < 0.5;
}

/** Markdownを整形して安全なHTMLにする。相対パスの画像はファイルのある場所から解決する */
function renderMarkdown(md: string, filePath: string): string {
  const html = DOMPurify.sanitize(marked.parse(md, { async: false }));
  const dir = filePath.slice(0, filePath.lastIndexOf("\\"));
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const img of doc.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (src && !/^(https?:|data:)/i.test(src)) {
      img.setAttribute("src", convertFileSrc(`${dir}\\${src.replace(/\//g, "\\")}`));
    }
  }
  return doc.body.innerHTML;
}

export function PreviewOverlay() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const isOpen = dialog?.kind === "preview";
  const [text, setText] = useState<TextPreview | null>(null);
  const [mdRaw, setMdRaw] = useState(false); // md: 整形表示(false) / ソース表示(true)
  // どうせ背後は見ないので既定でウィンドウいっぱいに表示 (ボタンでコンパクトへ切替可)
  const [maximized, setMaximized] = useState(true);
  const [nativeError, setNativeError] = useState(false);
  const nativeRef = useRef<HTMLDivElement>(null);
  const htmlRef = useRef<HTMLIFrameElement>(null);
  // スライド番号表示 (pptx/ppsx のみ。総数はzipから、現在位置はスクロール率から推定)
  const [slideTotal, setSlideTotal] = useState<number | null>(null);
  const [slideCurrent, setSlideCurrent] = useState(1);
  // keydownハンドラから最新のスライド番号を読むためのref (stateはクロージャで古くなる)
  const slideCurrentRef = useRef(1);
  // パワポ: スライド表示 ⇔ テキスト表示 (選択コピー用) の切替
  const [pptxTextMode, setPptxTextMode] = useState(false);
  const [pptxText, setPptxText] = useState("");
  const [find, setFind] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const mdRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const jumpedRef = useRef(false);

  // 検索語の一致位置(先頭2000件まで)
  const matches = useMemo(() => {
    if (!find.trim() || !text) return [];
    const hay = text.text.toLowerCase();
    const needle = find.toLowerCase();
    const idxs: number[] = [];
    let i = 0;
    while ((i = hay.indexOf(needle, i)) !== -1 && idxs.length < 2000) {
      idxs.push(i);
      i += needle.length;
    }
    return idxs;
  }, [find, text]);

  const gotoMatch = (n: number) => {
    const ta = textRef.current;
    if (!ta || matches.length === 0 || !text) return;
    const idx = ((n % matches.length) + matches.length) % matches.length;
    setMatchIdx(idx);
    const pos = matches[idx];
    ta.setSelectionRange(pos, pos + find.length);
    // 一致行が見えるようスクロール(折り返しなし前提で行番号から算出)
    const style = getComputedStyle(ta);
    const lineHeight =
      parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 18;
    const line = text.text.slice(0, pos).split("\n").length - 1;
    ta.scrollTop = Math.max(0, line * lineHeight - ta.clientHeight / 3);
    if (backdropRef.current) {
      backdropRef.current.scrollTop = ta.scrollTop;
      backdropRef.current.scrollLeft = ta.scrollLeft;
    }
  };

  const ext = isOpen ? dialog.ext : "";
  const path = isOpen ? dialog.path : "";
  // 拡張子なし ("log" のようなファイル) もテキストとして開いてみる
  // (実体がバイナリなら read_text_preview 側の判定で「プレビューできません」を出す)
  const isText = TEXT_EXTS.has(ext) || ext === "";
  const isNative = NATIVE_EXTS.has(ext);
  // htmlはレンダリング表示 (mdRaw=trueでソース表示に切替)
  const isHtml = ext === "html" || ext === "htm";
  const showHtml = isHtml && !mdRaw && text != null && !text.binary;
  // mdは既定でMarkdown整形表示 (ヘッダーのボタンでソース表示と切替可能)
  const showMarkdown = ext === "md" && !mdRaw && text != null && !text.binary;
  const isRenderableSource = ext === "md" || isHtml;

  // html: srcdocで描画すると親からスクロール制御できる (↑↓キー対応のため)。
  // 相対パスの画像等はファイルの場所を<base>で指す
  const htmlDoc = useMemo(() => {
    if (!showHtml || !text) return "";
    const dir = path.slice(0, path.lastIndexOf("\\") + 1);
    return `<base href="${convertFileSrc(dir)}/">` + text.text;
  }, [showHtml, text, path]);

  // パワポ: 現在のスライドのテキストを抽出してコピー (ハンドラは選択非対応のため)
  const copySlideText = () => {
    const slide = slideCurrentRef.current;
    void pptxSlideText(path, slide)
      .then(async (text) => {
        await setClipboardText(text);
        useFileOpsStore.getState().finishOp("", ja.preview.slideTextCopied(slide));
      })
      .catch((e) => useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(e))));
  };

  // パワポ表示中はフォーカスがWebView外へ移ることがあり、Space/Escが届かなくなる。
  // ネイティブ側の低レベルキーフックで拾って閉じる (クリック後の↑↓移動も担う)
  useEffect(() => {
    if (!isOpen || !isNative) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    let keysGen: number | null = null;
    void listen<number>("preview:key", (e) => {
      const vk = e.payload;
      if (vk === 0x20 || vk === 0x1b) {
        closeDialog();
      } else if (isNative && vk === 0x09) {
        // Tab: テキスト並列表示の切替 (スライドクリック後でも効くようフック経由でも拾う)
        setPptxTextMode((v) => !v);
      } else if (isNative && (vk === 0x26 || vk === 0x21)) {
        void previewHostSlideDelta(-1).catch(() => {});
      } else if (isNative && (vk === 0x28 || vk === 0x22)) {
        void previewHostSlideDelta(1).catch(() => {});
      }
    }).then((f) => {
      unlisten = f;
      if (disposed) f();
    });
    previewKeysStart(isNative)
      .then((gen) => {
        keysGen = gen;
        if (disposed) void previewKeysStop(gen).catch(() => {});
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
      if (keysGen != null) void previewKeysStop(keysGen).catch(() => {});
    };
  }, [isOpen, isNative, ext, closeDialog]);
  const markdownHtml = useMemo(
    () => (showMarkdown && text ? renderMarkdown(text.text, path) : ""),
    [showMarkdown, text, path],
  );

  // ```mermaid ブロックを図としてレンダリングする (mermaid本体は必要時のみ遅延読込)
  useEffect(() => {
    const el = mdRef.current;
    if (!showMarkdown || !el) return;
    const blocks = [...el.querySelectorAll("code.language-mermaid")];
    if (blocks.length === 0) return;
    let canceled = false;
    void (async () => {
      const { default: mermaid } = await import("mermaid");
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: isDarkTheme() ? "dark" : "default",
      });
      for (let i = 0; i < blocks.length; i++) {
        if (canceled) return;
        const id = `md-mermaid-${Date.now()}-${i}`;
        try {
          const { svg } = await mermaid.render(id, blocks[i].textContent ?? "");
          if (canceled) return;
          const wrap = document.createElement("div");
          wrap.className = "mermaid-diagram";
          wrap.innerHTML = svg;
          blocks[i].closest("pre")?.replaceWith(wrap);
        } catch {
          // 構文エラーはコードブロックのまま表示。renderが残す一時要素は掃除する
          document.getElementById(id)?.remove();
        }
      }
    })();
    return () => {
      canceled = true;
    };
  }, [markdownHtml, showMarkdown]);

  // クリック不要で最初から↑↓キーが効くようフォーカスを移す(描画後にリトライ)
  useEffect(() => {
    if (!isOpen) return;
    const wantTextarea = isText && !showMarkdown && !showHtml;
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      if (wantTextarea && textRef.current) {
        textRef.current.focus();
        textRef.current.setSelectionRange(0, 0);
        if (document.activeElement === textRef.current || tries > 10) clearInterval(timer);
      } else if (!wantTextarea) {
        bodyRef.current?.focus();
        clearInterval(timer);
      } else if (tries > 10) {
        clearInterval(timer);
      }
    }, 60);
    return () => clearInterval(timer);
  }, [isOpen, isText, showMarkdown, showHtml, text != null]);

  // ネイティブプレビュー (PowerPoint等): 表示位置の子ウィンドウにハンドラを埋め込む
  // (テキスト表示中もホストは生かしたまま画面外に寄せ、スライド位置を保つ)
  useEffect(() => {
    if (!isOpen || !isNative) return;
    setNativeError(false);
    slideCurrentRef.current = 1;
    // スライド総数 (pptx/ppsx はzipなので数えられる。旧形式は0が返り非表示)
    void pptxSlideCount(path)
      .then((n) => setSlideTotal(n > 0 ? n : null))
      .catch(() => {});
    const rectOf = () => {
      const r = nativeRef.current!.getBoundingClientRect();
      const s = window.devicePixelRatio;
      return {
        x: Math.round(r.x * s),
        y: Math.round(r.y * s),
        w: Math.round(r.width * s),
        h: Math.round(r.height * s),
      };
    };
    let disposed = false;
    let hostGen: number | null = null;
    // レイアウト確定後に開始
    const timer = setTimeout(() => {
      if (!nativeRef.current) return;
      const r = rectOf();
      previewHostStart(path, r.x, r.y, r.w, r.h, window.devicePixelRatio)
        .then((gen) => {
          hostGen = gen;
          // 開始完了前にクリーンアップ済みなら自分の分だけ止める
          if (disposed) void previewHostStop(gen).catch(() => {});
        })
        .catch(() => {
          if (!disposed) setNativeError(true);
        });
    }, 50);
    const onResize = () => {
      if (!nativeRef.current) return;
      const r = rectOf();
      void previewHostResize(r.x, r.y, r.w, r.h, window.devicePixelRatio).catch(() => {});
    };
    window.addEventListener("resize", onResize);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      // 世代付きstop: StrictModeの二重実行でも新しいセッションを壊さない
      if (hostGen != null) void previewHostStop(hostGen).catch(() => {});
    };
  }, [isOpen, isNative, path]);

  // 現在のスライド番号 (ハンドラ内スクロールバーの値 = スライド番号。ホイールにも追従)
  useEffect(() => {
    if (!isOpen || !isNative) return;
    const timer = setInterval(() => {
      previewHostSlide()
        .then(([current, total]) => {
          if (total >= 1) {
            slideCurrentRef.current = Math.round(current);
            setSlideCurrent(Math.round(current));
            setSlideTotal(Math.round(total));
          }
        })
        .catch(() => {});
    }, 400);
    return () => clearInterval(timer);
  }, [isOpen, isNative]);

  // テキスト表示: 現在のスライドのテキストを取得 (↑↓での移動にも追従)
  useEffect(() => {
    if (!isOpen || !isNative || !pptxTextMode) return;
    void pptxSlideText(path, slideCurrent)
      .then(setPptxText)
      .catch(() => setPptxText(ja.preview.unsupported));
  }, [isOpen, isNative, pptxTextMode, slideCurrent, path]);

  // 最大化・テキスト表示切替でネイティブ領域を追従させる
  useEffect(() => {
    if (!isOpen || !isNative) return;
    const timer = setTimeout(() => {
      const el = nativeRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const s = window.devicePixelRatio;
      void previewHostResize(
        Math.round(r.x * s),
        Math.round(r.y * s),
        Math.round(r.width * s),
        Math.round(r.height * s),
        s,
      ).catch(() => {});
    }, 60);
    return () => clearTimeout(timer);
  }, [maximized, pptxTextMode, isOpen, isNative]);

  useEffect(() => {
    setText(null);
    setFind("");
    setMatchIdx(0);
    setMdRaw(false);
    setMaximized(true);
    setSlideTotal(null);
    setSlideCurrent(1);
    setPptxTextMode(false);
    setPptxText("");
    if (!isOpen || !isText) return;
    void readTextPreview(path)
      .then(setText)
      .catch(() => setText({ text: ja.preview.unsupported, truncated: false }));
  }, [isOpen, path, isText]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inFindInput = target === findRef.current;
      // Ctrl+F で検索欄へ
      if (e.ctrlKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        e.stopPropagation();
        findRef.current?.focus();
        findRef.current?.select();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (inFindInput) {
          // 検索欄では本文へ戻るだけ(プレビューは閉じない)
          textRef.current?.focus();
        } else {
          closeDialog();
        }
        return;
      }
      // パワポ: Tab でテキスト並列表示を切替
      if (isNative && e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        setPptxTextMode((v) => !v);
        return;
      }
      // パワポ: Ctrl+C で現在スライドのテキストをコピー
      if (isNative && e.ctrlKey && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        e.stopPropagation();
        copySlideText();
        return;
      }
      // ネイティブプレビュー (パワポ等): ↑↓/PgUp/PgDn でスライド移動 (テキスト表示も追従)
      if (isNative && ["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === "ArrowDown" || e.key === "PageDown" ? 1 : -1;
        void previewHostSlideDelta(delta).catch(() => {});
        return;
      }
      // PDF (pdf.js): ↑↓/PgUp/PgDn でスクロール
      if (
        ext === "pdf" &&
        ["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key) &&
        !inFindInput
      ) {
        const el = document.querySelector(".preview-pdf-view");
        if (el) {
          e.preventDefault();
          e.stopPropagation();
          const page = el.clientHeight * 0.9;
          const delta =
            e.key === "ArrowDown" ? 80 : e.key === "ArrowUp" ? -80 : e.key === "PageDown" ? page : -page;
          el.scrollBy(0, delta);
        }
        return;
      }
      // HTMLレンダリング表示: ↑↓/PgUp/PgDn でスクロール (srcdocなので親から操作できる)
      if (
        htmlRef.current &&
        ["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key) &&
        !inFindInput
      ) {
        const doc = htmlRef.current.contentDocument;
        const el = doc?.scrollingElement;
        if (el) {
          e.preventDefault();
          e.stopPropagation();
          const page = htmlRef.current.clientHeight * 0.9;
          const delta =
            e.key === "ArrowDown" ? 60 : e.key === "ArrowUp" ? -60 : e.key === "PageDown" ? page : -page;
          el.scrollBy(0, delta);
        }
        return;
      }
      if (e.key === " " && !inFindInput) {
        e.preventDefault();
        // 閉じた直後にショートカット側が同じSpaceで再オープンしないよう伝播を止める
        e.stopPropagation();
        closeDialog();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, closeDialog, isNative, ext, pptxTextMode]);

  if (!isOpen) return null;

  const src = convertFileSrc(path);
  let body;
  if (isNative) {
    // テキスト表示: 現在のスライドの文章をカードで表示 (選択してコピーできる)
    const lines = pptxText.split("\n");
    const titleIdx = lines.findIndex((l) => l.trim());
    const ptTitle = titleIdx >= 0 ? lines[titleIdx].trim() : "";
    const ptBody = titleIdx >= 0 ? lines.slice(titleIdx + 1).join("\n").trim() : "";
    body = nativeError ? (
      <div className="preview-unsupported">{ja.preview.unsupported}</div>
    ) : (
      // テキスト表示ON: スライド(ネイティブ子ウィンドウ)を左に縮め、右にテキストを並べる
      <div className={pptxTextMode ? "pptx-wrap split" : "pptx-wrap"}>
        {/* 実体はこの位置に重ねたネイティブ子ウィンドウ (プレビューハンドラ) が描画する */}
        <div className="preview-native" ref={nativeRef} />
        {pptxTextMode && (
          <div className="pptx-text-panel">
            <div className="pptx-text-slideno">
              {ja.preview.pptxTextSlide(slideCurrent)}
              {slideTotal != null && <span className="total"> / {slideTotal}</span>}
            </div>
            {ptTitle && <h2 className="pptx-text-title">{ptTitle}</h2>}
            <div className="pptx-text-body">{ptBody}</div>
          </div>
        )}
      </div>
    );
  } else if (IMAGE_EXTS.has(ext)) {
    body = <img className="preview-media" src={src} alt={dialog.name} />;
  } else if (VIDEO_EXTS.has(ext)) {
    body = <video className="preview-media" src={src} controls autoPlay={false} />;
  } else if (AUDIO_EXTS.has(ext)) {
    body = <audio src={src} controls style={{ width: 480, maxWidth: "80vw" }} />;
  } else if (ext === "pdf") {
    body = <PdfView src={src} />;
  } else if (isText && text?.binary) {
    body = <div className="preview-unsupported">{ja.preview.unsupported}</div>;
  } else if (showHtml) {
    // ローカルHTMLをレンダリング表示 (スクリプトは無効。srcdocなので↑↓スクロールを親から制御できる)
    body = (
      <iframe
        ref={htmlRef}
        className="preview-pdf"
        sandbox="allow-same-origin"
        srcDoc={htmlDoc}
        title={dialog.name}
        // iframe内クリックでフォーカスが移っても Space/Esc で閉じられるようにする
        onLoad={() => {
          htmlRef.current?.contentDocument?.addEventListener("keydown", (ke) => {
            if (ke.key === " " || ke.key === "Escape") {
              ke.preventDefault();
              closeDialog();
            }
          });
        }}
      />
    );
  } else if (showMarkdown) {
    body = (
      <div
        ref={mdRef}
        className="preview-markdown"
        // marked + DOMPurify でサニタイズ済み。リンクは既定ブラウザで開く
        dangerouslySetInnerHTML={{ __html: markdownHtml }}
        onClick={(e) => {
          const a = (e.target as HTMLElement).closest("a");
          if (a?.href) {
            e.preventDefault();
            if (/^https?:/i.test(a.href)) void openPathShell(a.href).catch(() => {});
          }
        }}
      />
    );
  } else if (isText) {
    const fullText = text
      ? text.text + (text.truncated ? `\n\n${ja.preview.truncated}` : "")
      : "...";
    // ヒットのハイライト層(テキストエリアの文字は透明にし、下の層で描画する)
    let highlightNodes: React.ReactNode = fullText;
    if (matches.length > 0 && text) {
      const nodes: React.ReactNode[] = [];
      let last = 0;
      matches.forEach((pos, i) => {
        if (pos > last) nodes.push(fullText.slice(last, pos));
        nodes.push(
          <mark key={i} className={i === matchIdx ? "hit current" : "hit"}>
            {fullText.slice(pos, pos + find.length)}
          </mark>,
        );
        last = pos + find.length;
      });
      nodes.push(fullText.slice(last));
      highlightNodes = nodes;
    }
    // readonlyテキストエリア: ↑↓スクロール・Shift+矢印選択・Ctrl+Cコピーがそのまま使える
    body = (
      <div className="preview-text-wrap">
        <div className="preview-text preview-text-backdrop" aria-hidden ref={backdropRef}>
          {highlightNodes}
        </div>
        <textarea
          ref={textRef}
          className="preview-text preview-text-input"
          readOnly
          spellCheck={false}
          wrap="off"
          value={fullText}
          onScroll={(e) => {
            const b = backdropRef.current;
            if (b) {
              b.scrollTop = e.currentTarget.scrollTop;
              b.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
        />
      </div>
    );
  } else {
    body = <div className="preview-unsupported">{ja.preview.unsupported}</div>;
  }

  return (
    <div className="dialog-backdrop preview-backdrop" onMouseDown={closeDialog}>
      <div
        className={maximized ? "preview-frame maximized" : "preview-frame"}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="preview-header">
          <span className="label">{dialog.name}</span>
          <span className="sub">
            {formatBytes(dialog.size)} — {ja.preview.hint}
          </span>
          {isNative && slideTotal != null && (
            <span className="sub preview-slide-count">
              {ja.preview.slideOf(slideCurrent, slideTotal)}
            </span>
          )}
          {isNative && slideTotal != null && (
            <button
              className="icon-button"
              title={ja.preview.copySlideText}
              onClick={copySlideText}
            >
              <Copy size={14} />
            </button>
          )}
          {isNative && slideTotal != null && (
            <button
              className="icon-button"
              title={pptxTextMode ? ja.preview.pptxShowSlides : ja.preview.pptxShowText}
              onClick={() => setPptxTextMode((v) => !v)}
            >
              {pptxTextMode ? <Presentation size={14} /> : <FileText size={14} />}
            </button>
          )}
          <button
            className="icon-button"
            title={maximized ? ja.preview.restore : ja.preview.maximize}
            onClick={() => setMaximized((v) => !v)}
          >
            {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button className="icon-button" title={ja.preview.close} onClick={closeDialog}>
            <X size={15} />
          </button>
          {isRenderableSource && text != null && !text.binary && (
            <button
              className="icon-button md-toggle"
              title={mdRaw ? ja.preview.mdRendered : ja.preview.mdSource}
              onClick={() => setMdRaw((v) => !v)}
            >
              {mdRaw ? <Eye size={14} /> : <Code size={14} />}
            </button>
          )}
          {isText && !showMarkdown && !showHtml && (
            <span className="preview-find">
              <Search size={13} />
              <input
                ref={findRef}
                value={find}
                placeholder={ja.preview.findPlaceholder}
                spellCheck={false}
                onChange={(e) => {
                  setFind(e.target.value);
                  setMatchIdx(0);
                  jumpedRef.current = false;
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || matches.length === 0) return;
                  e.preventDefault();
                  if (e.shiftKey) {
                    gotoMatch(matchIdx - 1);
                  } else if (!jumpedRef.current) {
                    gotoMatch(0);
                    jumpedRef.current = true;
                  } else {
                    gotoMatch(matchIdx + 1);
                  }
                }}
              />
              <span className="sub">
                {matches.length > 0 ? `${matchIdx + 1}/${matches.length}` : find ? "0/0" : ""}
              </span>
            </span>
          )}
        </div>
        <div
          className={
            showMarkdown
              ? "preview-body md-mode"
              : isText
                ? "preview-body text-mode"
                : "preview-body"
          }
          ref={bodyRef}
          tabIndex={isText && !showMarkdown ? undefined : -1}
          onMouseDown={() => {
            if (isText && !showMarkdown) setTimeout(() => textRef.current?.focus(), 0);
          }}
        >
          {body}
        </div>
      </div>
    </div>
  );
}
