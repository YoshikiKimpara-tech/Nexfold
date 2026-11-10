//! Copilot CLI 用の「スキル」(SKILL.md + PowerShell スクリプト) を Copilot の個人スキルフォルダ
//! `~/.copilot/skills/<name>/` に書き出す (Copilot CLI が標準で読む場所)。
//!
//! タスクや一時パスの JSON を Copilot が手で編集すると形式を壊しやすいため、
//! スキル同梱のスクリプトに読み書きをやらせる (検証・LF統一・全体書き戻しをスクリプト側で保証)。
//! `--add-dir <dir>` の `.github/skills` は ACP サーバーモードでは読み込まれなかったので、個人スキルに置く。
//! フロント側は初回メッセージでスクリプトのフルパス (同じ規則で算出) も伝えるので、
//! 万一スキルとして認識されなくてもパス指定で動く。
//!
//! 書き出しは「埋め込んだテンプレート+設置先パスのハッシュ」がスキルフォルダ内の `.version` と違うときだけ
//! 行うので、通常の起動では小さなファイルを読むだけで済む。

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

struct Skill {
    /// `~/.copilot/skills/` 直下のフォルダ名 (= SKILL.md の name)
    dir: &'static str,
    skill_md: &'static str,
    script_name: &'static str,
    script: &'static str,
}

const SKILLS: &[Skill] = &[
    Skill {
        dir: "custom-explorer-tasks",
        skill_md: include_str!("../../skills/custom-explorer-tasks/SKILL.md"),
        script_name: "tasks.ps1",
        script: include_str!("../../skills/custom-explorer-tasks/scripts/tasks.ps1"),
    },
    Skill {
        dir: "custom-explorer-temp-paths",
        skill_md: include_str!("../../skills/custom-explorer-temp-paths/SKILL.md"),
        script_name: "temp-paths.ps1",
        script: include_str!("../../skills/custom-explorer-temp-paths/scripts/temp-paths.ps1"),
    },
];

fn fnv1a(h: &mut u64, s: &str) {
    for b in s.bytes() {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
}

/// Copilot の個人スキルフォルダ (`~/.copilot/skills`)。フロント側 (chatStore) も同じ規則でパスを組み立てる
fn skills_root(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().home_dir().ok()?.join(".copilot").join("skills"))
}

/// スキルを (必要なら) 書き出す。失敗してもチャット自体は使えるようにし、エラーは stderr に出すだけにする
pub fn ensure_installed(app: &AppHandle) {
    let (Some(root), Ok(config_dir)) = (skills_root(app), app.path().app_config_dir()) else {
        return;
    };
    if let Err(e) = install(&root, &config_dir) {
        eprintln!("[skills] install failed: {e}");
    }
}

fn install(root: &Path, config_dir: &Path) -> std::io::Result<()> {
    let tasks_json = config_dir.join("tasks.json").to_string_lossy().into_owned();
    let temp_json = config_dir.join("temp-paths.json").to_string_lossy().into_owned();

    for s in SKILLS {
        let dir = root.join(s.dir);
        let scripts = dir.join("scripts");
        let script_path = scripts.join(s.script_name);

        // テンプレート + 設置先/データのパスのハッシュ。どれかが変わったときだけ書き直す
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for part in [s.dir, s.skill_md, s.script_name, s.script, &tasks_json, &temp_json] {
            fnv1a(&mut h, part);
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
                .replace("{{SCRIPT}}", &script_path.to_string_lossy())
        };
        std::fs::write(dir.join("SKILL.md"), fill(s.skill_md))?;
        std::fs::write(&script_path, fill(s.script))?;
        std::fs::write(&version_file, version)?;
    }
    Ok(())
}
