//! 非 Tauri / HarmonyOS NEXT 宿主专用的分域统一 JSON 命令分发器（#1484 / #1497）。
//!
//! ## 架构红线（五端零性能损耗）
//! - 本模块**仅服务于非 Tauri 宿主**（如 HarmonyOS NEXT `mini-hbut-ohos` 原生桥接、
//!   无头自动化测试或未来 CLI/SDK 宿主），与前端 `window.__MINIHBUT_OHOS__.invoke(cmd, argsJson)`
//!   的 JSON 字符串边界天然对齐；
//! - Windows / macOS / Linux / Android / iOS 五端 Tauri 壳（`hbut-helper`）**禁止调用**本模块，
//!   必须继续保持 `#[tauri::command]` 强类型 Rust 函数直调 `mini-hbut-core`（配合 `lto = "fat"`
//!   实现跨 crate 内联，避免运行期 JSON 二次序列化/反序列化开销）。
//!
//! ## 分域组织
//! - `auth`：认证、会话、多账号管理与安全凭据；
//! - `academic`：成绩、考试、排名、学籍、学期、校历、空教室、培养方案、图书馆、全校课表；
//! - `schedule`：课表同步/本地读、自定义课程 CRUD、个人日程 CRUD/批量替换、课表 ICS/JSON 导出；
//! - `electricity`：电费余额、用电趋势、一码通余额/流水与校园码；
//! - `campus`：天气、学校收件箱、智慧迎新与校园网认证；
//! - `system`：健康检查、本地 SQLite 缓存白名单、OCR/远程配置、数据库备份、导出文件、日志与宿主通知/小组件桥。

mod academic;
mod auth;
mod campus;
mod chaoxing;
mod electricity;
mod params;
mod schedule;
mod services;
mod system;
mod teacher;

use std::sync::{Arc, RwLock as StdRwLock};

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::RwLock;

use crate::application::ApplicationContext;
use crate::context::CoreContext;
use crate::db;
use crate::http_client::HbutClient;
use crate::ports::CorePorts;

/// 允许经统一分发器读写的本地 SQLite 缓存表白名单（与 HTTP Bridge 保持同源收口，防 SQL 注入）。
pub const ALLOWED_CACHE_TABLES: &[&str] = &[
    "grades_cache",
    "schedule_cache",
    "exams_cache",
    "studentinfo_cache",
    "calendar_cache",
    "ranking_cache",
    "academic_progress_cache",
    "training_plan_cache",
    "classroom_cache",
    "electricity_cache",
    "transaction_cache",
    "student_login_access_cache",
    "calendar_public_cache",
    "classroom_public_cache",
    "semesters_public_cache",
    "qxzkb_public_cache",
    "library_public_cache",
];

