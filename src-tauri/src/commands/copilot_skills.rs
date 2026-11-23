//! Copilot CLI 用「スキル」(SKILL.md + 任意のスクリプト) の管理。
//!
//! スキルはアプリの設定フォルダ `<app_config_dir>/skills/<name>/` に置き、このフォルダを Copilot の
//! `~/.copilot/settings.json` の `skillDirectories` に登録する (`copilot skill add <dir>` が書くのと同じ設定)。
//! 登録フォルダのスキルは ACP サーバーモードでも読み込まれ、`available_commands_update` で
//! `/スキル名` のスラッシュコマンドとしても広告される (プロンプト先頭の `/name 指示` は Copilot 側が
//! ネイティブに展開するので、スキルを探すツール呼び出しの往復が要らない)。
//!
//! - 同梱スキル (タスク / 作業セット): `src-tauri/skills/` を include_str! で埋め込み、テンプレート+パスの
//!   ハッシュが `<skill>/.version` と違うときだけ書き出す。タスク等の JSON を Copilot が手で編集すると
//!   形式を壊しやすいので、読み書きはスキル同梱の PowerShell スクリプトにやらせる
//! - ユーザースキル: 設定画面から SKILL.md / フォルダを選ぶとこのフォルダへコピーされる (`copilot_skill_add`)
//!
//! 以前のバージョンは `~/.copilot/skills/nexfold-*` (個人スキル置き場) に書き出していた。
//! 同名スキルが二重に見えないよう、`.version` 付きの旧フォルダは見つけ次第消す。

use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{AppHandle, Manager};

use crate::commands::copilot_chat::base_command;
use crate::error::AppError;

struct BuiltinSkill {
    /// フォルダ名 (= SKILL.md の name)
    dir: &'static str,
    skill_md: &'static str,
    script_name: &'static str,
    script: &'static str,
    /// スキルフォルダに一緒に置く参照ファイル (相対パス, 内容)。置換はしない
    extra: &'static [(&'static str, &'static str)],
}

/// テーマスキルが「○○をベースに」できるよう、組み込みテーマの JSON を参照用に同梱する
const THEME_REFERENCE: &[(&str, &str)] = &[
    ("reference/dark.json", include_str!("../../../src/themes/dark.json")),
    ("reference/midnight.json", include_str!("../../../src/themes/midnight.json")),
    ("reference/azure.json", include_str!("../../../src/themes/azure.json")),
    ("reference/violet.json", include_str!("../../../src/themes/violet.json")),
    ("reference/crimson.json", include_str!("../../../src/themes/crimson.json")),
    ("reference/amber.json", include_str!("../../../src/themes/amber.json")),
    ("reference/nord.json", include_str!("../../../src/themes/nord.json")),
    ("reference/dracula.json", include_str!("../../../src/themes/dracula.json")),
    ("reference/gruvbox.json", include_str!("../../../src/themes/gruvbox.json")),
    ("reference/monokai.json", include_str!("../../../src/themes/monokai.json")),
    ("reference/forest.json", include_str!("../../../src/themes/forest.json")),
    ("reference/solarized-dark.json", include_str!("../../../src/themes/solarized-dark.json")),
    ("reference/light.json", include_str!("../../../src/themes/light.json")),
    ("reference/latte.json", include_str!("../../../src/themes/latte.json")),
    ("reference/sakura.json", include_str!("../../../src/themes/sakura.json")),
    ("reference/solarized-light.json", include_str!("../../../src/themes/solarized-light.json")),
];

