//! `CoreDispatcher` 全量分域契约对照清单与无 Tauri 宿主机单元测试。

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use base64::{engine::general_purpose, Engine as _};
use serde_json::{json, Value};

use super::*;
use crate::ports::testing::{
    FailingSecretStore, InMemorySecretStore, NoopHostBridge, StaticModuleHost, TempDirRuntimePaths,
};
use crate::ports::{CorePorts, HostBridge};

/// 记录型 `HostBridge` 替身：校验外链、通知与小组件快照透传。
#[derive(Default)]
struct RecordingHostBridge {
    urls: Mutex<Vec<String>>,
    notifications: Mutex<Vec<(String, String, Option<String>)>>,
    scheduled: Mutex<Vec<String>>,
    widgets: Mutex<Vec<(String, String)>>,
}

impl HostBridge for RecordingHostBridge {
    fn open_external_url(&self, url: &str) -> Result<(), String> {
        self.urls.lock().expect("urls lock").push(url.to_string());
        Ok(())
    }

    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String> {
        self.notifications.lock().expect("notify lock").push((
            title.to_string(),
            body.to_string(),
            payload.map(str::to_string),
        ));
        Ok(())
    }

    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String> {
        self.scheduled
            .lock()
            .expect("scheduled lock")
            .push(req_json.to_string());
        Ok(())
    }

    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String> {
        self.widgets
            .lock()
            .expect("widgets lock")
            .push((kind.to_string(), payload_json.to_string()));
        Ok(())
    }

    fn emit_event(&self, _event: &str, _payload_json: &str) -> Result<(), String> {
        Ok(())
    }
}

fn build_test_dispatcher() -> (tempfile::TempDir, CoreDispatcher, Arc<RecordingHostBridge>) {
    let temp = tempfile::tempdir().expect("创建临时目录失败");
    let host = Arc::new(RecordingHostBridge::default());
    let ports = Arc::new(CorePorts::new(
        Arc::new(TempDirRuntimePaths::new(temp.path())),
        Arc::new(InMemorySecretStore::new()),
        Arc::clone(&host) as Arc<dyn HostBridge>,
        Arc::new(StaticModuleHost::new(temp.path().join("modules"))),
    ));
    let dispatcher = CoreDispatcher::new(ports).expect("初始化分发器失败");
    (temp, dispatcher, host)
}

#[test]
fn supported_and_unsupported_command_registries_are_exact_unique_and_disjoint() {
    // 1. 聚合各分域子模块命令清单，与顶层 SUPPORTED_COMMANDS 100% 双向一致
    let domain_slices: &[&[&str]] = &[
        auth::COMMANDS,
        academic::COMMANDS,
        schedule::COMMANDS,
        electricity::COMMANDS,
        campus::COMMANDS,
        system::COMMANDS,
        teacher::COMMANDS,
        services::COMMANDS,
        chaoxing::COMMANDS,
    ];
    let mut from_domains = Vec::new();
    for slice in domain_slices {
        from_domains.extend_from_slice(slice);
    }
    assert_eq!(
        from_domains, SUPPORTED_COMMANDS,
        "顶层 SUPPORTED_COMMANDS 必须与各域模块 COMMANDS 完全一致"
    );

    // 2. 支持清单与不支持清单内部均无重复，且两集合严格零交集
    let supported_set: BTreeSet<&str> = SUPPORTED_COMMANDS.iter().copied().collect();
    assert_eq!(
        supported_set.len(),
        SUPPORTED_COMMANDS.len(),
        "SUPPORTED_COMMANDS 存在重复命令"
    );

    let unsupported_set: BTreeSet<&str> = UNSUPPORTED_ON_HARMONY_COMMANDS.iter().copied().collect();
    assert_eq!(
        unsupported_set.len(),
        UNSUPPORTED_ON_HARMONY_COMMANDS.len(),
        "UNSUPPORTED_ON_HARMONY_COMMANDS 存在重复命令"
    );

    let overlap: Vec<&str> = supported_set
        .intersection(&unsupported_set)
        .copied()
        .collect();
    assert!(
        overlap.is_empty(),
        "支持清单与不支持清单存在冲突命令: {overlap:?}"
    );

    // 3. 编译期源码级机械证明：114 条 SUPPORTED_COMMANDS 中每一条都在对应域的 dispatch() 中有显式 match 臂
    let domain_sources: &[(&str, &[&str], &str)] = &[
        ("auth", auth::COMMANDS, include_str!("auth.rs")),
        ("academic", academic::COMMANDS, include_str!("academic.rs")),
        ("schedule", schedule::COMMANDS, include_str!("schedule.rs")),
        (
            "electricity",
            electricity::COMMANDS,
            include_str!("electricity.rs"),
        ),
        ("campus", campus::COMMANDS, include_str!("campus.rs")),
        ("system", system::COMMANDS, include_str!("system.rs")),
        ("teacher", teacher::COMMANDS, include_str!("teacher.rs")),
        ("services", services::COMMANDS, include_str!("services.rs")),
        ("chaoxing", chaoxing::COMMANDS, include_str!("chaoxing.rs")),
    ];
    for (domain, commands, source) in domain_sources {
        let dispatch_section = source
            .split("pub(super) async fn dispatch(")
            .nth(1)
            .expect("每个域模块必须定义 pub(super) async fn dispatch");
        for cmd in *commands {
            let arm = format!("\"{cmd}\" =>");
            assert!(
                dispatch_section.contains(&arm),
                "域 {domain} 的 COMMANDS 包含 \"{cmd}\"，但 dispatch() 中缺少显式路由臂 `{arm}`"
            );
        }
    }
}

