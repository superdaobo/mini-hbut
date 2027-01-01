// lib.rs
//
// 逻辑文档: lib_logic.md
// 主要功能: Tauri 后端逻辑入口
//
// 本文件主要职责:
// 1. 模块声明与必要公共类型（AppState、DB 常量、DTO re-export）
// 2. Tauri builder / setup / 状态注册与 generate_handler 组合
// 3. Tauri Command 按领域拆分至 transport/tauri/，此处仅组合注册，不做业务实现

mod account;
#[cfg(target_os = "android")]
pub mod android_keyring;
pub mod commands;
#[cfg(debug_assertions)]
pub mod debug_bridge;
mod debug_config;
mod diagnostics;
// #809：Windows dev 深链注册守卫（dev 不再劫持 HKCU minihbut 协议关联）。
pub mod deep_link_register;
mod hotfix;
#[cfg(feature = "bridge")]
pub mod http_server;
// #622：设备 Enrollment / Ed25519 签名批准 / 设备撤销（私钥只进 OS keyring，fail closed）。
pub mod identity;
pub mod modules;
// goal-18：学号核验（新版本客户端 → student-auth /school/verify；cookie 只在 Rust 侧）
pub mod school_verify;
pub mod transport;

// #1482：零 Tauri 依赖核心业务与底座重导出，保持既有 crate::* 模块路径与五端强类型直调语义不变。
pub use mini_hbut_core::{
    app_state, application, context, credential_store, db, grade, hbut_auth_log, hbut_debug,
    hbut_session_log, http_client, parser, ports, qxzkb_options, runtime_log, secret_envelope,
    semester_catalog, utils, AppState, CoreContext, DB_FILENAME, GRADE_TEACHER_CACHE_TABLE,
};

pub use domain::academic::{CalendarEvent, Classroom, Exam, Ranking, ScheduleCourse};
pub use domain::auth::{IdentityRole, LoginPageInfo, UserInfo};
pub use grade::domain::Grade;
pub use hbut_domain as domain;

use commands::{
    delete_remembered_credential, load_remembered_credential, load_session_password,
    save_remembered_credential,
};
use http_client::HbutClient;
use tauri::path::BaseDirectory;
use tauri::Manager;

use modules::ai::*;
use modules::chaoxing_checkin::commands as chaoxing_checkin_cmd;
use modules::one_code::*;
use modules::sports_venue::*;
use modules::usage_stats::commands as usage_stats_cmd;

