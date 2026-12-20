//! Mini-HBUT 零 Tauri 依赖核心库（`mini-hbut-core`）。
//!
//! 本 crate 严格禁止依赖 `tauri`、`tauri-build` 或任何 `tauri-plugin-*`，
//! 可在桌面五端 Tauri 壳、纯血鸿蒙（HarmonyOS NEXT）原生桥接以及无头测试宿主中直接复用。

pub use hbut_domain as domain;

pub use domain::academic::{CalendarEvent, Classroom, Exam, Ranking, ScheduleCourse};
pub use domain::auth::{IdentityRole, LoginPageInfo, UserInfo};
pub use domain::grade::Grade;

pub mod context;
pub mod credential_store;
pub mod db;
pub mod parser;
pub mod ports;
pub mod qxzkb_options;
pub mod runtime_log;
pub mod secret_envelope;
pub mod semester_catalog;
pub mod utils;

pub use context::CoreContext;
