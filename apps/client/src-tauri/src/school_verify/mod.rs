//! 学号核验 Tauri 壳聚合入口（#1482）。
//!
//! 纯核验协议与公开目录解析已下沉至 `mini_hbut_core::school_verify`，
//! 此处保留 `#[tauri::command]` 强类型直调壳并重导出核心子模块。

pub use mini_hbut_core::school_verify::{flow, login};

/// 应用中心公开目录拉取（#1253）：GET /school/apps/catalog，白名单过滤。
pub mod app_catalog;
pub mod command;
/// 「用 Mini-HBUT 登录」（goal-20）：扫码 / 深链 → 确认 → 先学号核验再设备签名批准。
pub mod login_command;
