import { readUserThemes } from "../ipc/commands";
import darkTheme from "./dark.json";
import lightTheme from "./light.json";

export interface Theme {
  name: string;
  type: "dark" | "light";
  colors: Record<string, string>;
}

export const BUILTIN_THEMES: Theme[] = [darkTheme as Theme, lightTheme as Theme];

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

export function applyTheme(name: string) {
  const theme = available.find((t) => t.name === name) ?? BUILTIN_THEMES[0];
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.colors)) {
    root.style.setProperty(`--color-${key}`, value);
  }
  root.style.setProperty("color-scheme", theme.type);
}