/// 非 Tauri 核心分发器完整支持的全部高频校园核心业务命令清单（与 6 个域模块 1:1 对齐）。
pub const SUPPORTED_COMMANDS: &[&str] = &[
    // ── 认证、会话、多账号与凭据域（25） ──
    "get_session_health",
    "get_login_page",
    "get_captcha",
    "recognize_captcha",
    "login",
    "logout",
    "portal_qr_init_login",
    "portal_qr_check_status",
    "portal_qr_confirm_login",
    "chaoxing_qr_init_login",
    "chaoxing_qr_refresh_login",
    "chaoxing_qr_check_status",
    "chaoxing_qr_confirm_login",
    "chaoxing_password_login",
    "restore_session",
    "restore_latest_session",
    "refresh_session",
    "checkpoint_session",
    "set_offline_user_context",
    "get_cookies",
    "has_restorable_credentials",
    "auto_relogin_from_stored",
    "list_saved_accounts",
    "switch_active_account",
    "switch_active_account_online",
    "delete_saved_account",
    "save_remembered_credential",
    "load_remembered_credential",
    "delete_remembered_credential",
    "load_session_password",
    "save_saved_credential",
    "load_saved_credential",
    "clear_saved_credential",
    // ── 教务、成绩、图书馆与全校课表域（25） ──
    "get_semester_catalog",
    "sync_grades",
    "get_grades_local",
    "get_grade_teacher_cache",
    "sync_grade_teachers_current_semester",
    "fetch_exams",
    "fetch_ranking",
    "fetch_student_info",
    "fetch_personal_login_access_info",
    "fetch_semesters",
    "fetch_classroom_buildings",
    "fetch_classrooms",
    "fetch_training_plan_options",
    "fetch_training_plan_jys",
    "fetch_training_plan_courses",
    "fetch_calendar_data",
    "fetch_academic_progress",
    "fetch_library_dict",
    "search_library_books",
    "fetch_library_book_detail",
    "fetch_qxzkb_options",
    "fetch_qxzkb_jcinfo",
    "fetch_qxzkb_zyxx",
    "fetch_qxzkb_kkjys",
    "fetch_qxzkb_list",
    // ── 课表、自定义课程、个人日程与日历导出域（14） ──
    "sync_schedule",
    "get_schedule_local",
    "list_custom_schedule_courses",
    "list_all_custom_schedule_courses",
    "add_custom_schedule_course",
    "update_custom_schedule_course",
    "delete_custom_schedule_course",
    "add_schedule_event",
    "list_schedule_events_range",
    "list_schedule_events_all",
    "update_schedule_event",
    "delete_schedule_event",
    "replace_schedule_events",
    "export_schedule_calendar",
    // ── 电费、一码通与校园码域（11） ──
    "electricity_query_account",
    "refresh_electricity_token",
    "electricity_usage_stats",
    "hbut_one_code_token",
    "one_code_app_open_prepare",
    "fetch_transaction_history",
    "fetch_balance_trade_list",
    "fetch_trade_list_config",
    "campus_code_fetch_config",
    "campus_code_fetch_qrcode",
    "campus_code_fetch_order_status",
    // ── 校园生活与消息中心域（10） ──
    "fetch_weather",
    "school_inbox_fetch",
    "school_inbox_detail_fetch",
    "school_inbox_mark_read",
    "smart_orientation_list_panels",
    "smart_orientation_list_messages",
    "smart_orientation_profile_blocks",
    "campus_network_probe",
    "campus_network_login",
    "campus_network_logout",
    // ── 系统、缓存、配置、备份、日志与宿主通知/小组件域（32） ──
    "core_health",
    "get_local_cache",
    "set_local_cache",
    "set_ocr_endpoint",
    "set_ocr_runtime_config",
    "set_ocr_telemetry_context",
    "get_ocr_runtime_status",
    "set_temp_upload_endpoint",
    "fetch_remote_config",
    "fetch_remote_json",
    "probe_remote_url",
    "probe_school_cert_status",
    "backup_database_now",
    "save_export_file",
    "open_external_url",
    "send_test_notification_native",
    "send_local_notification_native",
    "schedule_local_notification_native",
    "cancel_local_notifications_native",
    "run_background_silent_check",
    "write_widget_snapshot",
    "write_electricity_snapshot",
    "write_exam_snapshot",
    "write_widget_events",
    "write_widget_theme_color",
    "write_widget_theme_mode",
    "clear_widget_snapshot",
    "request_widget_refresh",
    "get_runtime_logs",
    "clear_runtime_logs",
    "push_runtime_log",
    "get_runtime_diag",
    "resource_share_direct_url_native",
    "resource_share_fetch_file_payload_native",
    "resource_share_list_dir_native",
    "download_deyihei_font",
    "download_deyihei_font_payload",
    "download_remote_font_payload",
    "cache_remote_image",
    "usage_stats_record_event",
    "usage_stats_end_session",
    "usage_stats_upsert_device_profile",
    "usage_stats_rebind_pending_identity",
    "usage_stats_get_personal_summary",
    "usage_stats_list_pending_upload",
    "usage_stats_mark_uploaded",
    "identity_device_status",
    "identity_get_public_key",
    "identity_revoke_current_device_local",
    "identity_v2_service_base",
    "identity_core_fetch",
    "ensure_http_bridge",
    "bridge_session_token",
    "exit_app",
    // ── 教师端全量只读域（25） ──
    "teacher_profile_fetch",
    "teacher_teaching_fetch",
    "teacher_exams_fetch",
    "teacher_notices_fetch",
    "teacher_attendance_fetch",
    "teacher_workload_fetch",
    "teacher_workflow_fetch",
    "teacher_exam_affairs_fetch",
    "teacher_credits_fetch",
    "teacher_adjustment_fetch",
    "teacher_roster_fetch",
    "teacher_grade_entry_fetch",
    "teacher_schedule_lists_fetch",
    "teacher_portal_cards_fetch",
    "teacher_chaoxing_courses_fetch",
    "teacher_chaoxing_analytics_fetch",
    "teacher_chaoxing_scores_fetch",
    "teacher_chaoxing_monitor_fetch",
    "teacher_chaoxing_webview_url_fetch",
    "teacher_class_schedule_fetch",
    "teacher_room_schedule_fetch",
    "teacher_roster_by_class_fetch",
    "teacher_campus_code_fetch",
    "teacher_one_code_overview_fetch",
    "teacher_one_code_trades_fetch",
    // ── 选课、评教、图书馆预约与体育场馆域（46） ──
    "fetch_course_selection_overview",
    "fetch_course_selection_list",
    "fetch_course_selection_end_time",
    "fetch_course_selection_child_classes",
    "fetch_course_selection_selected_courses",
    "select_course_selection_course",
    "withdraw_course_selection_course",
    "fetch_course_selection_detail_intro",
    "fetch_course_selection_detail_teacher",
    "teaching_eval_list",
    "teaching_eval_form",
    "teaching_eval_submit",
    "library_reserve_list_apps",
    "library_reserve_resolve_entry",
    "library_reserve_resolve_all",
    "library_reserve_item_info",
    "library_reserve_time_list",
    "library_reserve_item_setting",
    "library_reserve_item_occupancy",
    "library_reserve_my_reservations",
    "library_reserve_user_view_flag",
    "library_reserve_open_team",
    "library_reserve_team_list",
    "library_reserve_person_roles",
    "library_reserve_dialog",
    "library_reserve_submit",
    "library_reserve_cancel",
    "library_reserve_seat_config",
    "library_reserve_seat_my_reservations",
    "library_reserve_seat_entrance_config",
    "library_reserve_seat_identity_verify",
    "library_reserve_seat_i18n",
    "library_reserve_seat_rooms",
    "library_reserve_seat_levels",
    "library_reserve_seat_time_range",
    "library_reserve_seat_match",
    "library_reserve_seat_submit_prepare",
    "library_reserve_seat_submit",
    "library_reserve_embed_proxy_url",
    "sports_venue_bootstrap",
    "sports_venue_detail",
    "sports_venue_reserve",
    "sports_venue_orders",
    "sports_venue_records",
    "sports_venue_pay",
    "sports_venue_cancel_pay",
    // ── 学习通课程、班级资料、待办学情与签到域（30） ──
    "chaoxing_get_session_status",
    "chaoxing_sso_get_diag",
    "chaoxing_fetch_courses",
    "chaoxing_fetch_course_outline",
    "chaoxing_fetch_course_progress",
    "chaoxing_get_knowledge_cards",
    "chaoxing_get_video_status",
    "chaoxing_fetch_course_score",
    "chaoxing_fetch_tasks_all_courses",
    "chaoxing_fetch_works_all_courses",
    "chaoxing_fetch_exams_all_courses",
    "chaoxing_resolve_task_url",
    "chaoxing_fetch_study_record",
    "chaoxing_class_ensure_sso",
    "chaoxing_class_preview_invite",
    "chaoxing_class_accept_invite",
    "chaoxing_class_list_resources",
    "chaoxing_class_resolve_resource",
    "chaoxing_class_download_resource",
    "chaoxing_checkin_list",
    "chaoxing_checkin_submit_common",
    "chaoxing_checkin_submit_location",
    "chaoxing_checkin_upload_photo",
    "chaoxing_checkin_submit_photo",
    "chaoxing_checkin_submit_qrcode",
    "chaoxing_checkin_submit_gesture",
    "chaoxing_checkin_history",
    "chaoxing_checkin_parse_qr_url",
    "chaoxing_checkin_decode_qr_image",
    "clear_chaoxing_data",
];