const BUILTIN: &[BuiltinSkill] = &[
    BuiltinSkill {
        dir: "nexfold-tasks",
        skill_md: include_str!("../../skills/nexfold-tasks/SKILL.md"),
        script_name: "tasks.ps1",
        script: include_str!("../../skills/nexfold-tasks/scripts/tasks.ps1"),
        extra: &[],
    },
    BuiltinSkill {
        dir: "nexfold-temp-paths",
        skill_md: include_str!("../../skills/nexfold-temp-paths/SKILL.md"),
        script_name: "temp-paths.ps1",
        script: include_str!("../../skills/nexfold-temp-paths/scripts/temp-paths.ps1"),
        extra: &[],
    },
    BuiltinSkill {
        dir: "nexfold-scraps",
        skill_md: include_str!("../../skills/nexfold-scraps/SKILL.md"),
        script_name: "scraps.ps1",
        script: include_str!("../../skills/nexfold-scraps/scripts/scraps.ps1"),
        extra: &[],
    },
    BuiltinSkill {
        dir: "nexfold-themes",
        skill_md: include_str!("../../skills/nexfold-themes/SKILL.md"),
        script_name: "themes.ps1",
        script: include_str!("../../skills/nexfold-themes/scripts/themes.ps1"),
        extra: THEME_REFERENCE,
    },
];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    /// SKILL.md の frontmatter の name (無ければフォルダ名)。`/name` で呼べる
    pub name: String,
    pub description: String,
    /// スキルフォルダのフルパス
    pub dir: String,
    /// アプリ同梱 (削除・上書き不可)
    pub builtin: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsList {
    /// スキルフォルダ `<app_config_dir>/skills`
    pub root: String,
    pub skills: Vec<SkillInfo>,
}

fn fnv1a(h: &mut u64, s: &str) {
    for b in s.bytes() {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
}

fn is_builtin_name(name: &str) -> bool {
    BUILTIN.iter().any(|b| b.dir.eq_ignore_ascii_case(name))
}

/// アプリのスキルフォルダ `<app_config_dir>/skills`
pub fn skills_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::msg(e.to_string()))?
        .join("skills"))
}

/// 同梱スキルの書き出し + Copilot への登録 + 旧配置の掃除。チャット起動時と一覧取得時に呼ぶ。
/// 失敗してもチャット自体は使えるようにし、エラーは stderr に出すだけにする
pub fn ensure_installed(app: &AppHandle, exe: &str) {
    let (Ok(root), Ok(config_dir)) = (skills_root(app), app.path().app_config_dir()) else {
        return;
    };
    if let Err(e) = install_builtin(&root, &config_dir) {
        eprintln!("[skills] install failed: {e}");
    }
    if let Err(e) = register_dir(&root, exe) {
        eprintln!("[skills] register failed: {e}");
    }
    if let Ok(home) = app.path().home_dir() {
        remove_legacy(&home.join(".copilot").join("skills"));
    }
    // CustomExplorer 時代の名前 (custom-explorer-*) で書き出した同梱スキルは、設定フォルダの移行で
    // 付いてくるので消す (同じ内容が nexfold-* として書き直されている)
    remove_old_named(&root);
}

/// 改名前 (v1.5.8 以前) の同梱スキルのフォルダ名
const OLD_SKILL_DIRS: [&str; 3] = ["custom-explorer-tasks", "custom-explorer-temp-paths", "custom-explorer-themes"];