#[tokio::test]
async fn every_unsupported_command_returns_structured_unsupported_on_harmony_without_panic() {
    let (_temp, dispatcher, _host) = build_test_dispatcher();
    for cmd in UNSUPPORTED_ON_HARMONY_COMMANDS {
        let raw = dispatcher.invoke_json(cmd, "{}").await;
        let parsed: Value = serde_json::from_str(&raw).expect("信封必为合法 JSON");
        assert_eq!(
            parsed["ok"],
            Value::Bool(false),
            "不支持命令 {cmd} 必须返回 ok=false"
        );
        assert_eq!(
            parsed["code"], "UNSUPPORTED_ON_HARMONY",
            "不支持命令 {cmd} 必须返回 UNSUPPORTED_ON_HARMONY"
        );
    }
}

#[tokio::test]
async fn local_offline_and_param_validated_commands_are_all_routed_without_unknown_command() {
    let (_temp, dispatcher, _host) = build_test_dispatcher();
    // 选取无需访问公网的本地/参数校验命令逐一验证，确保路由表 100% 命中对应域处理分支
    let offline_or_validation_commands = [
        "core_health",
        "get_session_health",
        "get_semester_catalog",
        "get_local_cache",
        "set_local_cache",
        "recognize_captcha",
        "login",
        "logout",
        "restore_session",
        "restore_latest_session",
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
        "get_grades_local",
        "get_grade_teacher_cache",
        "sync_grade_teachers_current_semester",
        "fetch_ranking",
        "fetch_training_plan_jys",
        "fetch_qxzkb_jcinfo",
        "fetch_qxzkb_zyxx",
        "fetch_qxzkb_kkjys",
        "fetch_qxzkb_list",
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
        "electricity_query_account",
        "electricity_usage_stats",
        "fetch_transaction_history",
        "fetch_balance_trade_list",
        "school_inbox_detail_fetch",
        "school_inbox_mark_read",
        "campus_network_login",
        "campus_network_logout",
        "set_ocr_endpoint",
        "set_ocr_runtime_config",
        "set_ocr_telemetry_context",
        "get_ocr_runtime_status",
        "set_temp_upload_endpoint",
        "fetch_remote_config",
        "fetch_remote_json",
        "probe_remote_url",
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
        "library_reserve_list_apps",
        "teaching_eval_submit",
        "chaoxing_sso_get_diag",
        "clear_chaoxing_data",
        "ensure_http_bridge",
        "bridge_session_token",
        "identity_device_status",
        "identity_v2_service_base",
        "portal_qr_check_status",
        "chaoxing_password_login",
        "teacher_profile_fetch",
        "chaoxing_checkin_parse_qr_url",
        "exit_app",
    ];

    for cmd in offline_or_validation_commands {
        assert!(
            SUPPORTED_COMMANDS.contains(&cmd),
            "被测命令 {cmd} 未列入 SUPPORTED_COMMANDS"
        );
        let result = dispatcher.invoke(cmd, json!({})).await;
        if let Err(err) = result {
            assert_ne!(
                err.code(),
                "UNKNOWN_COMMAND",
                "命令 {cmd} 不应回落到 UNKNOWN_COMMAND"
            );
            assert_ne!(
                err.code(),
                "UNSUPPORTED_ON_HARMONY",
                "支持命令 {cmd} 不应返回 UNSUPPORTED_ON_HARMONY"
            );
        }
    }
}

