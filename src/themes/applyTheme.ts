import { convertFileSrc } from "@tauri-apps/api/core";
import { readUserThemes } from "../ipc/commands";
import { useSettingsStore } from "../stores/settingsStore";
import amberTheme from "./amber.json";
import azureTheme from "./azure.json";
import crimsonTheme from "./crimson.json";
import darkTheme from "./dark.json";
import draculaTheme from "./dracula.json";
import forestTheme from "./forest.json";
import gruvboxTheme from "./gruvbox.json";
import latteTheme from "./latte.json";
import lightTheme from "./light.json";
import midnightTheme from "./midnight.json";
import monokaiTheme from "./monokai.json";
import nordTheme from "./nord.json";
import sakuraTheme from "./sakura.json";
import solarizedDarkTheme from "./solarized-dark.json";
import solarizedLightTheme from "./solarized-light.json";
import violetTheme from "./violet.json";

export interface Theme {
  name: string;
  type: "dark" | "light";
  colors: Record<string, string>;
}

export const BUILTIN_THEMES: Theme[] = [
  darkTheme,
  midnightTheme,
  azureTheme,
  violetTheme,
  crimsonTheme,
  amberTheme,
  nordTheme,
  draculaTheme,
  gruvboxTheme,
  monokaiTheme,
  forestTheme,
  solarizedDarkTheme,
  lightTheme,
  latteTheme,
  sakuraTheme,
  solarizedLightTheme,
] as Theme[];

let available: Theme[] = [...BUILTIN_THEMES];
let themesDir = "";

export function availableThemes(): Theme[] {
  return available;
}

export function userThemesDir(): string {
  return themesDir;
}

/** %APPDATA%のユーザーテーマとcustom.cssを読み込んで反映する。
 *  戻り値の apply は Copilot のテーマスキルが「切り替えてほしい」と残したテーマ名 (無ければ null) */
export async function loadUserThemes(): Promise<{ apply: string | null }> {
  let apply: string | null = null;
  try {
    const result = await readUserThemes();
    themesDir = result.themesDir;
    apply = result.apply ?? null;
    const users = (result.themes as Theme[]).filter(
      (t) => t.name && t.colors && !BUILTIN_THEMES.some((b) => b.name === t.name),
    );
    available = [...BUILTIN_THEMES, ...users];

    let style = document.getElementById("user-css");
    if (result.customCss) {
      if (!style) {
        style = document.createElement("style");
        style.id = "user-css";
        document.head.appendChild(style);
      }
      style.textContent = result.customCss;
    } else {
      style?.remove();
    }
  } catch {
    // テーマ読込失敗は組み込みテーマで続行
  }
  return { apply };
}

/** Copilot の応答完了後に呼ぶ: ユーザーテーマを読み直し、スキルが `-Apply` で指定したテーマがあればそれに切り替える。
 *  指定が無くても (今のテーマが書き換えられたかもしれないので) 現在のテーマを当て直す */
export async function refreshUserThemesFromChat(): Promise<void> {
  const { apply } = await loadUserThemes();
  const settings = useSettingsStore.getState();
  if (apply && available.some((t) => t.name === apply) && apply !== settings.theme) {
    settings.update({ theme: apply });
  }
  applyTheme(useSettingsStore.getState().theme);
}

/** フォント行の高さ: 既定13px→28px、文字サイズに合わせて広げる */
export function rowHeightFor(fontSize: number): number {
  return Math.max(28, fontSize + 15);
}

export function applyFont(fontFamily: string, fontSize: number) {
  const root = document.documentElement.style;
  if (fontFamily.trim()) root.setProperty("--font-family", fontFamily);
  else root.removeProperty("--font-family");
  root.setProperty("--font-size-base", `${fontSize}px`);
  root.setProperty("--font-size-small", `${Math.max(10, fontSize - 2)}px`);
  root.setProperty("--row-height", `${rowHeightFor(fontSize)}px`);
}

