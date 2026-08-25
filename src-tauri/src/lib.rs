mod commands;
mod error;
mod state;

use commands::{
    cleanup, clipboard, drives, folder_size, fonts, fs_list, fs_ops, icons, rename_batch, search,
    shell_menu, themes, undo, watch,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_drag::init())
        .manage(watch::WatchRegistry::default())
        .manage(state::ScanRegistry::default())
        .manage(state::OpRegistry::default())
        .manage(state::IconCache::default())
        .invoke_handler(tauri::generate_handler![
            fs_list::list_dir,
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
            rename_batch::apply_batch_rename,
            icons::get_file_icon,
            themes::read_user_themes,
            shell_menu::show_shell_context_menu,
            shell_menu::show_shell_background_menu,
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
            undo::restore_from_trash,
            undo::read_text_preview,
            watch::start_watch,
            watch::stop_watch,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
