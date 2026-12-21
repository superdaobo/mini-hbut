//! Mini-HBUT 零 Tauri 依赖核心库（`mini-hbut-core`）。
//!
//! 本 crate 严格禁止依赖 `tauri`、`tauri-build` 或任何 `tauri-plugin-*`，
//! 可在桌面五端 Tauri 壳、纯血鸿蒙（HarmonyOS NEXT）原生桥接以及无头测试宿主中直接复用。

pub use hbut_domain as domain;

pub use domain::academic::{CalendarEvent, Classroom, Exam, Ranking, ScheduleCourse};
pub use domain::auth::{IdentityRole, LoginPageInfo, UserInfo};
pub use domain::grade::Grade;

pub mod app_state;
pub mod application;
pub mod context;
pub mod credential_store;
pub mod db;
pub mod dispatch;
pub mod grade;
pub mod http_client;
pub mod identity;
pub mod modules;
pub mod parser;
pub mod ports;
pub mod qxzkb_options;
pub mod runtime_log;
#[cfg(feature = "bridge")]
pub mod scheme_bridge;
pub mod school_verify;
pub mod secret_envelope;
pub mod semester_catalog;
pub mod utils;

pub use app_state::AppState;
pub use context::CoreContext;
pub use modules::course_selection::{
    CourseSelectionChildClassesRequest, CourseSelectionDetailRequest,
    CourseSelectionEndTimeRequest, CourseSelectionListRequest, CourseSelectionSelectRequest,
    CourseSelectionSelectedCoursesRequest, CourseSelectionWithdrawRequest,
};
#[cfg(feature = "mobile-full")]
pub use modules::online_learning::{
    ChaoxingLaunchUrlRequest, YuketangCourseOutlineRequest, YuketangCourseProgressRequest,
    YuketangPollQrLoginRequest, YuketangQrCreateRequest,
};

pub const DB_FILENAME: &str = "grades.db";
pub const GRADE_TEACHER_CACHE_TABLE: &str = "grade_teacher_cache";

/// 为同步结果载荷附加统一时间戳与离线标记（供核心离线缓存与传输层复用）。
pub fn attach_sync_time(
    payload: serde_json::Value,
    sync_time: &str,
    offline: bool,
) -> serde_json::Value {
    match payload {
        serde_json::Value::Object(mut map) => {
            if !map.contains_key("success") {
                map.insert("success".to_string(), serde_json::Value::Bool(true));
            }
            map.insert(
                "sync_time".to_string(),
                serde_json::Value::String(sync_time.to_string()),
            );
            map.insert("offline".to_string(), serde_json::Value::Bool(offline));
            serde_json::Value::Object(map)
        }
        _ => serde_json::json!({
            "success": true,
            "data": payload,
            "sync_time": sync_time,
            "offline": offline
        }),
    }
}