// ---- 背景画像 ----
// CSSの%指定は「画像端とペイン端が揃う範囲」しか動かせず、画像がはみ出すか余白かで
// スライダーの向きも反転してしまう。そのため画像の実寸とペインの実寸から
// ピクセル位置を計算し、端揃えを超えた移動(余白の許容)と一貫した向きを実現する。

let bgState: { posX: number; posY: number; scale: number } | null = null;
let bgImgPath = "";
let bgImgSize: { w: number; h: number } | null = null;
let bgObserver: ResizeObserver | null = null;
let bgObserveRetry = 0;

/** スライダー→ピクセルオフセット。大きいほど画像が右/下へ動く。
 *  25〜75 は「端揃え〜反対の端揃え」の範囲に固定(25=上/左端側、50=中央、75=下/右端側)なので
 *  ペインのリサイズで余白が勝手に出ない。25未満/75超のときだけ端を超えて余白を作れる */
function bgAxisOffset(container: number, image: number, p: number): number {
  const free = container - image;
  const lo = Math.min(0, free);
  const hi = Math.max(0, free);
  if (p < 25) return lo - ((25 - p) / 25) * (container / 2);
  if (p > 75) return hi + ((p - 75) / 25) * (container / 2);
  return lo + ((p - 25) / 50) * (hi - lo);
}

function recomputeBgPosition() {
  if (!bgState) return;
  const root = document.documentElement.style;
  const el = document.querySelector(".app-main");
  if (!el) {
    // レイアウト前の暫定値(観測開始後に再計算される)
    root.setProperty("--bg-image-size", `${bgState.scale}% auto`);
    root.setProperty("--bg-image-position", `${bgState.posX}% ${bgState.posY}%`);
    return;
  }
  const rect = el.getBoundingClientRect();
  // 拡大率はウィンドウ幅基準のピクセル値にする。ペイン幅基準(%)だと
  // サイドバーやペインのリサイズで画像の大きさまで変わってしまうため
  const w = (window.innerWidth * bgState.scale) / 100;
  root.setProperty("--bg-image-size", `${Math.round(w)}px auto`);
  if (!bgImgSize) {
    // 画像寸法の読込完了までは位置のみ暫定(完了後に再計算される)
    root.setProperty("--bg-image-position", `${bgState.posX}% ${bgState.posY}%`);
    return;
  }
  const h = (w * bgImgSize.h) / bgImgSize.w;
  const offX = bgAxisOffset(rect.width, w, bgState.posX);
  const offY = bgAxisOffset(rect.height, h, bgState.posY);
  root.setProperty("--bg-image-position", `${Math.round(offX)}px ${Math.round(offY)}px`);
}

/** サイドバー開閉・ウィンドウリサイズでペイン寸法が変わっても位置を追従させる */
function ensureBgObserver() {
  if (bgObserver) return;
  const el = document.querySelector(".app-main");
  if (!el) {
    // 起動直後はまだレンダリング前のことがあるので出現までリトライ
    if (bgObserveRetry++ < 300) requestAnimationFrame(ensureBgObserver);
    return;
  }
  bgObserver = new ResizeObserver(() => recomputeBgPosition());
  bgObserver.observe(el);
}

