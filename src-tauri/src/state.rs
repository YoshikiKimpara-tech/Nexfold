use dashmap::DashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

/// フォルダサイズスキャンのキャンセルフラグ (scan_id -> flag)
#[derive(Default)]
pub struct ScanRegistry(pub DashMap<String, Arc<AtomicBool>>);

/// コピー/移動操作のキャンセルフラグ (op_id -> flag)
#[derive(Default)]
pub struct OpRegistry(pub DashMap<String, Arc<AtomicBool>>);

/// アイコンの data URL キャッシュ (拡張子 or フルパス -> data:image/png;base64,...)
#[derive(Default)]
pub struct IconCache(pub DashMap<String, String>);
