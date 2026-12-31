//! 业务模块注册入口（#1482：纯业务核心已下沉至 `mini_hbut_core::modules`）。
//!
//! 保留重导出以维持 `crate::modules::*` 全量路径零变更；
//! Tauri 窗口/内嵌 WebView 宿主壳及 `#[tauri::command]` 强类型直调薄壳留在 `hbut-helper`。

pub use mini_hbut_core::modules::{
    campus_network, chaoxing_class, chaoxing_sso, chaoxing_teacher, classroom, course_selection,
    electricity, exam, library_reserve, library_reserve_pc, library_reserve_proxy,
    library_reserve_seat, module_instance_registry, module_manifest, module_session_fetch,
    notification, online_learning, ranking, schedule, school_inbox, session_guard,
    smart_orientation, student_info, teaching_eval, training_plan, transaction,
};

pub mod ai;
// #1251：应用中心第三方应用独立无权限子窗口（incognito + 导航拦截 + school-login 转发）
pub mod app_center_window;
// #719：冷启动校内 HTTPS 证书探测（核心已下沉，此处为 Tauri 命令薄壳）
pub mod cert_probe;
pub mod chaoxing_checkin;
// P4-A（#1342）：学习通官方页面内嵌子 WebView（应用内打开且已自动登录）
pub mod chaoxing_embed;
// 2026-10-19：图书馆预约 · 官方页面内嵌子 WebView（座位提交需 cxCaptcha 人工验证，纯接口不可行）
pub mod library_reserve_embed;
// #1536：湖工游乐场零 Tauri IPC 原生受控容器与原生授权桥
pub mod mini_app_container;
pub mod module_bundle;
pub mod one_code;
pub mod school_website_embed;
pub mod sports_venue;
pub mod usage_stats;
pub mod weather;