// DTO / 传输辅助 re-export：保持 crate::Xxx 路径可解析（modules/* 与 http_server 引用）
pub use transport::tauri::auth::{
    ChaoxingLoginContext, ChaoxingLoginResult, ChaoxingQrInitResponse, ChaoxingQrStatusResponse,
    PortalQrInitResponse, PortalQrStatusResponse,
};
pub use transport::tauri::chaoxing::{
    ChaoxingClassDownloadRequest, ChaoxingClassInviteRequest, ChaoxingClassResourceAccessRequest,
    ChaoxingClassResourcesRequest, ChaoxingClassSsoRequest, ChaoxingCourseOutlineRequest,
    ChaoxingCourseProgressRequest, ChaoxingCourseScoreRequest, ChaoxingCoursesRequest,
    ChaoxingKnowledgeCardsRequest, ChaoxingSessionStatusRequest, ChaoxingVideoStatusRequest,
};
#[cfg(feature = "mobile-full")]
pub use transport::tauri::chaoxing::{
    ChaoxingLaunchUrlRequest, ChaoxingReportProgressRequest, OnlineLearningClearCacheRequest,
    OnlineLearningOverviewRequest, OnlineLearningSyncRequest, OnlineLearningSyncRunsRequest,
    YuketangCourseChaptersRequest, YuketangCourseOutlineRequest, YuketangCourseProgressRequest,
    YuketangCoursesRequest, YuketangHeartbeatRequest, YuketangLeafInfoRequest,
    YuketangPollQrLoginRequest, YuketangQrCreateRequest,
};
pub(crate) use transport::tauri::config::{
    get_temp_upload_endpoint_config, DEFAULT_TEMP_UPLOAD_ENDPOINT,
};
pub use transport::tauri::course_selection::{
    CourseSelectionChildClassesRequest, CourseSelectionDetailRequest,
    CourseSelectionEndTimeRequest, CourseSelectionListRequest, CourseSelectionSelectRequest,
    CourseSelectionSelectedCoursesRequest, CourseSelectionWithdrawRequest,
};
pub use transport::tauri::qxzkb::QxzkbQuery;
pub use transport::tauri::schedule::{
    AddCustomScheduleCourseRequest, AddScheduleEventRequest, DeleteCustomScheduleCourseRequest,
    ReplaceScheduleEventsRequest, ScheduleExportEvent, ScheduleExportRequest,
    SyncScheduleEventInput, UpdateCustomScheduleCourseRequest, UpdateScheduleEventRequest,
};
pub(crate) use transport::tauri::system::open_external_url_impl;
pub(crate) use transport::tauri::update::{
    save_export_file_impl, SaveExportFileRequest, SaveExportFileResult,
};

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_com_hbut_mini_MainActivity_initNdkContext(
    mut env: jni::JNIEnv<'_>,
    _this: jni::objects::JObject<'_>,
    activity: jni::objects::JObject<'_>,
) {
    if hbut_android_runtime::initialize(&mut env, &activity).is_err() {
        let _ = env.exception_clear();
        log::warn!("Android ApplicationContext unavailable");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // #991：进程启动时刻必须在这里**最先**记录。`runtime_log` 的 `uptime_ms` 原本是惰性的
    // （首次推送日志才起算），release 构建启动期无日志时该值为 0，会让前端把「原生前置耗时」
    // 算成假的 0ms。显式标记后，`stats()` 给出的才是真正的进程启动时间与墙钟。
    runtime_log::mark_process_start();
    #[cfg(target_os = "android")]
    android_keyring::install();

    let builder = tauri::Builder::default();

    // #671 线上可观测性：文件日志（LogDir）+ stdout（dev 可见）。release 版 stderr 被
    // windows_subsystem 丢弃，关键链路（identity / credential_store）必须有落盘日志。
    // 级别策略：release 默认 Warn（identity / credential_store 放宽 Info）；dev 全局
    // 只开 Info —— 第三方 crate 的内部 DEBUG 是刷屏主源（#721 实测 selectors /
    // html5ever / cookie_store / keyring 占文件日志 95% 左右，cookie_store 还会把
    // Set-Cookie 明文落盘），统一压到 Info 上限；自家代码按最具体前缀优先原则，
    // 通过 hbut_helper 前缀覆盖保持全量 Debug。
    // 单文件 1MB，保留最近 3 份（KeepSome）。
    let mut log_plugin = tauri_plugin_log::Builder::new()
        .level(if cfg!(debug_assertions) {
            log::LevelFilter::Info
        } else {
            log::LevelFilter::Warn
        })
        .level_for("hbut_helper::identity", log::LevelFilter::Info)
        .level_for("hbut_helper::credential_store", log::LevelFilter::Info)
        // #984：登录链路（CAS POST / caslogin / fetch_user_info 的最终 URL 与阶段归因）
        // 需要在 release 的文件日志里也留痕，否则线上只能拿到失败收口那一行。
        // http_client 此前没有任何 log:: 调用，这里放行 Info 不会引入第三方刷屏。
        .level_for("hbut_helper::http_client", log::LevelFilter::Info)
        // 图书馆预约等运行时诊断：`runtime_log` 以显式 target 落盘，release 下 stderr 被丢弃，
        // 只有放行 Info 才能在真机取证（体积已由 1MB 上限 + KeepSome(3) 限制）。
        .level_for("hbut_helper::runtime_log", log::LevelFilter::Info)
        .level_for("hbut_helper::diagnostics", log::LevelFilter::Info)
        // #1482：核心域下沉至 mini_hbut_core 后，同步放行对应模块的 Info 日志目标，保证线上可观测性零退化。
        .level_for("mini_hbut_core::identity", log::LevelFilter::Info)
        .level_for("mini_hbut_core::credential_store", log::LevelFilter::Info)
        .level_for("mini_hbut_core::http_client", log::LevelFilter::Info)
        .level_for("mini_hbut_core::runtime_log", log::LevelFilter::Info);
    #[cfg(debug_assertions)]
    {
        log_plugin = log_plugin
            .level_for("hbut_helper", log::LevelFilter::Debug)
            .level_for("mini_hbut_core", log::LevelFilter::Debug);
    }
    let builder = builder.plugin(
        log_plugin
            .max_file_size(1_000_000)
            .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(3))
            .targets([
                tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                    file_name: Some("mini-hbut".into()),
                }),
            ])
            .build(),
    );

    // #621：Single Instance 必须最早注册（Windows/Linux 深链第二实例启动时，
    // 由它把 argv 交给已运行实例；deep-link 插件随后统一转发到前端 onOpenUrl 事件）。
    // 回调只负责聚焦已运行窗口，不解析/不打印完整 deep-link（argv 含 handoff secret）。
    #[cfg(not(any(target_os = "android", target_os = "ios", target_env = "ohos")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    // #621：统一 minihbut:// 深链插件（desktop + mobile 同 source 配置，见 tauri.conf.json plugins.deep-link）。
    let builder = builder.plugin(tauri_plugin_deep_link::init());

    #[cfg(not(any(target_os = "android", target_os = "ios", target_env = "ohos")))]
    let builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        Some(vec!["--flag1", "--flag2"]),
    ));

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder.plugin(tauri_plugin_keep_screen_on::init());

    let builder = builder
        .plugin(account::frame_guard())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        // #611：自研移动后台插件骨架（Android WorkManager / iOS BGTask 统一承载层）。
        // 7 个 API 由插件内部注册：configure/disable/syncContext/getState/runNow/consumeEvents/clearContext。
        .plugin(tauri_plugin_hbut_background::init());

    #[cfg(not(any(target_os = "android", target_os = "ios", target_env = "ohos")))]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());

    let client = match HbutClient::new_unhydrated() {
        Ok(client) => client,
        Err(err) => {
            eprintln!("无法初始化网络客户端: {}", err.without_url());
            return;
        }
    };
    let context = tauri::generate_context!();
    #[cfg(any(windows, target_os = "android"))]
    let (builder, context) = hotfix::install(builder, context);
    builder
        .setup(|app| {
            // #621：Linux 始终由插件注册 scheme；Windows 仅 debug（dev）注册，生产由安装器注册。
            // #809：Windows dev 注册前经守卫判断——注册表已指向其他 exe（正式安装版）时
            // 跳过，不再每次启动劫持 HKCU minihbut 协议关联（详见 deep_link_register.rs）。
            #[cfg(any(
                all(target_os = "linux", not(target_env = "ohos")),
                all(debug_assertions, windows)
            ))]
            deep_link_register::register_with_guard(app);
            if let Ok(app_data_path) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(&app_data_path);
                std::env::set_var(
                    "HBUT_APP_DATA_DIR",
                    app_data_path.to_string_lossy().to_string(),
                );
            }
            // #1409：冷启动兜底清理上次因 Windows WebView2 文件锁延迟释放而残留的应用中心旧代际容器目录。
            modules::app_center_window::cleanup_pending_profiles_on_startup(app.handle());
            let resolved_db_path = std::env::var_os("HBUT_DB_PATH")
                .filter(|v| !v.is_empty())
                .map(std::path::PathBuf::from)
                .or_else(|| app.path().resolve(DB_FILENAME, BaseDirectory::AppData).ok());
            let startup_db_path = if let Some(db_path) = resolved_db_path {
                if let Some(parent) = db_path.parent() {
                    if !parent.as_os_str().is_empty() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                }
                db::set_default_db_path(&db_path);
                db_path
            } else {
                std::path::PathBuf::from(DB_FILENAME)
            };
            if let Ok(export_path) = app.path().resolve("exports", BaseDirectory::AppCache) {
                let _ = std::fs::create_dir_all(&export_path);
                std::env::set_var("HBUT_EXPORT_DIR", export_path.to_string_lossy().to_string());
            }
            if let Err(e) = db::init_db(&startup_db_path) {
                eprintln!("初始化数据库失败: {}", e);
            }
            // #1481：在 Tauri 入口统一装配 4 组平台边界（路径 / 密钥 / 宿主桥 / 模块目录），供命令层与本地 Bridge 共享。
            let core_ports = transport::tauri::ports_adapter::build_tauri_core_ports(
                app.handle().clone(),
                startup_db_path.clone(),
            );
            app.manage(core_ports);

            #[cfg(debug_assertions)]
            fn find_file_in_parents(
                file_name: &str,
                max_depth: usize,
            ) -> Option<std::path::PathBuf> {
                let mut dir = std::env::current_dir().ok()?;
                for _ in 0..=max_depth {
                    let candidate = dir.join(file_name);
                    if candidate.exists() {
                        return Some(candidate);
                    }
                    if !dir.pop() {
                        break;
                    }
                }
                None
            }
            fn extract_cookie_segment(raw: &str, label: &str) -> Option<String> {
                let marker = format!("{}:", label);
                let pos = raw.find(&marker)?;
                let after = &raw[pos + marker.len()..];
                let end = after.find('|').unwrap_or(after.len());
                let segment = after[..end].trim();
                if segment.is_empty() {
                    None
                } else {
                    Some(segment.to_string())
                }
            }

            #[cfg(debug_assertions)]
            fn clean_cookie_string(raw: &str) -> String {
                raw.replace("Code:", "")
                    .replace("Auth:", "")
                    .replace("Jwxt:", "")
                    .replace(" | ", "; ")
                    .trim()
                    .to_string()
            }

            #[cfg(debug_assertions)]
            fn read_access_token_from_capture(paths: &[std::path::PathBuf]) -> Option<String> {
                let token_re = regex::Regex::new(r#"\"accessToken\"\s*:\s*\"([^\"]+)\""#).ok()?;
                let auth_re = regex::Regex::new(r#"\"authorization\"\s*:\s*\"([^\"]+)\""#).ok()?;
                for path in paths {
                    let text = std::fs::read_to_string(path).ok()?;
                    let mut last: Option<String> = None;
                    for cap in token_re.captures_iter(&text) {
                        if let Some(m) = cap.get(1) {
                            let value = m.as_str().trim().to_string();
                            if !value.is_empty() {
                                last = Some(value);
                            }
                        }
                    }
                    if last.is_none() {
                        for cap in auth_re.captures_iter(&text) {
                            if let Some(m) = cap.get(1) {
                                let value = m.as_str().trim().to_string();
                                if !value.is_empty() {
                                    last = Some(value);
                                }
                            }
                        }
                    }
                    if last.is_some() {
                        return last;
                    }
                }
                None
            }

            // 统一改为前端跨平台通知监控（Capacitor/Tauri 共用），
            // 这里不再启动 Rust 侧后台循环，避免桌面端重复通知。
            // 启动时尝试加载最近会话凭据 + auth_cookie_v2 全域 cookie（#348）
            let mut restored_any = false;
            let mut token_loaded = false;
            let rt_handle = tauri::async_runtime::handle();
            if let Ok(Some(session)) = db::get_latest_user_session(&startup_db_path) {
                let student_id = session.student_id.clone();
                let cookies = session.cookies.clone();
                let password = session.password.clone();
                let token = session.one_code_token.clone();
                let mut code_cookie = None;
                let mut auth_cookie = None;
                let mut jwxt_cookie = None;
                if !cookies.is_empty() {
                    code_cookie = extract_cookie_segment(&cookies, "Code");
                    auth_cookie = extract_cookie_segment(&cookies, "Auth");
                    jwxt_cookie = extract_cookie_segment(&cookies, "Jwxt");
                }

                let should_restore =
                    code_cookie.is_some() || auth_cookie.is_some() || jwxt_cookie.is_some();
                let should_set_credentials = !password.is_empty();
                let should_set_token = !token.is_empty();
                token_loaded = should_set_token;
                let state = app.state::<AppState>();
                restored_any = rt_handle.inner().block_on(async {
                    let mut client = state.client.write().await;
                    // 在会话锁内用同一批 v2 行判定并恢复，避免重复读库和解密。
                    let cookie_rows =
                        db::load_auth_cookies_for_student(&startup_db_path, &student_id);
                    let has_v2 = cookie_rows.as_ref().is_ok_and(|rows| !rows.is_empty());
                    if should_restore
                        || should_set_credentials
                        || should_set_token
                        || has_v2
                        || !student_id.trim().is_empty()
                    {
                        match cookie_rows {
                            Ok(rows) if !student_id.trim().is_empty() => {
                                client.hydrate_session_cookies_from_rows(&student_id, &rows);
                            }
                            // 读取失败仍沿用原有重试；空学号按原路径解析最近会话。
                            _ => client.hydrate_session_cookies_from_store(Some(&student_id)),
                        }
                        if should_restore {
                            let _ = client.restore_cookie_snapshot(
                                code_cookie,
                                auth_cookie,
                                jwxt_cookie,
                            );
                        }
                        if should_set_credentials {
                            client.set_credentials(student_id.clone(), password);
                        }
                        if should_set_token {
                            let expires_at =
                                chrono::DateTime::parse_from_rfc3339(&session.token_expires_at)
                                    .ok()
                                    .map(|dt| dt.with_timezone(&chrono::Utc));
                            let refresh = if session.refresh_token.trim().is_empty() {
                                None
                            } else {
                                Some(session.refresh_token.clone())
                            };
                            client.set_electricity_session(token, refresh, expires_at);
                        }
                    }
                    should_restore || has_v2
                });
            } else {
                // 无 user_sessions 行时仍尝试 v2 / 文件快照
                let state = app.state::<AppState>();
                rt_handle.inner().block_on(async {
                    let mut client = state.client.write().await;
                    client.hydrate_session_cookies_from_store(None);
                });
            }
            #[cfg(debug_assertions)]
            if !restored_any {
                if let Some(path) = find_file_in_parents("rust_backend_session.json", 6) {
                    if let Ok(text) = std::fs::read_to_string(path) {
                        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                            if let Some(snapshot) = json.get("cookie_snapshot") {
                                let code_raw =
                                    snapshot.get("code").and_then(|v| v.as_str()).unwrap_or("");
                                let auth_raw =
                                    snapshot.get("auth").and_then(|v| v.as_str()).unwrap_or("");
                                let jwxt_raw =
                                    snapshot.get("jwxt").and_then(|v| v.as_str()).unwrap_or("");

                                let cleaned_code = clean_cookie_string(code_raw);
                                let cleaned_auth = clean_cookie_string(auth_raw);
                                let cleaned_jwxt = clean_cookie_string(jwxt_raw);

                                let code_cookie = extract_cookie_segment(code_raw, "Code")
                                    .or_else(|| extract_cookie_segment(auth_raw, "Code"))
                                    .or_else(|| extract_cookie_segment(jwxt_raw, "Code"))
                                    .or_else(|| {
                                        if cleaned_code.is_empty() {
                                            None
                                        } else {
                                            Some(cleaned_code)
                                        }
                                    });
                                let auth_cookie = extract_cookie_segment(auth_raw, "Auth")
                                    .or_else(|| extract_cookie_segment(code_raw, "Auth"))
                                    .or_else(|| extract_cookie_segment(jwxt_raw, "Auth"))
                                    .or_else(|| {
                                        if cleaned_auth.is_empty() {
                                            None
                                        } else {
                                            Some(cleaned_auth)
                                        }
                                    });
                                let jwxt_cookie = extract_cookie_segment(jwxt_raw, "Jwxt")
                                    .or_else(|| extract_cookie_segment(code_raw, "Jwxt"))
                                    .or_else(|| extract_cookie_segment(auth_raw, "Jwxt"))
                                    .or_else(|| {
                                        if cleaned_jwxt.is_empty() {
                                            None
                                        } else {
                                            Some(cleaned_jwxt)
                                        }
                                    });

                                if code_cookie.is_some()
                                    || auth_cookie.is_some()
                                    || jwxt_cookie.is_some()
                                {
                                    let state = app.state::<AppState>();
                                    rt_handle.inner().block_on(async {
                                        let mut client = state.client.write().await;
                                        let _ = client.restore_cookie_snapshot(
                                            code_cookie,
                                            auth_cookie,
                                            jwxt_cookie,
                                        );
                                    });
                                }
                            }
                        }
                    }
                }
            }
            #[cfg(debug_assertions)]
            if !token_loaded {
                let mut capture_paths: Vec<std::path::PathBuf> = Vec::new();
                if let Some(path) = find_file_in_parents("captured_requests1.json", 6) {
                    capture_paths.push(path);
                }
                if let Some(path) = find_file_in_parents("captured_requests.json", 6) {
                    capture_paths.push(path);
                }
                if let Some(token) = read_access_token_from_capture(&capture_paths) {
                    let state = app.state::<AppState>();
                    rt_handle.inner().block_on(async {
                        let mut client = state.client.write().await;
                        client.set_electricity_token(token);
                    });
                }
            }
            #[cfg(not(debug_assertions))]
            let _ = (restored_any, token_loaded);

            // 启动本地 HTTP Bridge 服务；具体平台/构建开关由 http_server 统一判断（#594 bridge feature 关闭时不编译）。
            // setup 运行在主线程，先进入 Tauri 共享 Tokio 上下文，让 http_server 复用既有线程池而不新建 runtime。
            #[cfg(feature = "bridge")]
            {
                let client = app.state::<AppState>().client.clone();
                let _rt_guard = rt_handle.inner().enter();
                crate::http_server::spawn_http_server(client, app.handle().clone());
            }
            Ok(())
        })
        .manage(AppState::new(client))
        .manage(chaoxing_checkin_cmd::CheckinState::new())
        .manage(std::sync::Arc::new(
            modules::mini_app_container::MiniAppContainerState::default(),
        ))
        .invoke_handler(tauri::generate_handler![
            hotfix::shell_hotfix,
            modules::mini_app_container::mini_app_open,
            modules::mini_app_container::mini_app_close,
            modules::mini_app_container::mini_app_open_external,
            modules::mini_app_container::mini_app_school_login_feedback,
            transport::tauri::auth::get_login_page,
            transport::tauri::auth::get_captcha,
            transport::tauri::auth::recognize_captcha,
            // #755：一键切换账号（多账号并存 + keyring 凭据）
            transport::tauri::account::list_saved_accounts,
            transport::tauri::account::switch_active_account,
            // #1061：在线切号（本地注入 + 目标账号在线验证 + 必要时专属重登复验）
            transport::tauri::account::switch_active_account_online,
            transport::tauri::account::delete_saved_account,
            transport::tauri::config::set_ocr_endpoint,
            transport::tauri::config::set_ocr_runtime_config,
            transport::tauri::config::set_ocr_telemetry_context,
            transport::tauri::config::get_ocr_runtime_status,
            transport::tauri::config::set_temp_upload_endpoint,
            transport::tauri::config::fetch_remote_config,
            transport::tauri::config::fetch_remote_json,
            transport::tauri::config::probe_remote_url,
            transport::tauri::system::exit_app,
            transport::tauri::update::download_deyihei_font,
            transport::tauri::update::download_deyihei_font_payload,
            transport::tauri::update::download_remote_font_payload,
            transport::tauri::update::cache_remote_image,
            transport::tauri::update::save_export_file,
            debug_config::get_debug_runtime_config,
            debug_config::set_debug_runtime_config,
            #[cfg(debug_assertions)]
            debug_bridge::set_debug_bridge_ready,
            #[cfg(debug_assertions)]
            debug_bridge::complete_debug_screenshot,
            #[cfg(debug_assertions)]
            debug_bridge::complete_debug_open_module,
            #[cfg(debug_assertions)]
            debug_bridge::complete_debug_reset_more_modules,
            #[cfg(debug_assertions)]
            debug_bridge::complete_debug_state,
            #[cfg(debug_assertions)]
            debug_bridge::debug_frontend_eval_result,
            #[cfg(debug_assertions)]
            debug_bridge::save_debug_capture_file,
            diagnostics::diag_get_runtime_snapshot,
            diagnostics::diag_upload_diagnostic_report,
            transport::tauri::system::get_runtime_logs,
            transport::tauri::system::clear_runtime_logs,
            transport::tauri::system::push_runtime_log,
            transport::tauri::system::get_runtime_diag,
            transport::tauri::system::open_external_url,
            transport::tauri::system::open_android_battery_settings,
            // #1251 / #1409 / #1410：应用中心第三方应用独立无权限子窗口、按学号隔离持久化容器管理与登录回焦唤醒（仅 main 窗口可调用，子窗口零 IPC 权限）
            modules::app_center_window::app_center_open_window,
            modules::app_center_window::app_center_close_all_windows,
            modules::app_center_window::app_center_list_windows,
            modules::app_center_window::app_center_clear_profile_data,
            modules::app_center_window::app_center_focus_main_window,
            modules::app_center_window::app_center_complete_school_login,
            modules::school_website_embed::school_website_embed_open,
            modules::school_website_embed::school_website_embed_resize,
            modules::school_website_embed::school_website_embed_close,
            // 2026-10-19：图书馆预约官方页面内嵌（座位提交需 cxCaptcha 人工验证）
            modules::library_reserve_embed::library_reserve_embed_open,
            modules::library_reserve_embed::library_reserve_embed_resize,
            modules::library_reserve_embed::library_reserve_embed_close,
            // #1081：iOS 无 Window::add_child → 改走 Bridge 反向代理 + iframe
            modules::library_reserve_embed::library_reserve_embed_proxy_url,
            // P4-A（#1342）& #1361：学习通官方页面内嵌子 WebView（学生/教师复用会话注入基础设施）
            modules::chaoxing_embed::chaoxing_embed_open,
            modules::chaoxing_embed::chaoxing_embed_close,
            modules::chaoxing_embed::chaoxing_embed_zoom,
            modules::chaoxing_embed::chaoxing_embed_resize,
            // #719：冷启动校内证书探测（独立严格校验客户端，结果供「我的」页兼容模式提示）
            modules::cert_probe::probe_school_cert_status,
            // #452：长后台回前台 ensure/respawn loopback HTTP Bridge
            #[cfg(feature = "bridge")]
            http_server::ensure_http_bridge,
            // #1163 T02：Bridge 会话令牌仅向主窗口下发（模块窗口/外部页面不得取得）
            #[cfg(feature = "bridge")]
            http_server::bridge_session_token,
            transport::tauri::module_fetch::module_session_fetch,
            transport::tauri::module_fetch::module_instance_register,
            transport::tauri::module_fetch::module_instance_unregister,
            transport::tauri::module_fetch::module_instances_clear,
            transport::tauri::update::prepare_module_bundle,
            transport::tauri::system::open_file_with_system,
            transport::tauri::update::open_module_bundle_window,
            transport::tauri::system::resource_share_direct_url_native,
            transport::tauri::system::resource_share_fetch_file_payload_native,
            transport::tauri::system::resource_share_list_dir_native,
            transport::tauri::notification::send_test_notification_native,
            transport::tauri::notification::send_local_notification_native,
            transport::tauri::notification::schedule_local_notification_native,
            transport::tauri::notification::get_pending_local_notifications_native,
            transport::tauri::notification::cancel_local_notifications_native,
            transport::tauri::notification::get_notification_permission_native,
            transport::tauri::notification::request_notification_permission_native,
            transport::tauri::auth::login,
            transport::tauri::auth::portal_qr_init_login,
            transport::tauri::auth::portal_qr_check_status,
            transport::tauri::auth::portal_qr_confirm_login,
            transport::tauri::auth::chaoxing_qr_init_login,
            transport::tauri::auth::chaoxing_qr_refresh_login,
            transport::tauri::auth::chaoxing_qr_check_status,
            transport::tauri::auth::chaoxing_qr_confirm_login,
            transport::tauri::auth::chaoxing_password_login,
            transport::tauri::auth::logout,
            save_remembered_credential,
            load_remembered_credential,
            load_session_password,
            delete_remembered_credential,
            commands::campus_network::campus_network_probe,
            commands::campus_network::campus_network_login,
            commands::campus_network::campus_network_logout,
            transport::tauri::auth::restore_session,
            transport::tauri::auth::restore_latest_session,
            transport::tauri::auth::has_restorable_credentials,
            transport::tauri::auth::auto_relogin_from_stored,
            transport::tauri::auth::set_offline_user_context,
            transport::tauri::auth::checkpoint_session,
            transport::tauri::auth::get_cookies,
            transport::tauri::auth::refresh_session,
            transport::tauri::grades::sync_grades,
            transport::tauri::grades::get_grade_teacher_cache,
            transport::tauri::grades::sync_grade_teachers_current_semester,
            transport::tauri::grades::get_grades_local,
            transport::tauri::schedule::sync_schedule,
            transport::tauri::schedule::get_schedule_local,
            transport::tauri::schedule::list_custom_schedule_courses,
            transport::tauri::schedule::list_all_custom_schedule_courses,
            transport::tauri::schedule::add_custom_schedule_course,
            transport::tauri::schedule::delete_custom_schedule_course,
            transport::tauri::schedule::update_custom_schedule_course,
            transport::tauri::schedule::export_schedule_calendar,
            transport::tauri::schedule::add_schedule_event,
            transport::tauri::schedule::list_schedule_events_range,
            transport::tauri::schedule::list_schedule_events_all,
            transport::tauri::schedule::replace_schedule_events,
            transport::tauri::schedule::update_schedule_event,
            transport::tauri::schedule::delete_schedule_event,
            transport::tauri::academic::fetch_exams,
            transport::tauri::academic::fetch_ranking,
            transport::tauri::academic::fetch_student_info,
            transport::tauri::forum::school_inbox_fetch,
            transport::tauri::forum::school_inbox_detail_fetch,
            transport::tauri::forum::school_inbox_mark_read,
            transport::tauri::forum::smart_orientation_list_panels,
            transport::tauri::forum::smart_orientation_list_messages,
            transport::tauri::forum::smart_orientation_profile_blocks,
            transport::tauri::academic::fetch_personal_login_access_info,
            transport::tauri::academic::fetch_semesters,
            transport::tauri::academic::fetch_classroom_buildings,
            transport::tauri::academic::fetch_classrooms,
            transport::tauri::academic::fetch_training_plan_options,
            transport::tauri::academic::fetch_training_plan_jys,
            transport::tauri::academic::fetch_training_plan_courses,
            transport::tauri::academic::fetch_calendar_data,
            transport::tauri::academic::fetch_academic_progress,
            transport::tauri::qxzkb::fetch_qxzkb_options,
            transport::tauri::qxzkb::fetch_qxzkb_jcinfo,
            transport::tauri::qxzkb::fetch_qxzkb_zyxx,
            transport::tauri::qxzkb::fetch_qxzkb_kkjys,
            transport::tauri::qxzkb::fetch_qxzkb_list,
            transport::tauri::course_selection::fetch_course_selection_overview,
            transport::tauri::course_selection::fetch_course_selection_list,
            transport::tauri::course_selection::fetch_course_selection_end_time,
            transport::tauri::course_selection::fetch_course_selection_child_classes,
            transport::tauri::course_selection::select_course_selection_course,
            transport::tauri::course_selection::withdraw_course_selection_course,
            transport::tauri::course_selection::fetch_course_selection_selected_courses,
            transport::tauri::course_selection::fetch_course_selection_detail_intro,
            transport::tauri::course_selection::fetch_course_selection_detail_teacher,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::online_learning_overview,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::online_learning_sync_now,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::online_learning_list_sync_runs,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::online_learning_clear_cache,
            transport::tauri::chaoxing::chaoxing_get_session_status,
            transport::tauri::chaoxing::chaoxing_class_ensure_sso,
            transport::tauri::chaoxing::chaoxing_class_preview_invite,
            transport::tauri::chaoxing::chaoxing_class_accept_invite,
            transport::tauri::chaoxing::chaoxing_class_list_resources,
            transport::tauri::chaoxing::chaoxing_class_resolve_resource,
            transport::tauri::chaoxing::chaoxing_class_download_resource,
            transport::tauri::chaoxing::chaoxing_sso_get_diag,
            transport::tauri::chaoxing::chaoxing_fetch_courses,
            transport::tauri::chaoxing::chaoxing_fetch_course_outline,
            transport::tauri::chaoxing::chaoxing_fetch_course_progress,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::chaoxing_get_launch_url,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_create_qr_login,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_poll_qr_login,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_fetch_courses,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_fetch_course_outline,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_fetch_course_progress,
            transport::tauri::chaoxing::chaoxing_get_knowledge_cards,
            transport::tauri::chaoxing::chaoxing_get_video_status,
            transport::tauri::chaoxing::chaoxing_fetch_course_score,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::chaoxing_report_progress,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_get_course_chapters,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_get_leaf_info,
            #[cfg(feature = "mobile-full")]
            transport::tauri::chaoxing::yuketang_send_heartbeat,
            transport::tauri::academic::fetch_library_dict,
            transport::tauri::academic::search_library_books,
            transport::tauri::academic::fetch_library_book_detail,
            transport::tauri::electricity::electricity_query_account,
            transport::tauri::electricity::refresh_electricity_token,
            transport::tauri::electricity::fetch_transaction_history,
            transport::tauri::electricity::fetch_balance_trade_list,
            transport::tauri::electricity::fetch_trade_list_config,
            transport::tauri::electricity::campus_code_fetch_config,
            transport::tauri::electricity::campus_code_fetch_qrcode,
            transport::tauri::electricity::campus_code_fetch_order_status,
            hbut_ai_init,
            hbut_ai_upload,
            hbut_ai_chat,
            hbut_one_code_token,
            one_code_app_open_prepare,
            electricity_usage_stats,
            sports_venue_bootstrap,
            sports_venue_detail,
            sports_venue_reserve,
            sports_venue_orders,
            sports_venue_records,
            sports_venue_pay,
            sports_venue_cancel_pay,
            transport::tauri::teaching_eval::teaching_eval_list,
            transport::tauri::teaching_eval::teaching_eval_form,
            transport::tauri::teaching_eval::teaching_eval_submit,
            transport::tauri::widget::write_widget_snapshot,
            transport::tauri::widget::clear_widget_snapshot,
            transport::tauri::widget::write_widget_theme_color,
            transport::tauri::widget::write_widget_theme_mode,
            transport::tauri::widget::request_widget_refresh,
            transport::tauri::widget::write_electricity_snapshot,
            transport::tauri::widget::write_exam_snapshot,
            transport::tauri::widget::write_widget_events,
            transport::tauri::widget::debug_widget_paths,
            transport::tauri::system::backup_database_now,
            chaoxing_checkin_cmd::chaoxing_checkin_list,
            chaoxing_checkin_cmd::chaoxing_checkin_submit_common,
            chaoxing_checkin_cmd::chaoxing_checkin_submit_location,
            chaoxing_checkin_cmd::chaoxing_checkin_upload_photo,
            chaoxing_checkin_cmd::chaoxing_checkin_submit_photo,
            chaoxing_checkin_cmd::chaoxing_checkin_submit_qrcode,
            chaoxing_checkin_cmd::chaoxing_checkin_submit_gesture,
            chaoxing_checkin_cmd::chaoxing_checkin_history,
            chaoxing_checkin_cmd::chaoxing_checkin_parse_qr_url,
            transport::tauri::qr_scan::scan_qr_code,
            transport::tauri::qr_scan::pick_qr_from_album,
            chaoxing_checkin_cmd::chaoxing_checkin_decode_qr_image,
            chaoxing_checkin_cmd::chaoxing_checkin_capture_screen_qr,
            chaoxing_checkin_cmd::clear_chaoxing_data,
            usage_stats_cmd::usage_stats_record_event,
            usage_stats_cmd::usage_stats_end_session,
            usage_stats_cmd::usage_stats_upsert_device_profile,
            usage_stats_cmd::usage_stats_rebind_pending_identity,
            usage_stats_cmd::usage_stats_get_personal_summary,
            usage_stats_cmd::usage_stats_list_pending_upload,
            usage_stats_cmd::usage_stats_mark_uploaded,
            modules::weather::fetch_weather,
            // #622：设备身份 commands（统一 identity_ 前缀；追加，不删 #610/#621 的注册）
            identity::commands::identity_device_status,
            identity::commands::identity_core_fetch,
            identity::commands::identity_get_public_key,
            identity::commands::identity_enroll_device,
            identity::commands::identity_sign_auth_request,
            // P1-1（#1212）：设备密钥对 v2 canonical 的正式签名路径
            identity::commands::identity_build_v2_canonical,
            identity::commands::identity_sign_canonical,
            account::identity_account_action,
            // goal-18：学号核验（桌面 / iOS；Android 返回 unsupported）
            school_verify::command::identity_school_verify,
            school_verify::login_command::identity_school_login_detail,
            school_verify::login_command::identity_school_login_approve,
            school_verify::login_command::identity_school_login_deny,
            // #1253：应用中心公开目录拉取（GET /school/apps/catalog，严格白名单过滤）
            school_verify::app_catalog::app_center_fetch_catalog,
            // P1-2（#1213）：首次登记 / 换机（新设备发起 + 旧设备批准）
            identity::commands::identity_sign_rebind,
            identity::commands::identity_enroll_v2,
            identity::commands::identity_rebind_request_v2,
            identity::commands::identity_rebind_approve_v2,
            identity::commands::identity_v2_service_base,
            identity::commands::identity_revoke_current_device_local,
            identity::commands::identity_fetch_auth_history,
            // #902：设备换票（Device 签名 + 一次性 challenge → resource-scoped JWT AT）
            identity::commands::identity_device_token,
            // P2-4（#1208）：OIDC 统一登录（授权码 + PKCE；begin/complete/session_status/logout）
            // P2-5（#1209）：refresh token 刷新（默认路径）+ access_token 唯一出口（force 强制刷新）
            identity::oidc_commands::identity_oidc_refresh,
            identity::oidc_commands::identity_oidc_access_token,
            identity::oidc_commands::identity_oidc_begin,
            identity::oidc_commands::identity_oidc_complete,
            identity::oidc_commands::identity_oidc_begin_loopback,
            identity::oidc_commands::identity_oidc_await_callback,
            identity::oidc_commands::identity_oidc_session_status,
            identity::oidc_commands::identity_oidc_logout,
            // #1442：无感静默 Casdoor 建号/换票（仅 main 窗口可调用）
            identity::silent_session::identity_silent_bootstrap,
            // P0-7：身份 v2 DEV 签名自检缝（生产 fail closed：仅 debug 构建且
            // 环境变量 MINI_HBUT_IDENTITY_V2_DEV=1 时可用；命令存在但拒绝服务）
            identity::v2_dev_seam::identity_v2_dev_sign_selfcheck,
            // #1019：教师门户 V2 只读命令（E0 预注册 stub；E2/E5/E6 只改实现文件，不再改本文件）
            transport::tauri::teacher::teacher_profile_fetch,
            transport::tauri::teacher::teacher_teaching_fetch,
            transport::tauri::teacher::teacher_exams_fetch,
            transport::tauri::teacher::teacher_notices_fetch,
            // goal-21：教师端新增只读命令（考勤/工作量/工作流/考试事务/学分/
            // 调停补/名册/成绩录入/课表列表/门户卡/学习通教师侧 4 条）
            transport::tauri::teacher::teacher_attendance_fetch,
            transport::tauri::teacher::teacher_workload_fetch,
            transport::tauri::teacher::teacher_workflow_fetch,
            transport::tauri::teacher::teacher_exam_affairs_fetch,
            transport::tauri::teacher::teacher_credits_fetch,
            transport::tauri::teacher::teacher_adjustment_fetch,
            transport::tauri::teacher::teacher_roster_fetch,
            transport::tauri::teacher::teacher_roster_by_class_fetch,
            transport::tauri::teacher::teacher_grade_entry_fetch,
            transport::tauri::teacher::teacher_schedule_lists_fetch,
            transport::tauri::teacher::teacher_class_schedule_fetch,
            transport::tauri::teacher::teacher_room_schedule_fetch,
            transport::tauri::teacher::teacher_portal_cards_fetch,
            transport::tauri::teacher::teacher_campus_code_fetch,
            transport::tauri::teacher::teacher_chaoxing_courses_fetch,
            transport::tauri::teacher::teacher_chaoxing_analytics_fetch,
            transport::tauri::teacher::teacher_chaoxing_scores_fetch,
            transport::tauri::teacher::teacher_chaoxing_monitor_fetch,
            // #1361：教师端学习通作业 / 考试官方 WebView URL（实时获取一次性 enc，绝不缓存）
            transport::tauri::teacher::teacher_chaoxing_webview_url_fetch,
            // #1358：教师端一码通（钱包聚合余额 / 无实体卡过滤 / 本人流水 / 通知 / 仅网费）
            transport::tauri::teacher::teacher_one_code_overview_fetch,
            transport::tauri::teacher::teacher_one_code_trades_fetch,
            // #1052：图书馆预约（超星 reserve）基础链路——应用目录 + 真实入口/凭证解析
            transport::tauri::library_reserve::library_reserve_list_apps,
            transport::tauri::library_reserve::library_reserve_resolve_entry,
            transport::tauri::library_reserve::library_reserve_resolve_all,
            // #1053：图书馆预约·静音仓/研讨室（PC 版 reservepc）——查询 + 提交 + 取消
            transport::tauri::library_reserve::library_reserve_item_info,
            transport::tauri::library_reserve::library_reserve_time_list,
            // 实测新增（2026-10-19）：时段 ID（提交 intervalIds 用）
            transport::tauri::library_reserve::library_reserve_item_setting,
            transport::tauri::library_reserve::library_reserve_item_occupancy,
            transport::tauri::library_reserve::library_reserve_my_reservations,
            transport::tauri::library_reserve::library_reserve_user_view_flag,
            transport::tauri::library_reserve::library_reserve_open_team,
            transport::tauri::library_reserve::library_reserve_team_list,
            transport::tauri::library_reserve::library_reserve_person_roles,
            transport::tauri::library_reserve::library_reserve_dialog,
            transport::tauri::library_reserve::library_reserve_submit,
            transport::tauri::library_reserve::library_reserve_cancel,
            // #1054：图书馆预约·座位预约（seatengine）只读查询
            // （选座 / 提交 / 签到 / 暂离契约未抓到，暂不提供）
            transport::tauri::library_reserve::library_reserve_seat_config,
            transport::tauri::library_reserve::library_reserve_seat_my_reservations,
            transport::tauri::library_reserve::library_reserve_seat_entrance_config,
            transport::tauri::library_reserve::library_reserve_seat_identity_verify,
            transport::tauri::library_reserve::library_reserve_seat_i18n,
            // #1054：座位预约余量查询 / 找空座位（POST 表单；只读）
            transport::tauri::library_reserve::library_reserve_seat_rooms,
            transport::tauri::library_reserve::library_reserve_seat_levels,
            transport::tauri::library_reserve::library_reserve_seat_time_range,
            transport::tauri::library_reserve::library_reserve_seat_match,
            // #1054：座位预约提交（快速预约链路：验证码 + 提交随机串 + 提交）
            transport::tauri::library_reserve::library_reserve_seat_submit_prepare,
            transport::tauri::library_reserve::library_reserve_seat_submit,
            transport::tauri::chaoxing::tasks::chaoxing_fetch_exams_all_courses,
            transport::tauri::chaoxing::tasks::chaoxing_fetch_study_record,
            transport::tauri::chaoxing::tasks::chaoxing_fetch_tasks_all_courses,
            transport::tauri::chaoxing::tasks::chaoxing_fetch_works_all_courses,
            transport::tauri::chaoxing::tasks::chaoxing_resolve_task_url,
        ])
        .run(context)
        .expect("error while running tauri application");
}