#[tokio::test]
async fn core_dispatcher_handles_health_catalog_cache_and_credentials_without_tauri() {
    let (_temp, dispatcher, _host) = build_test_dispatcher();

    // 1. core_health 与 get_session_health
    let health = dispatcher
        .invoke("core_health", json!({}))
        .await
        .expect("core_health 应成功");
    assert_eq!(health["ready"], Value::Bool(true));
    assert_eq!(health["db_initialized"], Value::Bool(true));
    assert_eq!(health["secret_store_persistent"], Value::Bool(true));
    assert_eq!(
        health["supported_commands_count"],
        json!(SUPPORTED_COMMANDS.len())
    );

    let session_health = dispatcher
        .invoke("get_session_health", json!({}))
        .await
        .expect("get_session_health 应成功");
    assert_eq!(session_health["success"], Value::Bool(true));
    assert_eq!(session_health["logged_in"], Value::Bool(false));

    // 2. 只读学期目录
    let catalog = dispatcher
        .invoke("get_semester_catalog", json!({}))
        .await
        .expect("get_semester_catalog 应成功");
    assert!(catalog["current"].as_str().is_some_and(|s| !s.is_empty()));
    assert!(catalog["semesters"]
        .as_array()
        .is_some_and(|items| !items.is_empty()));

    // 3. 本地 SQLite 缓存读写与白名单防 SQL 注入
    dispatcher
        .invoke(
            "set_local_cache",
            json!({
                "table": "grades_cache",
                "key": "2024001484",
                "data": { "data": [{ "course_name": "数据结构", "final_score": "95", "kcbh": "CS201", "term": "2025-2026-1" }] }
            }),
        )
        .await
        .expect("写入缓存应成功");

    let read_res = dispatcher
        .invoke(
            "get_local_cache",
            json!({ "table": "grades_cache", "key": "2024001484" }),
        )
        .await
        .expect("读取缓存应成功");
    assert_eq!(read_res["found"], Value::Bool(true));

    let bad_table = dispatcher
        .invoke(
            "get_local_cache",
            json!({ "table": "sqlite_master; DROP TABLE grades_cache", "key": "x" }),
        )
        .await
        .expect_err("非法缓存表必须被拒绝");
    assert_eq!(bad_table.code(), "INVALID_PARAMS");

    // 4. get_grades_local 兼容 camelCase studentId 并自动合并本地任课教师缓存
    db::merge_grade_teacher_cache(
        dispatcher.context().db_path(),
        "2024001484",
        "2025-2026-1",
        &[("CS201".to_string(), "王教授".to_string())],
    )
    .expect("写入教师缓存应成功");
    let local_grades = dispatcher
        .invoke("get_grades_local", json!({ "studentId": "2024001484" }))
        .await
        .expect("get_grades_local 应成功");
    assert_eq!(local_grades["success"], Value::Bool(true));
    assert_eq!(
        local_grades["data"]["data"][0]["course_teacher"],
        json!("王教授")
    );
    let teacher_cache = dispatcher
        .invoke(
            "get_grade_teacher_cache",
            json!({ "studentId": "2024001484" }),
        )
        .await
        .expect("get_grade_teacher_cache 应成功");
    assert_eq!(teacher_cache["by_kcbh"]["CS201"], json!("王教授"));

    // 5. 安全凭据新旧命令往返（camelCase + snake_case 双向兼容）
    dispatcher
        .invoke(
            "save_remembered_credential",
            json!({ "accountKey": "hbut:2024001484", "password": "smoke-secret-value" }),
        )
        .await
        .expect("save_remembered_credential 应成功");
    let loaded = dispatcher
        .invoke(
            "load_remembered_credential",
            json!({ "accountKey": "hbut:2024001484" }),
        )
        .await
        .expect("load_remembered_credential 应成功");
    assert_eq!(loaded, json!("smoke-secret-value"));

    let restorable = dispatcher
        .invoke(
            "has_restorable_credentials",
            json!({ "studentId": "2024001484" }),
        )
        .await
        .expect("has_restorable_credentials 应成功");
    assert_eq!(restorable, Value::Bool(true));

    // Phase 1 兼容凭据契约
    let legacy_loaded = dispatcher
        .invoke(
            "load_saved_credential",
            json!({ "account_key": "hbut:2024001484" }),
        )
        .await
        .expect("load_saved_credential 应成功");
    assert_eq!(legacy_loaded["found"], Value::Bool(true));
    assert_eq!(legacy_loaded["password"], json!("smoke-secret-value"));

    dispatcher
        .invoke(
            "delete_remembered_credential",
            json!({ "accountKey": "hbut:2024001484" }),
        )
        .await
        .expect("delete_remembered_credential 应成功");
    let after_delete = dispatcher
        .invoke(
            "load_remembered_credential",
            json!({ "account_key": "hbut:2024001484" }),
        )
        .await
        .expect("删除后读取应返回 null");
    assert_eq!(after_delete, Value::Null);
}