/// 鸿蒙端明确不支持的桌面专属 / 合规禁止命令（返回结构化 `UNSUPPORTED_ON_HARMONY`，永不 panic）。
pub const UNSUPPORTED_ON_HARMONY_COMMANDS: &[&str] = &[
    // 桌面截屏与多窗口 / 内嵌子 WebView
    "chaoxing_checkin_capture_screen_qr",
    "app_center_open_window",
    "app_center_close_all_windows",
    "app_center_list_windows",
    "app_center_clear_profile_data",
    "app_center_focus_main_window",
    "app_center_complete_school_login",
    "school_website_embed_open",
    "school_website_embed_resize",
    "school_website_embed_close",
    "library_reserve_embed_open",
    "library_reserve_embed_resize",
    "library_reserve_embed_close",
    "chaoxing_embed_open",
    "chaoxing_embed_close",
    "chaoxing_embed_zoom",
    "chaoxing_embed_resize",
    "open_module_bundle_window",
    "open_file_with_system",
    // Android 专属设置
    "open_android_battery_settings",
    // 鸿蒙商店合规禁止的动态远程模块/热更新
    "prepare_module_bundle",
    "module_instance_register",
    "module_instance_unregister",
    "module_instances_clear",
    "module_session_fetch",
];

/// 分发器结构化错误类型（稳定机器可读 `code` + 人类可读中文说明）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DispatchError {
    InvalidJsonArgs(String),
    InvalidParams(String),
    UnknownCommand(String),
    UnsupportedOnHarmony(String),
    RuntimeError(String),
}

