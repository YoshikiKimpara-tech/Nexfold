/**
 * JSON のツリー表示 (プレビューの json 用。md の整形表示に相当)。
 * オブジェクト / 配列は折りたたみでき、キー・文字列・数値・真偽値・null を色分けする。
 * 大きいファイルは既定で浅い階層だけ開く。パースできない / 途中で切れている場合はその旨を出す
 * (ヘッダーのボタンでソース表示に切り替えられる)。
 * live=true (編集中の右側ライブ表示) では、入力途中で壊れている間も最後に読めたツリーを出し続け、
 * 上にエラーを添える (1文字打つごとにツリーが消えるのを避ける)。
 */
import { ChevronDown, ChevronRight, FoldVertical, UnfoldVertical } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { ja } from "../../i18n/ja";

type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

/** ノード総数 (描画量と既定の展開深さを決める)。多すぎたら途中で打ち切る */
function countNodes(v: JsonValue, limit: number): number {
  let n = 0;
  const walk = (x: JsonValue) => {
    if (n > limit) return;
    n++;
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return n;
}

const isContainer = (v: JsonValue): v is JsonValue[] | { [k: string]: JsonValue } =>
  v !== null && typeof v === "object";

/** 描画できる上限 (これを超えるとソース表示を案内する) */
const MAX_NODES = 20_000;

export function JsonView({
  text,
  truncated,
  live = false,
}: {
  text: string;
  truncated: boolean;
  live?: boolean;
}) {
  const parsed = useMemo<{ value: JsonValue } | { error: string }>(() => {
    if (truncated) return { error: ja.preview.jsonTooLarge };
    try {
      return { value: JSON.parse(text) as JsonValue };
    } catch (e) {
      return { error: ja.preview.jsonInvalid(e instanceof Error ? e.message : String(e)) };
    }
  }, [text, truncated]);

  // 最後に読めた値 (live のときだけ使う)
  const lastGoodRef = useRef<{ value: JsonValue } | null>(null);
  if ("value" in parsed) lastGoodRef.current = parsed;
  const shown = "value" in parsed ? parsed : live ? lastGoodRef.current : null;
  const liveError = shown && "error" in parsed ? parsed.error : null;

  const total = useMemo(() => (shown ? countNodes(shown.value, MAX_NODES) : 0), [shown]);
  // 既定で開く深さ (大きいほど浅く)。「すべて開く / 閉じる」でまとめて変え、個別の開閉は overrides に積む
  const initialDepth = total > 3000 ? 1 : total > 500 ? 2 : 99;
  const [defaultDepth, setDefaultDepth] = useState(initialDepth);
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const isOpen = (path: string, depth: number) => overrides.get(path) ?? depth < defaultDepth;
  const toggle = (path: string, depth: number) =>
    setOverrides((prev) => {
      const next = new Map(prev);
      next.set(path, !isOpen(path, depth));
      return next;
    });

  if (!shown) {
    return <div className="json-view json-notice">{"error" in parsed ? parsed.error : ""}</div>;
  }
  if (total > MAX_NODES) {
    return <div className="json-view json-notice">{ja.preview.jsonTooLarge}</div>;
  }

  const rows: React.ReactNode[] = [];
  const render = (v: JsonValue, path: string, depth: number, key: string | number | null) => {
    const keyNode =
      key === null ? null : (
        <>
          <span className={typeof key === "number" ? "json-index" : "json-key"}>
            {typeof key === "number" ? key : JSON.stringify(key)}
          </span>
          <span className="json-colon">: </span>
        </>
      );
    const style = { "--d": depth } as React.CSSProperties;
    if (!isContainer(v)) {
      const type = v === null ? "null" : typeof v;
      rows.push(
        <div key={path} className="json-row" style={style}>
          <span className="json-caret-spacer" />
          {keyNode}
          <span className={`json-val ${type}`}>{v === null ? "null" : JSON.stringify(v)}</span>
        </div>,
      );
      return;
    }
    const arr = Array.isArray(v);
    const entries: [string | number, JsonValue][] = arr
      ? v.map((x, i) => [i, x])
      : Object.entries(v);
    const open = isOpen(path, depth);
    const [lb, rb] = arr ? ["[", "]"] : ["{", "}"];
    const count = arr ? ja.preview.jsonItems(entries.length) : ja.preview.jsonKeys(entries.length);
    rows.push(
      <div
        key={path}
        className="json-row json-container"
        style={style}
        onClick={() => toggle(path, depth)}
      >
        <span className="json-caret">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        {keyNode}
        <span className="json-brace">{lb}</span>
        {!open && (
          <>
            <span className="json-ellipsis">…</span>
            <span className="json-brace">{rb}</span>
          </>
        )}
        <span className="json-count">{count}</span>
      </div>,
    );
    if (!open) return;
    for (const [k, child] of entries) render(child, `${path}/${String(k)}`, depth + 1, k);
    rows.push(
      <div key={`${path}/$close`} className="json-row" style={style}>
        <span className="json-caret-spacer" />
        <span className="json-brace">{rb}</span>
      </div>,
    );
  };
  render(shown.value, "$", 0, null);

  return (
    <div className="json-view">
      {liveError && <div className="json-live-error">{liveError}</div>}
      <div className="json-toolbar">
        <span className="sub">{ja.preview.jsonNodes(total)}</span>
        <button
          className="icon-button"
          title={ja.preview.jsonExpandAll}
          onClick={() => {
            setDefaultDepth(99);
            setOverrides(new Map());
          }}
        >
          <UnfoldVertical size={14} />
        </button>
        <button
          className="icon-button"
          title={ja.preview.jsonCollapseAll}
          onClick={() => {
            setDefaultDepth(1);
            setOverrides(new Map());
          }}
        >
          <FoldVertical size={14} />
        </button>
      </div>
      <div className="json-tree">{rows}</div>
    </div>
  );
}
