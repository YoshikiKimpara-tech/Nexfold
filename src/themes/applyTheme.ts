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

/** %APPDATA%のユーザーテーマとcustom.cssを読み込んで反映する */
export async function loadUserThemes(): Promise<void> {
  try {
    const result = await readUserThemes();
    themesDir = result.themesDir;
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

/** ファイルリストの背景画像。行のホバー/選択は不透明のままなので視認性を保てる */
export function applyBackground(imagePath: string, opacity: number) {
  const root = document.documentElement.style;
  if (imagePath.trim()) {
    root.setProperty("--bg-image", `url("${convertFileSrc(imagePath)}")`);
    root.setProperty("--bg-image-opacity", String(Math.min(0.6, Math.max(0.05, opacity))));
  } else {
    root.removeProperty("--bg-image");
    root.removeProperty("--bg-image-opacity");
  }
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

export function applyTheme(name: string, vividness?: number) {
  const theme = available.find((t) => t.name === name) ?? BUILTIN_THEMES[0];
  const factor =
    vividness ?? (useSettingsStore.getState().themeVividness || 1);
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.colors)) {
    root.style.setProperty(
      `--color-${key}`,
      factor === 1 ? value : adjustColor(value, factor),
    );
  }
  root.style.setProperty("color-scheme", theme.type);
}