impl DispatchError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidJsonArgs(_) => "INVALID_JSON_ARGS",
            Self::InvalidParams(_) => "INVALID_PARAMS",
            Self::UnknownCommand(_) => "UNKNOWN_COMMAND",
            Self::UnsupportedOnHarmony(_) => "UNSUPPORTED_ON_HARMONY",
            Self::RuntimeError(_) => "RUNTIME_ERROR",
        }
    }

    pub fn message(&self) -> &str {
        match self {
            Self::InvalidJsonArgs(msg)
            | Self::InvalidParams(msg)
            | Self::UnknownCommand(msg)
            | Self::UnsupportedOnHarmony(msg)
            | Self::RuntimeError(msg) => msg,
        }
    }
}

impl std::fmt::Display for DispatchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.code(), self.message())
    }
}

impl std::error::Error for DispatchError {}

/// 非 Tauri 宿主核心分发器实例（持有显式 `CoreContext` 与无水化 `HbutClient`）。
#[derive(Clone)]
pub struct CoreDispatcher {
    context: CoreContext,
    client: Arc<RwLock<HbutClient>>,
    temp_upload_endpoint: Arc<StdRwLock<Option<String>>>,
    checkin_state: Arc<chaoxing::CheckinRuntimeState>,
    bridge_session_token: Arc<StdRwLock<Option<String>>>,
}

#[derive(Debug, Serialize)]
struct DispatchEnvelope {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

impl CoreDispatcher {
    /// 通过显式 `CorePorts` 初始化核心上下文、主数据库与 HTTP 客户端（完全脱离 Tauri）。
    pub fn new(ports: Arc<CorePorts>) -> Result<Self, String> {
        let context = CoreContext::from_ports(ports)?;
        db::init_db(context.db_path()).map_err(|e| format!("初始化核心数据库失败: {e}"))?;
        let client =
            HbutClient::new_unhydrated().map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
        Ok(Self {
            context,
            client: Arc::new(RwLock::new(client)),
            temp_upload_endpoint: Arc::new(StdRwLock::new(None)),
            checkin_state: Arc::new(chaoxing::CheckinRuntimeState::new()),
            bridge_session_token: Arc::new(StdRwLock::new(None)),
        })
    }

    /// 注入当前同进程内存态 Scheme Bridge 的高熵会话令牌，供 `bridge_session_token` 命令直接返回。
    pub fn set_bridge_session_token(&self, token: impl Into<String>) {
        if let Ok(mut guard) = self.bridge_session_token.write() {
            let trimmed = token.into().trim().to_string();
            *guard = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        }
    }

    /// 读取已绑定的内存态 Scheme Bridge 会话令牌。
    pub(super) fn bridge_session_token(&self) -> Option<String> {
        self.bridge_session_token
            .read()
            .ok()
            .and_then(|guard| guard.clone())
    }

    /// 读取学习通课堂签到运行时状态（进程内幂等表与 60s 缓存）。
    fn checkin_state(&self) -> &chaoxing::CheckinRuntimeState {
        self.checkin_state.as_ref()
    }

    /// 返回绑定的核心运行时上下文。
    pub fn context(&self) -> &CoreContext {
        &self.context
    }

    /// 返回当前支持的命令列表。
    pub fn supported_commands() -> &'static [&'static str] {
        SUPPORTED_COMMANDS
    }

