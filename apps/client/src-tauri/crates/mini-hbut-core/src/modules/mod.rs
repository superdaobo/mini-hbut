//! 零 Tauri 依赖业务模块注册入口（#1482）。
//!
//! 所有纯业务能力与协议逻辑均收口于 `mini-hbut-core::modules`；
//! Tauri 多窗口/内嵌 WebView 壳（`app_center_window` / `chaoxing_embed` /
//! `library_reserve_embed` / `school_website_embed`）及 `#[tauri::command]` 入口留在 `hbut-helper::modules`。

pub mod ai;
pub mod campus_network;
pub mod cert_probe;
pub mod chaoxing_checkin;
pub mod chaoxing_class;
pub mod chaoxing_sso;
pub mod chaoxing_teacher;
pub mod classroom;
pub mod course_selection;
pub mod electricity;
pub mod exam;
pub mod library_reserve;
pub mod library_reserve_pc;
pub mod library_reserve_proxy;
pub mod library_reserve_seat;
pub mod module_bundle;
pub mod module_instance_registry;
pub mod module_manifest;
pub mod module_session_fetch;
pub mod notification;
pub mod one_code;
pub mod online_learning;
pub mod ranking;
pub mod schedule;
pub mod school_inbox;
pub mod school_website_proxy;
pub mod session_guard;
pub mod smart_orientation;
pub mod sports_venue;
pub mod student_info;
pub mod teaching_eval;
pub mod training_plan;
pub mod transaction;
pub mod usage_stats;
pub mod weather;
