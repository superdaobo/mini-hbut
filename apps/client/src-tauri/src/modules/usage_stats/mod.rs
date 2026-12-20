//! 本地试用频率统计模块（#1482：数据层已下沉 `mini_hbut_core`，此处保留 Tauri 命令层）。

pub use mini_hbut_core::modules::usage_stats::{log_repo, types};

pub mod commands;

pub use commands::*;