/** ファイルリストの背景画像。行のホバー/選択は不透明のままなので視認性を保てる */
export function applyBackground(
  imagePath: string,
  opacity: number,
  posX = 50,
  posY = 50,
  scale = 100,
) {
  const root = document.documentElement.style;
  if (!imagePath.trim()) {
    bgState = null;
    root.removeProperty("--bg-image");
    root.removeProperty("--bg-image-opacity");
    root.removeProperty("--bg-image-position");
    root.removeProperty("--bg-image-size");
    return;
  }
  const clampPos = (v: number) => Math.min(100, Math.max(0, v));
  const clampedScale = Math.min(300, Math.max(50, scale));
  bgState = { posX: clampPos(posX), posY: clampPos(posY), scale: clampedScale };
  root.setProperty("--bg-image", `url("${convertFileSrc(imagePath)}")`);
  root.setProperty("--bg-image-opacity", String(Math.min(1, Math.max(0.05, opacity))));
  if (bgImgPath !== imagePath) {
    bgImgPath = imagePath;
    bgImgSize = null;
    const img = new Image();
    img.onload = () => {
      if (bgImgPath === imagePath && img.naturalWidth > 0) {
        bgImgSize = { w: img.naturalWidth, h: img.naturalHeight };
        recomputeBgPosition();
      }
    };
    img.src = convertFileSrc(imagePath);
  }
  ensureBgObserver();
  recomputeBgPosition();
}

// ---- 彩度調整 ----

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    Math.round(f(h + 1 / 3) * 255),
    Math.round(f(h) * 255),
    Math.round(f(h - 1 / 3) * 255),
  ];
}

function saturate(r: number, g: number, b: number, factor: number): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b);
  return hslToRgb(h, Math.min(1, s * factor), l);
}

/** テーマ色に彩度係数を適用 (1.0 = そのまま)。#hex と rgba() に対応 */
function adjustColor(color: string, factor: number): string {
  const c = color.trim();
  const rgbaMatch = c.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbaMatch) {
    const parts = rgbaMatch[1].split(",").map((x) => parseFloat(x));
    const [nr, ng, nb] = saturate(parts[0], parts[1], parts[2], factor);
    const a = parts.length > 3 ? parts[3] : 1;
    return `rgba(${nr}, ${ng}, ${nb}, ${a})`;
  }
  const hexMatch = c.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const v = parseInt(hexMatch[1], 16);
    const [nr, ng, nb] = saturate((v >> 16) & 255, (v >> 8) & 255, v & 255, factor);
    return `#${((nr << 16) | (ng << 8) | nb).toString(16).padStart(6, "0")}`;
  }
  return color;
}

// 文字色は彩度係数の対象外。彩度の乗った色付き文字はClearTypeのサブピクセル描画で
// 輪郭が滲んで見えるため、テーマ色の影響を受けさせない (背景・アクセント等のみ鮮やかに)
const VIVIDNESS_EXCLUDED = new Set(["text", "text-muted"]);

/** 本文の文字色を最大コントラストへ寄せる:
 *  明るい文字(ダーク系テーマ)は純白、暗い文字(ライト系テーマ)は純黒にしてくっきりさせる */
function crispTextColor(color: string): string {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i);
  if (!hex) return color;
  const v = parseInt(hex[1], 16);
  const lum =
    (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
  return lum >= 0.5 ? "#ffffff" : "#000000";
}

export function applyTheme(name: string, vividness?: number) {
  const theme = available.find((t) => t.name === name) ?? BUILTIN_THEMES[0];
  const settings = useSettingsStore.getState();
  const factor = vividness ?? (settings.themeVividness || 1);
  const mode = settings.textColorMode ?? "auto";
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.colors)) {
    let applied = value;
    if (key === "text") {
      // 全体の文字色はテーマの明暗から白/黒を自動選択 (くっきり表示)
      applied = crispTextColor(value);
      // ペイン(ファイル一覧)内だけは設定で黒/白を固定できる
      root.style.setProperty(
        "--color-text-pane",
        mode === "black" ? "#000000" : mode === "white" ? "#ffffff" : applied,
      );
    } else if (!(factor === 1 || VIVIDNESS_EXCLUDED.has(key))) {
      applied = adjustColor(value, factor);
    }
    root.style.setProperty(`--color-${key}`, applied);
  }
  root.style.setProperty("color-scheme", theme.type);
  // CSS 側で dark/light を分けたいとき用 (例: タスクダイアログのカード色)
  root.dataset.themeType = theme.type;
}
