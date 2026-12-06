import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes } from "react";
import clsx from "clsx";
import { ja } from "../../i18n/ja";
import {
  copilotCheck,
  copilotModels,
  isDefaultFolderApp,
  listFonts,
  openPathShell,
  setDefaultFolderApp,
} from "../../ipc/commands";
import { DEFAULT_KEYMAP } from "../../keymap";
import { sendTestReminder } from "../../reminders/taskReminders";
import { useDirectoryStore } from "../../stores/directoryStore";
import { useFileOpsStore } from "../../stores/fileOpsStore";
import { useSettingsStore, type Settings } from "../../stores/settingsStore";
import { useSkillsStore } from "../../stores/skillsStore";
import { appConfirm, useUiStore } from "../../stores/uiStore";
import {
  applyBackground,
  applyFont,
  applyTheme,
  availableThemes,
  loadUserThemes,
  userThemesDir,
} from "../../themes/applyTheme";

let fontCache: string[] | null = null;

/** フィルが右端まで届く自前スタイルのスライダー
 *  (Chromium標準はつまみの半径分トラック端に余白が残って最大値でも塗り切れない) */
function RangeSlider(props: InputHTMLAttributes<HTMLInputElement>) {
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const pct = Math.max(0, Math.min(100, ((Number(props.value) - min) / (max - min || 1)) * 100));
  return (
    <input
      {...props}
      type="range"
      className="slider"
      style={{ ...props.style, "--fill": `${pct}%` } as CSSProperties}
    />
  );
}

/** ショートカット一覧の表示順 */
const SHORTCUT_ORDER = Object.keys(ja.shortcutActions) as (keyof typeof ja.shortcutActions)[];

/** "Alt+ArrowLeft" → "Alt+←" のように表示用に整形 */
function prettyChord(chord: string): string {
  return chord
    .replace("ArrowLeft", "←")
    .replace("ArrowRight", "→")
    .replace("ArrowUp", "↑")
    .replace("ArrowDown", "↓");
}

/** フォルダサイズ計算・隠しファイルの切替はスキャン/一覧に関わるため全タブを読み直す */
function reloadAllViews() {
  const dir = useDirectoryStore.getState();
  for (const [tabId, view] of Object.entries(dir.views)) {
    void dir.load(tabId, view.path);
  }
}

type TabKey = "appearance" | "background" | "view" | "behavior" | "copilot" | "skills" | "shortcuts";