    /// 返回鸿蒙端明确不支持的命令清单（调用时返回 `UNSUPPORTED_ON_HARMONY`）。
    pub fn unsupported_on_harmony_commands() -> &'static [&'static str] {
        UNSUPPORTED_ON_HARMONY_COMMANDS
    }

    /// 构造带显式隔离数据库路径与注入 `SecretStore` 的 `ApplicationContext`。
    pub(super) fn app_context(&self) -> ApplicationContext {
        ApplicationContext::new(Arc::clone(&self.client), self.context.db_path())
            .with_secret_store(Arc::clone(&self.context.ports().secrets))
    }

    /// 返回共享 HTTP 客户端只读引用（用于短时加锁读写，避免产生临时 `Arc`）。
    pub(super) fn client(&self) -> &RwLock<HbutClient> {
        self.client.as_ref()
    }

    /// 返回共享 HTTP 客户端所有权克隆句柄（供同进程内存态 Scheme Bridge 与服务复用同一 CookieJar）。
    pub fn client_handle(&self) -> Arc<RwLock<HbutClient>> {
        Arc::clone(&self.client)
    }

    /// 更新当前分发器实例作用域内的临时文件上传端点（不污染进程级全局状态）。
    pub(super) fn set_temp_upload_endpoint(&self, endpoint: Option<String>) {
        let normalized = endpoint.and_then(|raw| {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });
        if let Ok(mut guard) = self.temp_upload_endpoint.write() {
            *guard = normalized;
        }
    }

    /// 读取当前分发器实例配置的临时文件上传端点。
    pub(super) fn temp_upload_endpoint(&self) -> Option<String> {
        self.temp_upload_endpoint
            .read()
            .ok()
            .and_then(|guard| guard.clone())
    }

    /// 异步分发核心命令（结构化 `serde_json::Value` 入参/出参）。
    ///
    /// 先按各域 `COMMANDS` 精确路由，避免跨域遍历时重复克隆 `args`。
    pub async fn invoke(&self, command: &str, args: Value) -> Result<Value, DispatchError> {
        let cmd = command.trim();
        if cmd.is_empty() {
            return Err(DispatchError::InvalidParams("command 不能为空".to_string()));
        }

        if matches!(cmd, "sync_grades" | "sync_schedule" | "fetch_exams") {
            let trace = args
                .get("traceId")
                .and_then(Value::as_str)
                .map(str::to_owned);
            return crate::runtime_log::with_academic_trace(trace, self.route(cmd, args)).await;
        }
        self.route(cmd, args).await
    }

    async fn route(&self, cmd: &str, args: Value) -> Result<Value, DispatchError> {
        let routed = if auth::COMMANDS.contains(&cmd) {
            auth::dispatch(self, cmd, args).await
        } else if academic::COMMANDS.contains(&cmd) {
            academic::dispatch(self, cmd, args).await
        } else if schedule::COMMANDS.contains(&cmd) {
            schedule::dispatch(self, cmd, args).await
        } else if electricity::COMMANDS.contains(&cmd) {
            electricity::dispatch(self, cmd, args).await
        } else if campus::COMMANDS.contains(&cmd) {
            campus::dispatch(self, cmd, args).await
        } else if system::COMMANDS.contains(&cmd) {
            system::dispatch(self, cmd, args).await
        } else if teacher::COMMANDS.contains(&cmd) {
            teacher::dispatch(self, cmd, args).await
        } else if services::COMMANDS.contains(&cmd) {
            services::dispatch(self, cmd, args).await
        } else if chaoxing::COMMANDS.contains(&cmd) {
            chaoxing::dispatch(self, cmd, args).await
        } else {
            None
        };

        if let Some(res) = routed {
            return res;
        }

        if UNSUPPORTED_ON_HARMONY_COMMANDS.contains(&cmd) {
            return Err(DispatchError::UnsupportedOnHarmony(format!(
                "当前 HarmonyOS NEXT 宿主不支持该命令: {cmd}"
            )));
        }

        Err(DispatchError::UnknownCommand(format!(
            "未注册的非 Tauri 核心命令: {cmd}"
        )))
    }

    /// 面向 NAPI / C-ABI / WebView 桥接的字符串分发入口（永不 panic，固定返回标准 JSON 信封）。
    pub async fn invoke_json(&self, command: &str, args_json: &str) -> String {
        let trimmed = args_json.trim();
        let args = if trimmed.is_empty() {
            json!({})
        } else {
            match serde_json::from_str::<Value>(trimmed) {
                Ok(value) => value,
                Err(err) => {
                    return encode_error(&DispatchError::InvalidJsonArgs(format!(
                        "JSON 参数解析失败: {err}"
                    )));
                }
            }
        };

        match self.invoke(command, args).await {
            Ok(data) => encode_ok(data),
            Err(err) => encode_error(&err),
        }
    }
}

fn encode_ok(data: Value) -> String {
    serde_json::to_string(&DispatchEnvelope {
        ok: true,
        data: Some(data),
        code: None,
        error: None,
    })
    .unwrap_or_else(|_| r#"{"ok":false,"code":"RUNTIME_ERROR","error":"序列化响应失败"}"#.into())
}

fn encode_error(err: &DispatchError) -> String {
    serde_json::to_string(&DispatchEnvelope {
        ok: false,
        data: None,
        code: Some(err.code()),
        error: Some(err.message().to_string()),
    })
    .unwrap_or_else(|_| r#"{"ok":false,"code":"RUNTIME_ERROR","error":"序列化错误失败"}"#.into())
}

#[cfg(test)]
mod tests;