fn remove_old_named(root: &Path) {
    for name in OLD_SKILL_DIRS {
        let dir = root.join(name);
        if dir.join(".version").is_file() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

fn install_builtin(root: &Path, config_dir: &Path) -> std::io::Result<()> {
    let tasks_json = config_dir.join("tasks.json").to_string_lossy().into_owned();
    let temp_json = config_dir.join("temp-paths.json").to_string_lossy().into_owned();
    let themes_dir = config_dir.join("themes").to_string_lossy().into_owned();
    let scraps_json = config_dir.join("scraps").join("scraps.json").to_string_lossy().into_owned();

    for s in BUILTIN {
        let dir = root.join(s.dir);
        let scripts = dir.join("scripts");
        let script_path = scripts.join(s.script_name);

        // テンプレート + 設置先/データのパスのハッシュ。どれかが変わったときだけ書き直す
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for part in [s.dir, s.skill_md, s.script_name, s.script, &tasks_json, &temp_json, &themes_dir, &scraps_json] {
            fnv1a(&mut h, part);
        }
        for (name, text) in s.extra {
            fnv1a(&mut h, name);
            fnv1a(&mut h, text);
        }
        fnv1a(&mut h, &script_path.to_string_lossy());
        let version = format!("{h:016x}");
        let version_file = dir.join(".version");
        if std::fs::read_to_string(&version_file)
            .map(|v| v.trim() == version)
            .unwrap_or(false)
        {
            continue;
        }

        std::fs::create_dir_all(&scripts)?;
        let fill = |text: &str| {
            text.replace("{{TASKS_JSON}}", &tasks_json)
                .replace("{{TEMP_PATHS_JSON}}", &temp_json)
                .replace("{{THEMES_DIR}}", &themes_dir)
                .replace("{{SCRAPS_JSON}}", &scraps_json)
                .replace("{{SKILL_DIR}}", &dir.to_string_lossy())
                .replace("{{SCRIPT}}", &script_path.to_string_lossy())
        };
        std::fs::write(dir.join("SKILL.md"), fill(s.skill_md))?;
        std::fs::write(&script_path, fill(s.script))?;
        for (name, text) in s.extra {
            let path = dir.join(name);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(path, text)?;
        }
        std::fs::write(&version_file, version)?;
    }
    Ok(())
}

/// 旧バージョンが個人スキル置き場に書いた同梱スキル (`.version` 付き) を消す
fn remove_legacy(personal: &Path) {
    for s in BUILTIN {
        let dir = personal.join(s.dir);
        if dir.join(".version").is_file() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

/// パスの比較 (区切り・末尾区切り・大文字小文字を無視)
fn same_path(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    norm(a) == norm(b)
}

fn copilot_settings_path() -> Option<PathBuf> {
    let home = std::env::var("USERPROFILE").ok()?;
    Some(PathBuf::from(home).join(".copilot").join("settings.json"))
}

/// `~/.copilot/settings.json` の `skillDirectories` にスキルフォルダを追加する (既にあれば何もしない)
fn register_dir(root: &Path, exe: &str) -> Result<(), AppError> {
    let Some(path) = copilot_settings_path() else {
        return Ok(());
    };
    let root_s = root.to_string_lossy().into_owned();
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let parsed: Result<Value, _> = serde_json::from_str(if text.trim().is_empty() { "{}" } else { &text });
    match parsed {
        Ok(Value::Object(mut map)) => {
            let dirs = map.entry("skillDirectories").or_insert_with(|| json!([]));
            if !dirs.is_array() {
                *dirs = json!([]);
            }
            let arr = dirs.as_array_mut().expect("array");
            if arr
                .iter()
                .any(|v| v.as_str().map(|s| same_path(s, &root_s)).unwrap_or(false))
            {
                return Ok(());
            }
            arr.push(Value::String(root_s));
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            // Copilot 側が同時に書いても壊れた JSON が残らないよう、一時ファイルに書いて差し替える
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_string_pretty(&Value::Object(map)).unwrap_or_default())?;
            std::fs::rename(&tmp, &path)?;
            Ok(())
        }
        // コメント入りなど自前で読めない形式なら CLI に任せる (copilot skill add <dir>)。
        // 登録済みかは文字列で見る (JSON 内はバックスラッシュがエスケープされている)
        _ => {
            if text.contains(&root_s.replace('\\', "\\\\")) {
                return Ok(());
            }
            let out = base_command(exe)?
                .args(["skill", "add", &root_s])
                .stdin(Stdio::null())
                .output()
                .map_err(|e| AppError::msg(format!("Copilot CLI を起動できません: {e}")))?;
            if !out.status.success() {
                return Err(AppError::msg(String::from_utf8_lossy(&out.stderr).trim().to_string()));
            }
            Ok(())
        }
    }
}

/// SKILL.md 先頭の frontmatter (`---` で囲まれた key: value) から name / description を取る。
/// 値の引用符は外し、`description: >` のような折り返し (続く行がインデント) は1行に繋ぐ
fn parse_frontmatter(text: &str) -> (Option<String>, Option<String>) {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines();
    if lines.next().map(|l| l.trim()) != Some("---") {
        return (None, None);
    }
    let unquote = |v: &str| -> String {
        let v = v.trim();
        if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
            v[1..v.len() - 1].to_string()
        } else {
            v.to_string()
        }
    };
    let mut name = None;
    let mut desc = None;
    let mut cur: Option<(String, String)> = None;
    let mut flush = |cur: &mut Option<(String, String)>, name: &mut Option<String>, desc: &mut Option<String>| {
        if let Some((k, v)) = cur.take() {
            let v = v.trim().to_string();
            match k.as_str() {
                "name" => *name = Some(v),
                "description" => *desc = Some(v),
                _ => {}
            }
        }
    };
    for line in lines {
        if line.trim() == "---" {
            break;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some((_, v)) = cur.as_mut() {
                if !v.is_empty() {
                    v.push(' ');
                }
                v.push_str(line.trim());
            }
            continue;
        }
        flush(&mut cur, &mut name, &mut desc);
        if let Some((k, v)) = line.split_once(':') {
            let v = v.trim();
            let v = if matches!(v, ">" | "|" | ">-" | "|-") { String::new() } else { unquote(v) };
            cur = Some((k.trim().to_string(), v));
        }
    }
    flush(&mut cur, &mut name, &mut desc);
    (name.filter(|s| !s.is_empty()), desc.filter(|s| !s.is_empty()))
}

/// スキルフォルダ名に使える形へ (英数字と . _ - 以外は -)
fn sanitize_name(name: &str) -> String {
    let s: String = name
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '-' })
        .collect();
    let s = s.trim_matches(|c| c == '-' || c == '.').to_string();
    if s.is_empty() {
        "skill".to_string()
    } else {
        s
    }
}