/** 設定 > スキル: Copilot に渡すスキル (SKILL.md + スクリプト) の一覧・追加・削除 */
function SkillsTab() {
  const root = useSkillsStore((s) => s.root);
  const skills = useSkillsStore((s) => s.skills);
  const loading = useSkillsStore((s) => s.loading);
  const loaded = useSkillsStore((s) => s.loaded);
  const error = useSkillsStore((s) => s.error);
  const [busy, setBusy] = useState(false);

  // 開くたびに読み直す (フォルダを直接いじった後も反映されるように)
  useEffect(() => {
    void useSkillsStore.getState().reload();
  }, []);

  const notify = (m: string) => useFileOpsStore.getState().finishOp("", m);

  const addFrom = async (source: string) => {
    setBusy(true);
    try {
      const store = useSkillsStore.getState();
      const info = await store.inspect(source);
      if (store.skills.some((s) => s.name === info.name && !s.builtin)) {
        const ok = await appConfirm(ja.settings.skillsOverwriteConfirm(info.name), {
          title: ja.settings.sectionSkills,
        });
        if (!ok) return;
      }
      await store.add(source, true);
      notify(ja.settings.skillsAdded(info.name));
    } catch (e) {
      notify(ja.settings.skillsError(String(e)));
    } finally {
      setBusy(false);
    }
  };

  const pickFile = () =>
    void open({ filters: [{ name: "SKILL.md", extensions: ["md"] }] }).then((p) => {
      if (typeof p === "string" && p) void addFrom(p);
    });
  const pickDir = () =>
    void open({ directory: true }).then((p) => {
      if (typeof p === "string" && p) void addFrom(p);
    });

  const remove = (name: string) =>
    void appConfirm(ja.settings.skillsRemoveConfirm(name), {
      title: ja.settings.sectionSkills,
      danger: true,
    }).then(async (ok) => {
      if (!ok) return;
      try {
        await useSkillsStore.getState().remove(name);
        notify(ja.settings.skillsRemoved(name));
      } catch (e) {
        notify(ja.settings.skillsError(String(e)));
      }
    });

  return (
    <>
      <div className="settings-hint" style={{ lineHeight: 1.6 }}>
        {ja.settings.skillsIntro}
      </div>
      <div className="skills-list">
        {skills.map((s) => (
          <div key={s.dir} className="skill-row">
            <div className="skill-main">
              <div className="skill-name">
                /{s.name}
                {s.builtin && <span className="palette-badge">{ja.settings.skillsBuiltin}</span>}
              </div>
              {s.description && (
                <div className="skill-desc" title={s.description}>
                  {s.description}
                </div>
              )}
            </div>
            <button
              className="icon-button"
              title={ja.settings.skillsOpenDir}
              onClick={() => void openPathShell(s.dir).catch(() => {})}
            >
              <FolderOpen size={14} />
            </button>
            {!s.builtin && (
              <button
                className="icon-button danger"
                title={ja.settings.skillsRemove}
                onClick={() => remove(s.name)}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
        {skills.length === 0 && (
          <div className="skill-empty">
            {loaded && !loading ? ja.settings.skillsEmpty : ja.settings.skillsLoading}
          </div>
        )}
      </div>
      <div className="skills-actions">
        <button className="button secondary" disabled={busy} onClick={pickFile}>
          {ja.settings.skillsAddFile}
        </button>
        <button className="button secondary" disabled={busy} onClick={pickDir}>
          {ja.settings.skillsAddDir}
        </button>
        <span style={{ flex: 1 }} />
        <button
          className="button secondary"
          disabled={!root}
          onClick={() => void openPathShell(root).catch(() => {})}
        >
          {ja.settings.skillsOpenRoot}
        </button>
        <button
          className="button secondary"
          disabled={loading}
          onClick={() => void useSkillsStore.getState().reload()}
        >
          {ja.settings.skillsReload}
        </button>
      </div>
      <div className="settings-hint">{ja.settings.skillsAddHint}</div>
      {error && (
        <div className="settings-hint" style={{ color: "var(--color-danger)" }}>
          {ja.settings.skillsError(error)}
        </div>
      )}
      <div className="settings-hint" style={{ lineHeight: 1.6 }}>
        {ja.settings.skillsNote}
      </div>
    </>
  );
}

/** Copilot CLIが受け付ける主なモデル (自由入力も可。CLIのバージョンで増減する) */
/** テーマ変数の現在色を #rrggbb で得る (カラーピッカーの初期値用。失敗時はグレー) */
function themeColorHex(cssVar: string): string {
  const el = document.createElement("span");
  el.style.color = `var(${cssVar})`;
  document.body.appendChild(el);
  const m = getComputedStyle(el).color.match(/\d+/g);
  el.remove();
  if (!m || m.length < 3) return "#888888";
  return "#" + m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

/** 吹き出し色の設定行: 背景/文字のカラーピッカー + リセット */
function ChatColorRow({
  label,
  bgKey,
  fgKey,
  bgVar,
}: {
  label: string;
  bgKey: "chatUserBg" | "chatBotBg";
  fgKey: "chatUserFg" | "chatBotFg";
  bgVar: string;
}) {
  const settings = useSettingsStore();
  const bg = settings[bgKey];
  const fg = settings[fgKey];
  return (
    <div className="settings-row">
      <span>
        {label}
        <div className="settings-hint">{ja.settings.chatColorsHint}</div>
      </span>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <span className="settings-hint">{ja.settings.chatColorBg}</span>
          <input
            type="color"
            value={bg || themeColorHex(bgVar)}
            onChange={(e) => settings.update({ [bgKey]: e.target.value })}
          />
        </label>
        <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <span className="settings-hint">{ja.settings.chatColorFg}</span>
          <input
            type="color"
            value={fg || themeColorHex("--color-text")}
            onChange={(e) => settings.update({ [fgKey]: e.target.value })}
          />
        </label>
        {(bg || fg) && (
          <button
            className="button secondary"
            onClick={() => settings.update({ [bgKey]: "", [fgKey]: "" })}
          >
            {ja.settings.chatColorReset}
          </button>
        )}
      </div>
    </div>
  );
}

export function SettingsDialog() {
  const dialog = useUiStore((s) => s.dialog);
  const closeDialog = useUiStore((s) => s.closeDialog);
  const settings = useSettingsStore();
  const isOpen = dialog?.kind === "settings";
  const [fonts, setFonts] = useState<string[]>(fontCache ?? []);
  const [defaultApp, setDefaultApp] = useState(false);
  const [tab, setTab] = useState<TabKey>("appearance");
  // Copilot CLIの疎通確認の結果 (null = 未実行)
  const [copilotStatus, setCopilotStatus] = useState<string | null>(null);
  const [modelsRefreshing, setModelsRefreshing] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // ドラッグで動かした位置 (null = 中央)。背景画像の調整中に脇へどけられるようにする
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const TABS: { key: TabKey; label: string }[] = [
    { key: "appearance", label: ja.settings.sectionAppearance },
    { key: "background", label: ja.settings.sectionBackground },
    { key: "view", label: ja.settings.sectionView },
    { key: "behavior", label: ja.settings.sectionBehavior },
    { key: "copilot", label: ja.settings.sectionCopilot },
    { key: "skills", label: ja.settings.sectionSkills },
    { key: "shortcuts", label: ja.settings.sectionShortcuts },
  ];

  useEffect(() => {
    if (isOpen) {
      setPos(null); // 開き直したら中央に戻す
      void isDefaultFolderApp().then(setDefaultApp).catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || fontCache) return;
    void listFonts()
      .then((list) => {
        fontCache = list;
        setFonts(list);
      })
      .catch(() => {});
  }, [isOpen]);

  // 背景関連の設定を更新し、まとめて画面へ反映する
  const updateBackground = (patch: Partial<Settings>) => {
    settings.update(patch);
    const s = useSettingsStore.getState();
    applyBackground(
      s.backgroundImage,
      s.backgroundOpacity,
      s.backgroundPosX,
      s.backgroundPosY,
      s.backgroundScale,
    );
  };

  // タイトルバーをつかんでダイアログを移動
  const startDrag = (e: React.MouseEvent) => {
    const el = dialogRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const offX = e.clientX - rect.left;
    const offY = e.clientY - rect.top;
    const onMove = (ev: MouseEvent) => {
      setPos({
        x: Math.min(window.innerWidth - 80, Math.max(80 - rect.width, ev.clientX - offX)),
        y: Math.min(window.innerHeight - 40, Math.max(0, ev.clientY - offY)),
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (!isOpen) return null;

  return (
    // 背景画像や配色の調整結果が見えるよう、設定だけは背面を暗くしない
    <div className="dialog-backdrop transparent" onMouseDown={closeDialog}>
      <div
        ref={dialogRef}
        className="dialog settings"
        style={pos ? { position: "fixed", left: pos.x, top: pos.y, margin: 0 } : undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="dialog-title draggable"
          title={ja.settings.dragHint}
          onMouseDown={startDrag}
        >
          {ja.settings.title}
        </div>

        <div className="settings-tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={clsx("settings-tab", { active: tab === t.key })}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="settings-tab-body">
          {tab === "appearance" && (
            <>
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
                  <RangeSlider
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
                <span>{ja.settings.textColor}</span>
                <select
                  value={settings.textColorMode}
                  onChange={(e) => {
                    const textColorMode = e.target.value as Settings["textColorMode"];
                    settings.update({ textColorMode });
                    applyTheme(settings.theme);
                  }}
                >
                  <option value="auto">{ja.settings.textColorAuto}</option>
                  <option value="black">{ja.settings.textColorBlack}</option>
                  <option value="white">{ja.settings.textColorWhite}</option>
                </select>
              </div>

              <div className="settings-row">
                <span>{ja.settings.tasksDialogColor}</span>
                <select
                  value={settings.tasksDialogColor}
                  onChange={(e) =>
                    settings.update({
                      tasksDialogColor: e.target.value as Settings["tasksDialogColor"],
                    })
                  }
                >
                  <option value="gray">{ja.settings.tasksDialogColorGray}</option>
                  <option value="theme">{ja.settings.tasksDialogColorTheme}</option>
                </select>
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
                      void loadUserThemes().then(() =>
                        applyTheme(useSettingsStore.getState().theme),
                      )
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
            </>
          )}

          {tab === "background" && (
            <>
              <div className="settings-row">
                <span>{ja.settings.background}</span>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button
                    className="button secondary"
                    onClick={() =>
                      void open({
                        filters: [
                          {
                            name: ja.settings.backgroundImages,
                            extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
                          },
                        ],
                      }).then((file) => {
                        if (typeof file === "string") updateBackground({ backgroundImage: file });
                      })
                    }
                  >
                    {ja.settings.backgroundSelect}
                  </button>
                  {settings.backgroundImage && (
                    <button
                      className="button secondary"
                      onClick={() => updateBackground({ backgroundImage: "" })}
                    >
                      {ja.settings.backgroundClear}
                    </button>
                  )}
                </div>
              </div>

              {settings.backgroundImage && (
                <>
                  <div className="settings-row">
                    <span>{ja.settings.backgroundOpacity}</span>
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <RangeSlider
                        min={5}
                        max={100}
                        style={{ width: 200 }}
                        value={Math.round(settings.backgroundOpacity * 100)}
                        onChange={(e) =>
                          updateBackground({ backgroundOpacity: Number(e.target.value) / 100 })
                        }
                      />
                      <span className="settings-hint" style={{ width: 40 }}>
                        {Math.round(settings.backgroundOpacity * 100)}%
                      </span>
                    </div>
                  </div>

                  <div className="settings-row">
                    <span>
                      {ja.settings.backgroundScale}
                      <div className="settings-hint">{ja.settings.backgroundScaleHint}</div>
                    </span>
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <RangeSlider
                        min={50}
                        max={300}
                        step={5}
                        style={{ width: 200 }}
                        value={settings.backgroundScale}
                        onChange={(e) =>
                          updateBackground({ backgroundScale: Number(e.target.value) })
                        }
                        onDoubleClick={() => updateBackground({ backgroundScale: 100 })}
                      />
                      <span className="settings-hint" style={{ width: 40 }}>
                        {settings.backgroundScale}%
                      </span>
                    </div>
                  </div>

                  <div className="settings-row">
                    <span>
                      {ja.settings.backgroundPosition}
                      <div className="settings-hint">{ja.settings.backgroundPositionHint}</div>
                    </span>
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      {(
                        [
                          ["backgroundPosX", ja.settings.backgroundPosX],
                          ["backgroundPosY", ja.settings.backgroundPosY],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="check"
                          style={{ display: "flex", alignItems: "center", gap: 6 }}
                        >
                          {label}
                          <RangeSlider
                            min={0}
                            max={100}
                            style={{ width: 110 }}
                            value={settings[key]}
                            title={`${settings[key]}%`}
                            onChange={(e) => updateBackground({ [key]: Number(e.target.value) })}
                            onDoubleClick={() => updateBackground({ [key]: 50 })}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {tab === "view" && (
            <>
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

              <div className="settings-row">
                <span>{ja.settings.folderSize}</span>
                <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={settings.folderSizeEnabled}
                    onChange={(e) => {
                      settings.update({ folderSizeEnabled: e.target.checked });
                      reloadAllViews();
                    }}
                  />
                  {ja.settings.folderSizeLabel}
                </label>
              </div>

              <div className="settings-row">
                <span>{ja.settings.hiddenFiles}</span>
                <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={settings.showHiddenFiles}
                    onChange={(e) => {
                      settings.update({ showHiddenFiles: e.target.checked });
                      reloadAllViews();
                    }}
                  />
                  {ja.settings.hiddenFilesLabel}
                </label>
              </div>

              <div className="settings-row">
                <span>
                  {ja.settings.previewMode}
                  <div className="settings-hint">{ja.settings.previewModeHint}</div>
                </span>
                <select
                  value={settings.previewMode}
                  onChange={(e) =>
                    settings.update({ previewMode: e.target.value as "overlay" | "pane" })
                  }
                >
                  <option value="overlay">{ja.settings.previewModeOverlay}</option>
                  <option value="pane">{ja.settings.previewModePane}</option>
                </select>
              </div>

              <div className="settings-row">
                <span>
                  {ja.settings.splitMode}
                  <div className="settings-hint">{ja.settings.splitModeHint}</div>
                </span>
                <select
                  value={settings.splitMode}
                  onChange={(e) => {
                    const splitMode = e.target.value as "dual" | "quad";
                    // 分割表示中に変えたら、その場で新しい分割のしかたに切り替える
                    settings.update({
                      splitMode,
                      ...(settings.layout !== "single" ? { layout: splitMode } : {}),
                    });
                  }}
                >
                  <option value="dual">{ja.settings.splitModeDual}</option>
                  <option value="quad">{ja.settings.splitModeQuad}</option>
                </select>
              </div>

              <div className="settings-row">
                <span>{ja.settings.paneDirection}</span>
                <select
                  value={settings.paneDirection}
                  onChange={(e) =>
                    settings.update({ paneDirection: e.target.value as "row" | "column" })
                  }
                >
                  <option value="row">{ja.settings.paneDirectionRow}</option>
                  <option value="column">{ja.settings.paneDirectionColumn}</option>
                </select>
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
            </>
          )}

          {tab === "behavior" && (
            <>
              <div className="settings-row">
                <span>
                  {ja.settings.quickOpenHotkey}
                  <div className="settings-hint">{ja.settings.quickOpenHotkeyHint}</div>
                </span>
                <input
                  style={{ width: 160 }}
                  defaultValue={settings.quickOpenHotkey}
                  placeholder="Ctrl+Shift+Space"
                  spellCheck={false}
                  onBlur={(e) => settings.update({ quickOpenHotkey: e.target.value.trim() })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>

              <div className="settings-row">
                <span>
                  {ja.settings.scrapHotkey}
                  <div className="settings-hint">{ja.settings.scrapHotkeyHint}</div>
                </span>
                <input
                  style={{ width: 160 }}
                  defaultValue={settings.scrapHotkey}
                  placeholder="Ctrl+Shift+Insert"
                  spellCheck={false}
                  onBlur={(e) => settings.update({ scrapHotkey: e.target.value.trim() })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>

              <div className="settings-row">
                <span>
                  {ja.settings.defaultApp}
                  <div className="settings-hint">{ja.settings.defaultAppHint}</div>
                </span>
                <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={defaultApp}
                    onChange={(e) =>
                      void setDefaultFolderApp(e.target.checked)
                        .then(setDefaultApp)
                        .catch(() => setDefaultApp(defaultApp))
                    }
                  />
                  {ja.settings.defaultAppLabel}
                </label>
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

              <div className="settings-row" style={{ alignItems: "flex-start" }}>
                <span>
                  {ja.settings.taskReminder}
                  <div className="settings-hint">{ja.settings.taskReminderHint}</div>
                </span>
                <div className="settings-stack">
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={settings.taskReminderEnabled}
                      onChange={(e) => settings.update({ taskReminderEnabled: e.target.checked })}
                    />
                    {ja.settings.taskReminderLabel}
                  </label>
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {ja.settings.taskReminderTime}
                    <input
                      type="time"
                      value={settings.taskReminderTime}
                      disabled={!settings.taskReminderEnabled}
                      onChange={(e) => {
                        if (e.target.value) settings.update({ taskReminderTime: e.target.value });
                      }}
                    />
                  </label>
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={settings.taskReminderTomorrow}
                      disabled={!settings.taskReminderEnabled}
                      onChange={(e) => settings.update({ taskReminderTomorrow: e.target.checked })}
                    />
                    {ja.settings.taskReminderTomorrowLabel}
                  </label>
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {ja.settings.taskReminderRepeat}
                    <select
                      value={settings.taskReminderRepeatMinutes}
                      disabled={!settings.taskReminderEnabled}
                      onChange={(e) =>
                        settings.update({ taskReminderRepeatMinutes: Number(e.target.value) })
                      }
                    >
                      <option value={0}>{ja.settings.taskReminderRepeatNone}</option>
                      {[30, 60, 120, 180, 240, 360].map((m) => (
                        <option key={m} value={m}>
                          {ja.settings.taskReminderRepeatEvery(m)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {ja.settings.taskReminderDismiss}
                    <select
                      value={settings.taskReminderDismissSec}
                      disabled={!settings.taskReminderEnabled}
                      onChange={(e) =>
                        settings.update({ taskReminderDismissSec: Number(e.target.value) })
                      }
                    >
                      {[10, 20, 30, 60, 120].map((s) => (
                        <option key={s} value={s}>
                          {ja.settings.taskReminderDismissAfter(s)}
                        </option>
                      ))}
                      <option value={0}>{ja.settings.taskReminderDismissNever}</option>
                    </select>
                  </label>
                  <label className="check" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {ja.settings.taskReminderStyle}
                    <select
                      value={settings.taskReminderStyle}
                      disabled={!settings.taskReminderEnabled}
                      onChange={(e) =>
                        settings.update({
                          taskReminderStyle: e.target.value as "popup" | "windows",
                        })
                      }
                    >
                      <option value="popup">{ja.settings.taskReminderStylePopup}</option>
                      <option value="windows">{ja.settings.taskReminderStyleWindows}</option>
                    </select>
                  </label>
                  <button
                    className="button secondary"
                    onClick={() =>
                      void sendTestReminder()
                        .then(() => useFileOpsStore.getState().finishOp("", ja.settings.taskReminderTestSent))
                        .catch((e) =>
                          useFileOpsStore
                            .getState()
                            .finishOp("", ja.settings.taskReminderTestFailed(String(e))),
                        )
                    }
                  >
                    {ja.settings.taskReminderTest}
                  </button>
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

            </>
          )}

          {tab === "copilot" && (
            <>
              <div className="settings-row">
                <span>
                  {ja.settings.copilotModel}
                  <div className="settings-hint">{ja.settings.copilotModelHint}</div>
                </span>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select
                    style={{ width: 240 }}
                    value={settings.copilotModel}
                    onChange={(e) => settings.update({ copilotModel: e.target.value })}
                  >
                    <option value="">{ja.settings.copilotModelAuto}</option>
                    {settings.copilotModelList
                      .filter((m) => m.id !== "auto")
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                          {m.description ? ` — ${m.description}` : ""}
                        </option>
                      ))}
                    {settings.copilotModel &&
                      !settings.copilotModelList.some((m) => m.id === settings.copilotModel) && (
                        <option value={settings.copilotModel}>{settings.copilotModel}</option>
                      )}
                  </select>
                  <button
                    className="button secondary"
                    disabled={modelsRefreshing}
                    onClick={() => {
                      setModelsRefreshing(true);
                      setModelsError(null);
                      copilotModels(useSettingsStore.getState().copilotPath)
                        .then((list) => useSettingsStore.getState().update({ copilotModelList: list }))
                        .catch((e) => setModelsError(ja.settings.copilotModelFetchNg(String(e))))
                        .finally(() => setModelsRefreshing(false));
                    }}
                  >
                    {modelsRefreshing
                      ? ja.settings.copilotModelRefreshing
                      : ja.settings.copilotModelRefresh}
                  </button>
                </div>
              </div>
              {modelsError && (
                <div className="settings-hint" style={{ color: "var(--color-danger)" }}>
                  {modelsError}
                </div>
              )}

              <div className="settings-row" style={{ alignItems: "flex-start" }}>
                <span>
                  {ja.settings.copilotPath}
                  <div className="settings-hint">{ja.settings.copilotPathHint}</div>
                </span>
                <input
                  style={{ width: 280 }}
                  defaultValue={settings.copilotPath}
                  placeholder="(自動検出)"
                  spellCheck={false}
                  onBlur={(e) => settings.update({ copilotPath: e.target.value.trim() })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>

              <div className="settings-row" style={{ alignItems: "flex-start" }}>
                <span>
                  {ja.settings.copilotCwdMode}
                  <div className="settings-hint" style={{ maxWidth: 360 }}>
                    {ja.settings.copilotCwdModeHint}
                  </div>
                </span>
                <select
                  value={settings.copilotCwdMode}
                  onChange={(e) =>
                    settings.update({ copilotCwdMode: e.target.value as "fixed" | "target" })
                  }
                >
                  <option value="fixed">{ja.settings.copilotCwdFixed}</option>
                  <option value="target">{ja.settings.copilotCwdTarget}</option>
                </select>
              </div>

              {settings.copilotCwdMode === "fixed" && (
                <div className="settings-row" style={{ alignItems: "flex-start" }}>
                  <span>
                    {ja.settings.copilotFixedDir}
                    <div className="settings-hint">{ja.settings.copilotFixedDirHint}</div>
                  </span>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input
                      key={settings.copilotFixedDir}
                      style={{ width: 220 }}
                      defaultValue={settings.copilotFixedDir}
                      placeholder="%USERPROFILE%"
                      spellCheck={false}
                      onBlur={(e) => settings.update({ copilotFixedDir: e.target.value.trim() })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                    />
                    <button
                      className="button secondary"
                      onClick={() =>
                        void open({
                          directory: true,
                          defaultPath: settings.copilotFixedDir || undefined,
                        }).then((dir) => {
                          if (typeof dir === "string" && dir) {
                            settings.update({ copilotFixedDir: dir });
                          }
                        })
                      }
                    >
                      {ja.settings.copilotFixedDirSelect}
                    </button>
                    {settings.copilotFixedDir && (
                      <button
                        className="button secondary"
                        onClick={() => settings.update({ copilotFixedDir: "" })}
                      >
                        {ja.settings.copilotFixedDirClear}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="settings-row">
                <span>
                  {ja.settings.chatFont}
                  <div className="settings-hint">{ja.settings.chatFontHint}</div>
                </span>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select
                    style={{ width: 180, fontFamily: settings.chatFontFamily || undefined }}
                    value={settings.chatFontFamily}
                    onChange={(e) => settings.update({ chatFontFamily: e.target.value })}
                  >
                    <option value="">{ja.settings.chatFontSameAsApp}</option>
                    {fonts.map((f) => (
                      <option key={f} value={f} style={{ fontFamily: f }}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={10}
                    max={32}
                    style={{ width: 60 }}
                    placeholder={String(settings.fontSize)}
                    value={settings.chatFontSize || ""}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      settings.update({ chatFontSize: v ? Math.max(10, Math.min(32, v)) : 0 });
                    }}
                  />
                  <span className="settings-hint">px</span>
                </div>
              </div>

              <ChatColorRow
                label={ja.settings.chatUserColors}
                bgKey="chatUserBg"
                fgKey="chatUserFg"
                bgVar="--color-bg-secondary"
              />
              <ChatColorRow
                label={ja.settings.chatBotColors}
                bgKey="chatBotBg"
                fgKey="chatBotFg"
                bgVar="--color-bg-selected"
              />

              <div className="settings-row">
                <span>{ja.settings.copilotStatus}</span>
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <button
                    className="button secondary"
                    onClick={() => {
                      setCopilotStatus("...");
                      copilotCheck(useSettingsStore.getState().copilotPath)
                        .then((v) => setCopilotStatus(ja.settings.copilotStatusOk(v)))
                        .catch((e) => setCopilotStatus(ja.settings.copilotStatusNg(String(e))));
                    }}
                  >
                    {ja.settings.copilotStatusCheck}
                  </button>
                  {copilotStatus && (
                    <span className="settings-hint" style={{ wordBreak: "break-all" }}>
                      {copilotStatus}
                    </span>
                  )}
                </div>
              </div>

              <div className="settings-hint" style={{ marginTop: 12, lineHeight: 1.6 }}>
                {ja.settings.copilotNote}
              </div>
            </>
          )}

          {tab === "skills" && <SkillsTab />}

          {tab === "shortcuts" && (
            <div className="shortcut-list" style={{ width: "auto" }}>
              {SHORTCUT_ORDER.map((id) => (
                <div className="shortcut-row" key={id}>
                  <kbd>{prettyChord(settings.keymapOverrides[id] ?? DEFAULT_KEYMAP[id])}</kbd>
                  <span>{ja.shortcutActions[id]}</span>
                </div>
              ))}
              {ja.shortcutExtras.map(([keys, label]) => (
                <div className="shortcut-row" key={keys}>
                  <kbd>{keys}</kbd>
                  <span>{label}</span>
                </div>
              ))}
              {settings.quickOpenHotkey.trim() && (
                <div className="shortcut-row">
                  <kbd>{settings.quickOpenHotkey.trim()}</kbd>
                  <span>{ja.settings.quickOpenShortcutLabel}</span>
                </div>
              )}
              {settings.scrapHotkey.trim() && (
                <div className="shortcut-row">
                  <kbd>{settings.scrapHotkey.trim()}</kbd>
                  <span>{ja.settings.scrapShortcutLabel}</span>
                </div>
              )}
            </div>
          )}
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
