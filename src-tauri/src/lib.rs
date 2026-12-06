mod commands;
mod error;
mod state;

use commands::{
    archive, cleanup, clipboard, copilot_acp, copilot_chat, copilot_skills, default_app, drag_out, drives, drop_target,
    folder_size, fonts,
    fs_list, fs_ops, icons, preview_host, reminder_popup, rename_batch, search, secrets, shell_menu, shell_new,
    shell_open, themes, toast, undo, watch, window_icon,
};
use tauri::{Emitter, Manager};

/// 改名前 (CustomExplorer、v1.5.8 以前) の設定フォルダ `%APPDATA%\com.customexplorer.app` を
/// 新しい `%APPDATA%\com.nexfold.app` へ移す。新しい方が無く古い方があるとき (改名後の初回起動) だけ動く。
/// 設定・お気に入り・タスク・作業セット・テーマ・チャット履歴・スキルが全部ここにあるので、丸ごと移す。
/// プラグイン (store / window-state) やフロントエンドがフォルダを読む前に呼ぶこと
fn migrate_legacy_config_dir() {
    let Ok(appdata) = std::env::var("APPDATA") else {
        return;
    };
    let old = std::path::Path::new(&appdata).join("com.customexplorer.app");
    let new = std::path::Path::new(&appdata).join("com.nexfold.app");
    if new.exists() || !old.is_dir() {
        return;
    }
    // 同じドライブ内なのでリネームで済むはず。だめなら (旧アプリが掴んでいる等) コピーで代用
    if std::fs::rename(&old, &new).is_err() {
        let _ = copy_dir_all(&old, &new);
    }
}

fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&entry.path(), &to)?;
        } else {
            std::fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    migrate_legacy_config_dir();

    // フロントへ渡す起動引数: 「既定のフォルダーアプリ」として渡されたフォルダと、
    // 通知クリックなどの `nexfold://...` URL (フロントが種類を見て処理する)
    let pick_args = |args: &[String]| -> Vec<String> {
        args.iter()
            .skip(1)
            .filter(|a| toast::is_protocol_arg(a) || std::path::Path::new(a).is_dir())
            .cloned()
            .collect()
    };
    let startup_dirs: Vec<String> = pick_args(&std::env::args().collect::<Vec<_>>());

    tauri::Builder::default()
        // 多重起動時は既存ウィンドウにフォーカスし、引数のフォルダをタブで開かせる
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            let dirs = pick_args(&argv);
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
                if !dirs.is_empty() {
                    let _ = win.emit("app:open-folder", &dirs);
                }
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        // リマインダーの小窓 (reminder_popup.rs) は毎回右下に置き直すので位置・サイズの保存対象から外す
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[reminder_popup::WINDOW_LABEL])
                .build(),
        )
        .setup(|app| {
            // シェル拡張の先読み (初回右クリックメニューの待ちを減らす)
            shell_menu::warm_up();
            // タスクバー用の大きいアイコンを DPI に合わせて渡す (tao は小さい方しか渡さない)
            if let Some(win) = app.get_webview_window("main") {
                window_icon::apply(&win.as_ref().window());
            }
            // トースト通知のための登録 (通知センターの表示名・アイコン、通知クリックのプロトコル)
            let handle = app.handle().clone();
            std::thread::spawn(move || toast::register_app_identity(&handle));
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::ScaleFactorChanged { .. }) {
                window_icon::apply(window);
            }
        })
        .manage(watch::WatchRegistry::default())
        .manage(state::ScanRegistry::default())
        .manage(state::OpRegistry::default())
        .manage(state::IconCache::default())
        .manage(copilot_acp::AcpRegistry::default())
        .manage(default_app::StartupDirs(std::sync::Mutex::new(startup_dirs)))
        .invoke_handler(tauri::generate_handler![
            fs_list::list_dir,
            fs_list::path_kind,
            drives::list_drives,
            folder_size::start_folder_size_scan,
            folder_size::cancel_folder_size_scan,
            fs_ops::copy_items,
            fs_ops::move_items,
            fs_ops::cancel_file_op,
            fs_ops::delete_to_trash,
            fs_ops::create_folder,
            fs_ops::rename_item,
            fs_ops::exists_conflicts,
            fs_ops::read_text_file,
            fs_ops::write_text_file,
            fs_ops::copy_file,
            secrets::secrets_load,
            secrets::secrets_save,
            rename_batch::apply_batch_rename,
            icons::get_file_icon,
            themes::read_user_themes,
            shell_menu::show_shell_context_menu,
            shell_menu::show_shell_background_menu,
            shell_open::open_path_shell,
            shell_open::lnk_dir_target,
            drag_out::start_os_drag,
            drop_target::install_os_drop_target,
            default_app::set_default_folder_app,
            default_app::is_default_folder_app,
            default_app::take_startup_dirs,
            cleanup::scan_cleanup,
            cleanup::run_cleanup,
            cleanup::scan_junk,
            cleanup::delete_junk,
            search::start_search,
            search::cancel_search,
            fonts::list_fonts,
            clipboard::set_clipboard_files,
            clipboard::get_clipboard_files,
            clipboard::clear_clipboard,
            clipboard::set_clipboard_text,
            clipboard::get_clipboard_text,
            clipboard::clipboard_sequence,
            clipboard::save_clipboard_image_png,
            undo::restore_from_trash,
            undo::read_text_preview,
            undo::file_stat,
            watch::start_watch,
            watch::stop_watch,
            archive::zip_create,
            archive::zip_extract,
            preview_host::preview_host_start,
            preview_host::preview_host_resize,
            preview_host::preview_host_stop,
            preview_host::preview_host_slide,
            preview_host::preview_host_slide_delta,
            preview_host::pptx_slide_count,
            preview_host::pptx_slide_text,
            preview_host::pptx_all_text,
            preview_host::preview_keys_start,
            preview_host::preview_keys_stop,
            preview_host::preview_keys_debug,
            shell_new::list_shell_new,
            shell_new::create_shell_new,
            toast::show_toast,
            reminder_popup::show_reminder_popup,
            reminder_popup::reminder_popup_resize,
            reminder_popup::reminder_popup_action,
            copilot_chat::copilot_check,
            copilot_acp::copilot_acp_start,
            copilot_acp::copilot_acp_prompt,
            copilot_acp::copilot_acp_cancel,
            copilot_acp::copilot_acp_stop,
            copilot_acp::copilot_models,
            copilot_acp::write_file_base64,
            copilot_acp::chat_history_purge,
            copilot_skills::copilot_skills_list,
            copilot_skills::copilot_skill_inspect,
            copilot_skills::copilot_skill_add,
            copilot_skills::copilot_skill_remove,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
