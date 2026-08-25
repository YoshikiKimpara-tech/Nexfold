import { convertFileSrc } from "@tauri-apps/api/core";
import { readUserThemes } from "../ipc/commands";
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

export interface Theme {
  name: string;
  type: "dark" | "light";
  colors: Record<string, string>;
}

export const BUILTIN_THEMES: Theme[] = [
  darkTheme,
  midnightTheme,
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

export function applyTheme(name: string) {
  const theme = available.find((t) => t.name === name) ?? BUILTIN_THEMES[0];
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.colors)) {
    root.style.setProperty(`--color-${key}`, value);
  }
  root.style.setProperty("color-scheme", theme.type);
}