#[tokio::test]
async fn schedule_custom_courses_events_and_local_calendar_export_work_end_to_end() {
    let (_temp, dispatcher, _host) = build_test_dispatcher();
    let sid = "2024001497";
    let sem = "2025-2026-2";

    // 1. 自定义课程 CRUD（验证 { req: {...} } 包装与 camelCase/snake_case 兼容）
    let added = dispatcher
        .invoke(
            "add_custom_schedule_course",
            json!({
                "req": {
                    "student_id": sid,
                    "semester": sem,
                    "name": "鸿蒙系统架构实践",
                    "teacher": "林老师",
                    "room": "教1-305",
                    "weekday": 3,
                    "period": 3,
                    "djs": 2,
                    "weeks": [1, 2, 3, 5],
                    "color": "#3B82F6"
                }
            }),
        )
        .await
        .expect("add_custom_schedule_course 应成功");
    assert_eq!(added["success"], Value::Bool(true));
    let course_id = added["data"]["id"]
        .as_str()
        .expect("应返回 custom:<id>")
        .to_string();
    assert!(course_id.starts_with("custom:"));
    assert_eq!(added["data"]["weeks_text"], json!("1-3,5"));

    let listed = dispatcher
        .invoke(
            "list_custom_schedule_courses",
            json!({ "studentId": sid, "semester": sem }),
        )
        .await
        .expect("list_custom_schedule_courses 应成功");
    assert_eq!(listed["data"].as_array().map(Vec::len), Some(1));

    let updated = dispatcher
        .invoke(
            "update_custom_schedule_course",
            json!({
                "studentId": sid,
                "semester": sem,
                "courseId": course_id,
                "name": "鸿蒙原生开发",
                "weekday": 4,
                "period": 5,
                "djs": 2,
                "weeks": [2, 3, 4],
                "color": "#10B981"
            }),
        )
        .await
        .expect("平铺参数 update_custom_schedule_course 应成功");
    assert_eq!(updated["data"]["name"], json!("鸿蒙原生开发"));
    assert_eq!(updated["data"]["weeks_text"], json!("2-4"));

    // current_week 仅移除单周
    let partial_del = dispatcher
        .invoke(
            "delete_custom_schedule_course",
            json!({
                "req": {
                    "student_id": sid,
                    "semester": sem,
                    "course_id": course_id,
                    "mode": "current_week",
                    "current_week": 3
                }
            }),
        )
        .await
        .expect("移除单周应成功");
    assert_eq!(partial_del["deleted"], Value::Bool(false));
    assert_eq!(partial_del["data"]["weeks"], json!([2, 4]));

    // all 模式彻底删除
    let full_del = dispatcher
        .invoke(
            "delete_custom_schedule_course",
            json!({
                "req": {
                    "student_id": sid,
                    "semester": sem,
                    "course_id": course_id,
                    "mode": "all"
                }
            }),
        )
        .await
        .expect("整课删除应成功");
    assert_eq!(full_del["deleted"], Value::Bool(true));

    // 2. 个人日程 CRUD + 乐观锁批量替换
    let added_event = dispatcher
        .invoke(
            "add_schedule_event",
            json!({
                "req": {
                    "student_id": sid,
                    "title": "数据结构实验答辩",
                    "date": "2026-05-12",
                    "start_time": "14:00",
                    "end_time": "15:30",
                    "location": "计科楼 402",
                    "reminder_minutes": 15
                }
            }),
        )
        .await
        .expect("add_schedule_event 应成功");
    let event_id = added_event["data"]["id"]
        .as_str()
        .expect("应返回 event id")
        .to_string();

    let ranged = dispatcher
        .invoke(
            "list_schedule_events_range",
            json!({
                "studentId": sid,
                "startDate": "2026-05-01",
                "endDate": "2026-05-31"
            }),
        )
        .await
        .expect("list_schedule_events_range 应成功");
    assert_eq!(ranged["data"].as_array().map(Vec::len), Some(1));

    let all_events = dispatcher
        .invoke("list_schedule_events_all", json!({ "studentId": sid }))
        .await
        .expect("list_schedule_events_all 应成功");
    let revision = all_events["revision"]
        .as_str()
        .expect("应返回 revision")
        .to_string();

    dispatcher
        .invoke(
            "update_schedule_event",
            json!({
                "req": {
                    "student_id": sid,
                    "event_id": event_id,
                    "title": "数据结构终期答辩",
                    "date": "2026-05-12",
                    "start_time": "14:30",
                    "end_time": "16:00",
                    "reminder_minutes": 30
                }
            }),
        )
        .await
        .expect("update_schedule_event 应成功");

    // 传入陈旧 revision 必须触发冲突保护
    let conflict = dispatcher
        .invoke(
            "replace_schedule_events",
            json!({
                "req": {
                    "student_id": sid,
                    "events": [],
                    "expected_revision": revision
                }
            }),
        )
        .await
        .expect("冲突检查应返回结构化响应");
    assert_eq!(conflict["success"], Value::Bool(false));
    assert_eq!(conflict["conflict"], Value::Bool(true));

    dispatcher
        .invoke(
            "delete_schedule_event",
            json!({ "studentId": sid, "eventId": event_id }),
        )
        .await
        .expect("delete_schedule_event 应成功");

    // 3. 课表本地 ICS 与 JSON 导出
    let ics_res = dispatcher
        .invoke(
            "export_schedule_calendar",
            json!({
                "req": {
                    "student_id": sid,
                    "semester": sem,
                    "week": 1,
                    "local_only": true,
                    "events": [{
                        "summary": "计算机网络",
                        "start": "2026-05-12T08:20:00",
                        "end": "2026-05-12T10:00:00",
                        "location": "教2-201"
                    }]
                }
            }),
        )
        .await
        .expect("本地 ICS 导出应成功");
    assert_eq!(ics_res["success"], Value::Bool(true));
    assert_eq!(ics_res["format"], json!("ics"));
    let ics_text = ics_res["content"].as_str().expect("ICS 字符串");
    assert!(ics_text.contains("BEGIN:VCALENDAR"));
    assert!(ics_text.contains("SUMMARY:计算机网络"));

    let json_res = dispatcher
        .invoke(
            "export_schedule_calendar",
            json!({
                "req": {
                    "student_id": sid,
                    "semester": sem,
                    "format": "json",
                    "events": [{
                        "summary": "计算机网络",
                        "start": "2026-05-12T08:20:00",
                        "end": "2026-05-12T10:00:00"
                    }]
                }
            }),
        )
        .await
        .expect("本地 JSON 导出应成功");
    assert_eq!(json_res["format"], json!("json"));
    assert_eq!(json_res["count"], json!(1));
}

