//! 学号核验核心协议（goal-18 / #1482）：零 Tauri 依赖，Tauri 命令壳留在 `hbut-helper::school_verify`。

pub mod account;
pub mod app_catalog;
pub mod flow;
pub mod login;
pub mod transport;

#[cfg(test)]
mod login_tests;
#[cfg(test)]
mod tests;
