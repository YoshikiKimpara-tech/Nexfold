import darkTheme from "./dark.json";
import lightTheme from "./light.json";

export interface Theme {
  name: string;
  type: "dark" | "light";
  colors: Record<string, string>;
}

export const BUILTIN_THEMES: Theme[] = [darkTheme as Theme, lightTheme as Theme];

// ユーザーテーマ(%APPDATA%のthemesフォルダ)は Phase 7 でここに合流させる
let available: Theme[] = [...BUILTIN_THEMES];

export function registerThemes(themes: Theme[]) {
  available = [...BUILTIN_THEMES, ...themes];
}

export function applyTheme(name: string) {
  const theme = available.find((t) => t.name === name) ?? BUILTIN_THEMES[0];
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.colors)) {
    root.style.setProperty(`--color-${key}`, value);
  }
  root.style.setProperty("color-scheme", theme.type);
}
