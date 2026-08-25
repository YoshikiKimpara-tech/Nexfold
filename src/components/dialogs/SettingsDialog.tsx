import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { ja } from "../../i18n/ja";
import { listFonts } from "../../ipc/commands";
import { useSettingsStore } from "../../stores/settingsStore";
import { useUiStore } from "../../stores/uiStore";
import {
  applyBackground,
  applyFont,
  applyTheme,
  availableThemes,
  loadUserThemes,
  userThemesDir,
} from "../../themes/applyTheme";

let fontCache: string[] | null = null;

export function SettingsDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const settings = useSettingsStore();
  const isOpen = dialog?.kind === "settings";
  const [fonts, setFonts] = useState<string[]>(fontCache ?? []);

  useEffect(() => {
    if (!isOpen || fontCache) return;
    void listFonts()
      .then((list) => {
        fontCache = list;
        setFonts(list);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="dialog-backdrop" onMouseDown={closeDialog}>
      <div className="dialog settings" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">{ja.settings.title}</div>

        <div className="settings-row">
          <span>{ja.settings.theme}</span>
          <select
            value={settings.theme}
            onChange={(e) => {
              settings.update({ theme: e.target.value });
              applyTheme(e.target.value);
            }}
          >
            {availableThemes().map((t) => (
              <option key={t.name} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-row">
          <span>{ja.settings.vividness}</span>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              style={{ width: 200 }}
              value={Math.round(settings.themeVividness * 100)}
              onChange={(e) => {
                const themeVividness = Number(e.target.value) / 100;
                settings.update({ themeVividness });
                applyTheme(settings.theme, themeVividness);
              }}
              onDoubleClick={() => {
                settings.update({ themeVividness: 1 });
                applyTheme(settings.theme, 1);
              }}
            />
            <span className="settings-hint" style={{ width: 40 }}>
              {Math.round(settings.themeVividness * 100)}%
            </span>
          </div>
        </div>

        <div className="settings-row">
          <span>{ja.settings.userThemes}</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="button secondary"
              onClick={() => void openPath(userThemesDir())}
            >
              {ja.settings.openThemeFolder}
            </button>
            <button
              className="button secondary"
              onClick={() =>
                void loadUserThemes().then(() => applyTheme(useSettingsStore.getState().theme))
              }
            >
              {ja.settings.reloadThemes}
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span>{ja.settings.font}</span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <select
              style={{ width: 180, fontFamily: settings.fontFamily || undefined }}
              value={settings.fontFamily}
              onChange={(e) => {
                const fontFamily = e.target.value;
                settings.update({ fontFamily });
                applyFont(fontFamily, settings.fontSize);
              }}
            >
              <option value="">{ja.settings.fontPlaceholder}</option>
              {fonts.map((f) => (
                <option key={f} value={f} style={{ fontFamily: f }}>
                  {f}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={10}
              max={24}
              style={{ width: 60 }}
              value={settings.fontSize}
              onChange={(e) => {
                const fontSize = Math.max(10, Math.min(24, Number(e.target.value) || 13));
                settings.update({ fontSize });
                applyFont(settings.fontFamily, fontSize);
              }}
            />
            <span className="settings-hint">px</span>
          </div>
        </div>

        <div className="settings-row">
          <span>{ja.settings.background}</span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              className="button secondary"
              onClick={() =>
                void open({
                  filters: [
                    { name: ja.settings.backgroundImages, extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] },
                  ],
                }).then((file) => {
                  if (typeof file === "string") {
                    settings.update({ backgroundImage: file });
                    applyBackground(file, settings.backgroundOpacity);
                  }
                })
              }
            >
              {ja.settings.backgroundSelect}
            </button>
            {settings.backgroundImage && (
              <>
                <input
                  type="range"
                  min={5}
                  max={60}
                  value={Math.round(settings.backgroundOpacity * 100)}
                  title={ja.settings.backgroundOpacity}
                  onChange={(e) => {
                    const backgroundOpacity = Number(e.target.value) / 100;
                    settings.update({ backgroundOpacity });
                    applyBackground(settings.backgroundImage, backgroundOpacity);
                  }}
                />
                <button
                  className="button secondary"
                  onClick={() => {
                    settings.update({ backgroundImage: "" });
                    applyBackground("", 0);
                  }}
                >
                  {ja.settings.backgroundClear}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="settings-row">
          <span>{ja.settings.confirmDrop}</span>
          <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={settings.confirmDrop}
              onChange={(e) => settings.update({ confirmDrop: e.target.checked })}
            />
            {ja.settings.confirmDropLabel}
          </label>
        </div>

        <div className="settings-row">
          <span>{ja.settings.paneDivider}</span>
          <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={settings.paneDividerVisible}
              onChange={(e) => settings.update({ paneDividerVisible: e.target.checked })}
            />
            {ja.settings.paneDividerLabel}
          </label>
        </div>

        <div className="settings-row">
          <span>{ja.settings.columns}</span>
          <div className="settings-checks">
            {settings.columns.map((c) => (
              <label key={c.key} className="check">
                <input
                  type="checkbox"
                  checked={c.visible}
                  onChange={(e) =>
                    settings.update({
                      columns: settings.columns.map((x) =>
                        x.key === c.key ? { ...x, visible: e.target.checked } : x,
                      ),
                    })
                  }
                />
                {ja.columns[c.key]}
              </label>
            ))}
          </div>
        </div>

        <div className="settings-row" style={{ alignItems: "flex-start" }}>
          <span>
            {ja.settings.hiddenMenu}
            <div className="settings-hint">{ja.settings.hiddenMenuHint}</div>
          </span>
          <textarea
            className="settings-textarea"
            rows={4}
            spellCheck={false}
            defaultValue={settings.hiddenMenuItems.join("\n")}
            onBlur={(e) =>
              settings.update({
                hiddenMenuItems: e.target.value
                  .split("\n")
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </div>

        <div className="dialog-buttons">
          <button className="button primary" onClick={closeDialog}>
            {ja.dialogs.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