#[tokio::test]
async fn system_backup_export_ocr_logs_and_host_bridge_commands_work_end_to_end() {
    let (_temp, dispatcher, host) = build_test_dispatcher();

    // 1. OCR 与临时上传端点配置
    dispatcher
        .invoke(
            "set_ocr_endpoint",
            json!({ "endpoint": "https://ocr.example.invalid/predict" }),
        )
        .await
        .expect("set_ocr_endpoint 应成功");
    dispatcher
        .invoke(
            "set_ocr_telemetry_context",
            json!({ "deviceId": "ohos-dev-01", "studentId": "2024001497" }),
        )
        .await
        .expect("set_ocr_telemetry_context 应成功");
    let ocr_status = dispatcher
        .invoke("get_ocr_runtime_status", json!({}))
        .await
        .expect("get_ocr_runtime_status 应成功");
    assert!(ocr_status.is_object());

    // 2. 数据库备份与导出文件落盘
    let backup = dispatcher
        .invoke("backup_database_now", json!({ "keep": 2 }))
        .await
        .expect("backup_database_now 应成功");
    let backup_path = backup["backup_path"].as_str().expect("backup_path");
    assert!(std::path::Path::new(backup_path).is_file());

    let export = dispatcher
        .invoke(
            "save_export_file",
            json!({
                "req": {
                    "fileName": "my-schedule",
                    "mimeType": "text/calendar",
                    "contentBase64": general_purpose::STANDARD.encode("BEGIN:VCALENDAR\r\nEND:VCALENDAR")
                }
            }),
        )
        .await
        .expect("save_export_file 应成功");
    let export_path = export["path"].as_str().expect("export path");
    assert!(export_path.ends_with(".ics"));
    assert!(std::path::Path::new(export_path).is_file());

    // 3. 外链白名单校验 + 宿主桥接转发
    let bad_url = dispatcher
        .invoke("open_external_url", json!({ "url": "javascript:alert(1)" }))
        .await
        .expect_err("非法 scheme 必须拦截");
    assert_eq!(bad_url.code(), "INVALID_PARAMS");

    dispatcher
        .invoke(
            "open_external_url",
            json!({ "url": "https://hbut.6661111.xyz/privacy" }),
        )
        .await
        .expect("合法 https 外链应透传");
    assert_eq!(
        host.urls.lock().expect("urls lock").as_slice(),
        &["https://hbut.6661111.xyz/privacy".to_string()]
    );

    // 4. 通知与桌面小组件宿主转发 + 合法性校验
    dispatcher
        .invoke(
            "send_local_notification_native",
            json!({
                "id": 1001,
                "title": "上课提醒",
                "body": "10 分钟后教1-305",
                "targetView": "schedule"
            }),
        )
        .await
        .expect("send_local_notification_native 应成功");
    assert_eq!(host.notifications.lock().expect("notify lock").len(), 1);

    dispatcher
        .invoke(
            "schedule_local_notification_native",
            json!({
                "id": 2001,
                "title": "考试提醒",
                "body": "明天上午 9:00",
                "targetView": "exams",
                "atEpochSecs": 1_800_000_000
            }),
        )
        .await
        .expect("schedule_local_notification_native 应成功");
    assert_eq!(host.scheduled.lock().expect("scheduled lock").len(), 1);

    dispatcher
        .invoke(
            "write_widget_snapshot",
            json!({ "snapshotJson": r#"{"courses":[]}"# }),
        )
        .await
        .expect("write_widget_snapshot 应成功");
    dispatcher
        .invoke("write_widget_theme_color", json!({ "color": "#2563EB" }))
        .await
        .expect("write_widget_theme_color 应成功");
    let bad_color = dispatcher
        .invoke("write_widget_theme_color", json!({ "color": "blue" }))
        .await
        .expect_err("非法颜色值应拒绝");
    assert_eq!(bad_color.code(), "INVALID_PARAMS");
    dispatcher
        .invoke("write_widget_theme_mode", json!({ "mode": "dark" }))
        .await
        .expect("write_widget_theme_mode 应成功");
    dispatcher
        .invoke("clear_widget_snapshot", json!({}))
        .await
        .expect("clear_widget_snapshot 应成功");
    dispatcher
        .invoke("request_widget_refresh", json!({}))
        .await
        .expect("request_widget_refresh 应成功");
    assert_eq!(host.widgets.lock().expect("widgets lock").len(), 8);

    // 5. 运行时日志与诊断
    dispatcher
        .invoke(
            "push_runtime_log",
            json!({ "scope": "DispatchTest", "level": "info", "message": "ohos-smoke-log" }),
        )
        .await
        .expect("push_runtime_log 应成功");
    let logs = dispatcher
        .invoke(
            "get_runtime_logs",
            json!({ "scope": "DispatchTest", "limit": 10 }),
        )
        .await
        .expect("get_runtime_logs 应成功");
    assert_eq!(logs["success"], Value::Bool(true));

    let diag = dispatcher
        .invoke("get_runtime_diag", json!({}))
        .await
        .expect("get_runtime_diag 应成功");
    assert_eq!(diag["success"], Value::Bool(true));
}

#[tokio::test]
async fn invoke_json_returns_structured_envelopes_for_errors_and_fail_closed_secrets() {
    let temp = tempfile::tempdir().expect("创建临时目录失败");
    let ports = Arc::new(CorePorts::new(
        Arc::new(TempDirRuntimePaths::new(temp.path())),
        Arc::new(FailingSecretStore::new("模拟 HUKS 未就绪")),
        Arc::new(NoopHostBridge::new()),
        Arc::new(StaticModuleHost::new(temp.path().join("modules"))),
    ));
    let dispatcher = CoreDispatcher::new(ports).expect("初始化分发器失败");

    // 非法 JSON 参数
    let bad_json: Value =
        serde_json::from_str(&dispatcher.invoke_json("core_health", "{not-json").await)
            .expect("信封必为合法 JSON");
    assert_eq!(bad_json["ok"], Value::Bool(false));
    assert_eq!(bad_json["code"], "INVALID_JSON_ARGS");

    // 未知命令
    let unknown: Value =
        serde_json::from_str(&dispatcher.invoke_json("no_such_command", "{}").await)
            .expect("信封必为合法 JSON");
    assert_eq!(unknown["ok"], Value::Bool(false));
    assert_eq!(unknown["code"], "UNKNOWN_COMMAND");

    // 不支持的桌面专属命令
    let unsupported: Value = serde_json::from_str(
        &dispatcher
            .invoke_json("chaoxing_checkin_capture_screen_qr", "{}")
            .await,
    )
    .expect("信封必为合法 JSON");
    assert_eq!(unsupported["ok"], Value::Bool(false));
    assert_eq!(unsupported["code"], "UNSUPPORTED_ON_HARMONY");

    // fail-closed SecretStore
    let failed_save: Value = serde_json::from_str(
        &dispatcher
            .invoke_json(
                "save_saved_credential",
                r#"{"account_key":"hbut:2024001484","password":"pw"}"#,
            )
            .await,
    )
    .expect("信封必为合法 JSON");
    assert_eq!(failed_save["ok"], Value::Bool(false));
    assert_eq!(failed_save["code"], "RUNTIME_ERROR");
}

#[tokio::test]
async fn validation_boundaries_and_offline_isolation_hold_across_domains() {
    let (_temp, dispatcher, _host) = build_test_dispatcher();

    // 1. 认证与多账号隔离边界：空库 list_saved_accounts、set_offline_user_context、get_schedule_local
    let accounts = dispatcher
        .invoke("list_saved_accounts", json!({}))
        .await
        .expect("空库 list_saved_accounts 应返回空数组");
    assert_eq!(accounts, json!([]));

    dispatcher
        .invoke(
            "set_offline_user_context",
            json!({ "studentId": "2024009999" }),
        )
        .await
        .expect("set_offline_user_context 应成功");
    let diag = dispatcher
        .invoke("get_runtime_diag", json!({}))
        .await
        .expect("get_runtime_diag 应成功");
    assert_eq!(diag["student_id"], json!("2024009999"));

    // 写入本地 schedule_cache 后经 get_schedule_local 读取（显式隔离 DB，绝不触碰宿主机文件）
    dispatcher
        .invoke(
            "set_local_cache",
            json!({
                "table": "schedule_cache",
                "key": "2024009999",
                "data": { "data": [{ "name": "操作系统" }], "meta": { "semester": "2025-2026-2" } }
            }),
        )
        .await
        .expect("写课表缓存应成功");
    let local_sched = dispatcher
        .invoke("get_schedule_local", json!({ "studentId": "2024009999" }))
        .await
        .expect("读取本地课表应成功");
    assert_eq!(local_sched["success"], Value::Bool(true));
    assert_eq!(local_sched["data"]["data"][0]["name"], json!("操作系统"));

    // 2. 教务 / 电费 / 校园网 / 导出 / 远程 URL / Widget 大小边界校验
    let qxzkb_empty = dispatcher
        .invoke("fetch_qxzkb_list", json!({ "query": { "xnxq": "   " } }))
        .await
        .expect_err("空学年学期必须拒绝");
    assert_eq!(qxzkb_empty.code(), "INVALID_PARAMS");

    let elec_unauth = dispatcher
        .invoke(
            "electricity_query_account",
            json!({ "payload": { "area": "1" }, "studentId": "2024000001" }),
        )
        .await
        .expect_err("未登录电费查询应返回错误而非 panic");
    assert_ne!(elec_unauth.code(), "UNKNOWN_COMMAND");

    let elec_bad_path = dispatcher
        .invoke(
            "electricity_usage_stats",
            json!({ "roomPath": ["only-one-level"], "roomVerify": "r1" }),
        )
        .await
        .expect_err("不完整宿舍路径应被拒绝");
    assert_eq!(elec_bad_path.code(), "RUNTIME_ERROR");

    let bad_scheme_json = dispatcher
        .invoke("fetch_remote_json", json!({ "url": "file:///etc/passwd" }))
        .await
        .expect_err("非 http(s) URL 必须拒绝");
    assert_eq!(bad_scheme_json.code(), "INVALID_PARAMS");

    let bad_probe = dispatcher
        .invoke("probe_remote_url", json!({ "url": "ftp://example.com" }))
        .await
        .expect_err("非 http(s) 探测必须拒绝");
    assert_eq!(bad_probe.code(), "INVALID_PARAMS");

    let bad_export = dispatcher
        .invoke(
            "export_schedule_calendar",
            json!({ "req": { "events": [] } }),
        )
        .await
        .expect_err("空事件列表导出必须拒绝");
    assert_eq!(bad_export.code(), "INVALID_PARAMS");

    let bad_ts = dispatcher
        .invoke(
            "schedule_local_notification_native",
            json!({ "id": 1, "atEpochSecs": 0 }),
        )
        .await
        .expect_err("非法时间戳必须拒绝");
    assert_eq!(bad_ts.code(), "INVALID_PARAMS");

    let oversized = "x".repeat(512 * 1024 + 1);
    let too_big = dispatcher
        .invoke(
            "write_widget_snapshot",
            json!({ "snapshotJson": oversized }),
        )
        .await
        .expect_err("超过 512KB 快照必须拒绝");
    assert_eq!(too_big.code(), "INVALID_PARAMS");

    let bad_campus_pw = dispatcher
        .invoke(
            "campus_network_login",
            json!({ "studentId": "2024009999", "password": "", "carrier": "cmcc" }),
        )
        .await
        .expect_err("空密码校园网登录必须拒绝");
    assert_eq!(bad_campus_pw.code(), "INVALID_PARAMS");

    // 3. 微信小程序口令自动转换外链
    dispatcher
        .invoke(
            "open_external_url",
            json!({ "url": "#小程序://校园导览/AWm9BvLlALOD9xG" }),
        )
        .await
        .expect("小程序口令应自动规范化为 weixin:// 深链");
}