/// `<dir>/SKILL.md` を読んでスキル情報にする
fn read_skill(dir: &Path) -> Option<SkillInfo> {
    let text = std::fs::read_to_string(dir.join("SKILL.md")).ok()?;
    let (name, desc) = parse_frontmatter(&text);
    let dir_name = dir.file_name()?.to_string_lossy().into_owned();
    Some(SkillInfo {
        builtin: is_builtin_name(&dir_name),
        name: name.unwrap_or_else(|| dir_name.clone()),
        description: desc.unwrap_or_default(),
        dir: dir.to_string_lossy().into_owned(),
    })
}

fn list_skills(root: &Path) -> Vec<SkillInfo> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root) else {
        return out;
    };
    for e in rd.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        if let Some(info) = read_skill(&dir) {
            out.push(info);
        }
    }
    // 同梱を先頭に、あとは名前順
    out.sort_by(|a, b| {
        b.builtin
            .cmp(&a.builtin)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

/// 追加元。SKILL.md を選んだらそのフォルダごと (scripts などを含めて)、それ以外の .md は単体で取り込む
enum Source {
    Dir(PathBuf),
    File(PathBuf),
}

fn resolve_source(p: &Path) -> Result<Source, AppError> {
    if p.is_file() {
        let is_skill_md = p
            .file_name()
            .map(|n| n.to_string_lossy().eq_ignore_ascii_case("SKILL.md"))
            .unwrap_or(false);
        if is_skill_md {
            if let Some(parent) = p.parent().filter(|d| d.is_dir()) {
                return Ok(Source::Dir(parent.to_path_buf()));
            }
        }
        return Ok(Source::File(p.to_path_buf()));
    }
    if p.is_dir() {
        if p.join("SKILL.md").is_file() {
            return Ok(Source::Dir(p.to_path_buf()));
        }
        return Err(AppError::msg("フォルダ直下に SKILL.md がありません"));
    }
    Err(AppError::msg("追加元が見つかりません"))
}

/// 取り込んだ場合のスキル情報 (name はフォルダ名に使える形、dir は取り込み先)
fn inspect(root: &Path, src: &Source) -> Result<SkillInfo, AppError> {
    let mut info = match src {
        Source::Dir(d) => read_skill(d).ok_or_else(|| AppError::msg("SKILL.md を読めません"))?,
        Source::File(f) => {
            let text = std::fs::read_to_string(f)?;
            let (name, desc) = parse_frontmatter(&text);
            let stem = f.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            SkillInfo {
                name: name.unwrap_or(stem),
                description: desc.unwrap_or_default(),
                dir: String::new(),
                builtin: false,
            }
        }
    };
    info.name = sanitize_name(&info.name);
    info.builtin = is_builtin_name(&info.name);
    info.dir = root.join(&info.name).to_string_lossy().into_owned();
    Ok(info)
}

/// フォルダを再帰コピー (.git / node_modules は飛ばす。深さは8まで)
fn copy_dir(from: &Path, to: &Path, depth: usize) -> std::io::Result<()> {
    if depth > 8 {
        return Ok(());
    }
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let name = e.file_name();
        let name_s = name.to_string_lossy();
        if name_s == ".git" || name_s == "node_modules" {
            continue;
        }
        let src = e.path();
        let dst = to.join(&name);
        if src.is_dir() {
            copy_dir(&src, &dst, depth + 1)?;
        } else {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

/// スキル一覧 (同梱スキルの書き出し・Copilot への登録もここで済ませる)
#[tauri::command]
pub fn copilot_skills_list(app: AppHandle, exe: String) -> Result<SkillsList, AppError> {
    ensure_installed(&app, &exe);
    let root = skills_root(&app)?;
    Ok(SkillsList {
        root: root.to_string_lossy().into_owned(),
        skills: list_skills(&root),
    })
}

/// 追加元 (SKILL.md かフォルダ) を調べ、取り込んだ場合のスキル情報を返す (コピーはしない)。
/// 同名スキルの上書き確認用
#[tauri::command]
pub fn copilot_skill_inspect(app: AppHandle, source: String) -> Result<SkillInfo, AppError> {
    let root = skills_root(&app)?;
    inspect(&root, &resolve_source(Path::new(&source))?)
}

/// スキルを取り込む。overwrite=false で同名があればエラー
#[tauri::command]
pub fn copilot_skill_add(app: AppHandle, source: String, overwrite: bool) -> Result<SkillInfo, AppError> {
    let root = skills_root(&app)?;
    let src = resolve_source(Path::new(&source))?;
    let info = inspect(&root, &src)?;
    if info.builtin {
        return Err(AppError::msg(format!(
            "「{}」はアプリ同梱スキルと同じ名前なので追加できません",
            info.name
        )));
    }
    let target = PathBuf::from(&info.dir);
    if let Source::Dir(d) = &src {
        // 既にスキルフォルダ内にあるものを選んだ
        if same_path(&d.to_string_lossy(), &info.dir) {
            return Ok(info);
        }
    }
    if target.exists() {
        if !overwrite {
            return Err(AppError::msg(format!("スキル「{}」は既にあります", info.name)));
        }
        std::fs::remove_dir_all(&target)?;
    }
    match &src {
        Source::Dir(d) => copy_dir(d, &target, 0)?,
        Source::File(f) => {
            std::fs::create_dir_all(&target)?;
            std::fs::copy(f, target.join("SKILL.md"))?;
        }
    }
    Ok(info)
}

/// ユーザースキルを削除する (フォルダごと)。同梱スキルは不可
#[tauri::command]
pub fn copilot_skill_remove(app: AppHandle, name: String) -> Result<(), AppError> {
    let root = skills_root(&app)?;
    let skill = list_skills(&root)
        .into_iter()
        .find(|s| s.name == name)
        .ok_or_else(|| AppError::msg("スキルが見つかりません"))?;
    if skill.builtin {
        return Err(AppError::msg("アプリ同梱のスキルは削除できません"));
    }
    let dir = PathBuf::from(&skill.dir);
    // 念のためスキルフォルダ配下だけ消す
    if !dir.starts_with(&root) {
        return Err(AppError::msg("スキルフォルダの外は削除できません"));
    }
    std::fs::remove_dir_all(&dir)?;
    Ok(())
}
