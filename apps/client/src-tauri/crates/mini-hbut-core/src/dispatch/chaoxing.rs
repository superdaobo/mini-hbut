//! 学习通课程中心、班级资料、作业/考试待办、学情统计与课堂签到域非 Tauri 分发处理。
//!
//! 100% 复用 `application::chaoxing::ChaoxingReadService`、`modules::chaoxing_class`、
//! `modules::online_learning` 与 `modules::chaoxing_checkin`，显式绑定 `CoreContext::db_path()`。

use std::future::Future;

use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::Mutex;

use super::params::{map_app_error, parse_args, parse_wrapped_args, to_json_value};
use super::{CoreDispatcher, DispatchError};
use crate::application::chaoxing::{
    validate_chaoxing_account, verify_session, ChaoxingReadService,
};
use crate::db;
use crate::http_client::HbutClient;
use crate::modules::chaoxing_checkin::errors::CheckinErrorCode;
use crate::modules::chaoxing_checkin::inflight::{
    CheckinSubmitResult, InflightRegistry, SubmitResultKind,
};
use crate::modules::chaoxing_checkin::protocol::{self, CheckinActivity};
use crate::modules::chaoxing_checkin::{log_repo, qr_decode, qr_url, types};
use crate::modules::chaoxing_class;
use crate::modules::chaoxing_sso;
use crate::modules::online_learning::{
    self, chaoxing_courses::ChaoxingCoursesRequest, chaoxing_outline::OutlineQuery, chaoxing_study,
    chaoxing_tasks::TaskView, chaoxing_work,
};

const ACTIVITY_CACHE_TTL_MS: i64 = 60_000;

/// 签到运行时状态（进程内幂等去重 + 60s 活动缓存，挂在 `CoreDispatcher` 实例上避免全局串扰）。
pub(super) struct CheckinRuntimeState {
    inflight: InflightRegistry,
    cached_activities: Mutex<Option<CachedActivities>>,
}

struct CachedActivities {
    student_id: String,
    timestamp_ms: i64,
    activities: Vec<CheckinActivity>,
}

impl CheckinRuntimeState {
    pub(super) fn new() -> Self {
        Self {
            inflight: InflightRegistry::new(),
            cached_activities: Mutex::new(None),
        }
    }
}

/// 学习通与签到域命令清单（30 条，与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    // 会话与诊断
    "chaoxing_get_session_status",
    "chaoxing_sso_get_diag",
    // 课程与学情/待办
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
    // 班级资料
    "chaoxing_class_ensure_sso",
    "chaoxing_class_preview_invite",
    "chaoxing_class_accept_invite",
    "chaoxing_class_list_resources",
    "chaoxing_class_resolve_resource",
    "chaoxing_class_download_resource",
    // 课堂签到（不含桌面截屏 capture_screen_qr）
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

#[derive(Debug, Deserialize, Default)]
struct ChaoxingSessionStatusArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingKnowledgeCardsArgs {
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "knowledgeId")]
    knowledge_id: String,
    #[serde(default)]
    cpi: String,
}

#[derive(Debug, Deserialize)]
struct ChaoxingVideoStatusArgs {
    #[serde(alias = "objectId")]
    object_id: String,
    #[serde(default)]
    fid: String,
}

#[derive(Debug, Deserialize)]
struct ChaoxingCourseScoreArgs {
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(default)]
    cpi: String,
}

#[derive(Debug, Deserialize, Default)]
struct ChaoxingTasksArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default)]
    semester: Option<String>,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingResolveTaskArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(default)]
    cpi: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    semester: String,
    #[serde(alias = "taskId")]
    task_id: String,
    #[serde(alias = "eventType")]
    event_type: String,
}

#[derive(Debug, Deserialize)]
struct ChaoxingStudyRecordArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(default)]
    cpi: String,
    #[serde(default)]
    dimensions: Vec<String>,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct ChaoxingClassSsoArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default, alias = "portalPassword")]
    portal_password: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingClassInviteArgs {
    #[serde(alias = "inviteCode")]
    invite_code: String,
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default, alias = "portalPassword")]
    portal_password: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingClassResourcesArgs {
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(default)]
    cpi: Option<String>,
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default, alias = "parentDataId")]
    parent_data_id: Option<String>,
    #[serde(default, alias = "dataName")]
    data_name: Option<String>,
    #[serde(default, alias = "parentChain")]
    parent_chain: Option<String>,
    #[serde(default, alias = "folderKind")]
    folder_kind: Option<String>,
    #[serde(default, alias = "portalPassword")]
    portal_password: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingClassResourceAccessArgs {
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(alias = "dataId")]
    data_id: String,
    #[serde(default, alias = "objectId")]
    object_id: Option<String>,
    #[serde(default)]
    cpi: Option<String>,
    #[serde(default, alias = "fileName")]
    file_name: Option<String>,
    #[serde(default, alias = "fileType")]
    file_type: Option<String>,
    #[serde(default, alias = "portalPassword")]
    portal_password: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChaoxingClassDownloadArgs {
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    clazz_id: String,
    #[serde(alias = "dataId")]
    data_id: String,
    #[serde(default, alias = "objectId")]
    object_id: Option<String>,
    #[serde(default)]
    cpi: Option<String>,
    #[serde(default, alias = "fileName")]
    file_name: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct CheckinListArgs {
    #[serde(default, alias = "forceRefresh")]
    force_refresh: bool,
}

#[derive(Debug, Deserialize)]
struct CheckinCommonArgs {
    #[serde(alias = "activeId")]
    active_id: String,
}

#[derive(Debug, Deserialize)]
struct CheckinLocationArgs {
    #[serde(alias = "activeId")]
    active_id: String,
    latitude: f64,
    longitude: f64,
    address: String,
}

#[derive(Debug, Deserialize)]
struct CheckinUploadPhotoArgs {
    #[serde(alias = "imageBytes")]
    image_bytes: Vec<u8>,
    #[serde(alias = "mimeType")]
    mime_type: String,
    #[serde(alias = "fileName")]
    file_name: String,
}

#[derive(Debug, Deserialize)]
struct CheckinPhotoArgs {
    #[serde(alias = "activeId")]
    active_id: String,
    #[serde(alias = "objectId")]
    object_id: String,
}

#[derive(Debug, Deserialize)]
struct CheckinQrcodeArgs {
    #[serde(alias = "activeId")]
    active_id: String,
    enc: String,
}

#[derive(Debug, Deserialize)]
struct CheckinGestureArgs {
    #[serde(alias = "activeId")]
    active_id: String,
    pattern: String,
}

#[derive(Debug, Deserialize, Default)]
struct CheckinHistoryArgs {
    #[serde(default)]
    limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct CheckinParseQrUrlArgs {
    url: String,
}

#[derive(Debug, Deserialize)]
struct CheckinDecodeQrImageArgs {
    #[serde(alias = "imageBytes")]
    image_bytes: Vec<u8>,
    #[serde(alias = "mimeType")]
    mime_type: String,
}

fn checkin_err(code: CheckinErrorCode) -> DispatchError {
    DispatchError::RuntimeError(crate::modules::chaoxing_checkin::errors::human_message(
        code, None,
    ))
}

fn active_student_id(client: &HbutClient) -> Option<&str> {
    client
        .user_info
        .as_ref()
        .map(|info| info.student_id.trim())
        .filter(|id| !id.is_empty())
}

fn resolve_cache_student_id(client: &HbutClient, requested: Option<&str>) -> Option<String> {
    if let Some(raw) = requested {
        let sid = raw.trim();
        if !sid.is_empty() {
            return Some(sid.to_string());
        }
    }
    client
        .user_info
        .as_ref()
        .map(|info| info.student_id.clone())
        .filter(|sid| !sid.trim().is_empty())
        .or_else(|| {
            client
                .last_username
                .as_ref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
}

async fn read_validated_snapshot(
    dispatcher: &CoreDispatcher,
    requested: Option<&str>,
) -> Result<HbutClient, DispatchError> {
    let client = dispatcher.client().read().await;
    validate_chaoxing_account(&client, requested).map_err(map_app_error)?;
    Ok(client.clone())
}

async fn submit_checkin_with_history<F, Fut>(
    dispatcher: &CoreDispatcher,
    active_id: &str,
    activity_type: &str,
    submit: F,
) -> Result<Value, DispatchError>
where
    F: FnOnce(reqwest::Client) -> Fut,
    Fut: Future<Output = CheckinSubmitResult>,
{
    let checkin_state = dispatcher.checkin_state();
    let (sid, client_ref) = {
        let client = dispatcher.client().read().await;
        let sid = active_student_id(&client)
            .ok_or_else(|| checkin_err(CheckinErrorCode::SessionExpired))?;
        (sid.to_owned(), client.client.clone())
    };
    let course_name = {
        let cache = checkin_state.cached_activities.lock().await;
        cache
            .as_ref()
            .filter(|snapshot| snapshot.student_id == sid)
            .and_then(|snapshot| {
                snapshot
                    .activities
                    .iter()
                    .find(|item| item.active_id == active_id)
            })
            .map(|item| item.course_name.clone())
            .unwrap_or_default()
    };
    let key = format!("{sid}\0{active_id}");
    let db_path = dispatcher.context().db_path().to_path_buf();
    let result = checkin_state
        .inflight
        .run(&key, || async move {
            let result = submit(client_ref).await;
            let logged_result = match result.result {
                SubmitResultKind::Success => "success",
                SubmitResultKind::AlreadySigned => "already_signed",
                SubmitResultKind::Failure => return result,
            };
            if active_student_id(&*dispatcher.client().read().await) != Some(sid.as_str()) {
                return result;
            }
            let entry = types::CheckinLogEntry {
                student_id: sid,
                active_id: active_id.to_owned(),
                activity_type: activity_type.to_owned(),
                course_name,
                result: logged_result.to_owned(),
                error_code: None,
                error_message: None,
                submitted_at: chrono::Utc::now().timestamp_millis(),
                payload_hash: String::new(),
            };
            let _ = tokio::task::spawn_blocking(move || {
                let conn = db::open_db_connection(&db_path)?;
                log_repo::append(&conn, &entry)
            })
            .await;
            result
        })
        .await;
    to_json_value(result)
}

fn map_ppt_sign_response(body: &str, ok_message: &str) -> CheckinSubmitResult {
    if body.contains("success") || body.contains("签到成功") {
        CheckinSubmitResult {
            result: SubmitResultKind::Success,
            message: ok_message.to_string(),
            error_code: None,
        }
    } else if body.contains("已签到") || body.contains("您已签到") {
        CheckinSubmitResult {
            result: SubmitResultKind::AlreadySigned,
            message: "该活动已完成签到".to_string(),
            error_code: Some(CheckinErrorCode::AlreadySigned),
        }
    } else {
        CheckinSubmitResult {
            result: SubmitResultKind::Failure,
            message: "签到失败，请稍后再试".to_string(),
            error_code: Some(CheckinErrorCode::Unknown),
        }
    }
}

/// 分发学习通与课堂签到域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "chaoxing_get_session_status" => Some(
            async {
                let req: ChaoxingSessionStatusArgs =
                    parse_wrapped_args(args, &["req"], "学习通会话状态")?;
                let mut client = dispatcher.client().write().await;
                validate_chaoxing_account(&client, req.student_id.as_deref())
                    .map_err(map_app_error)?;
                online_learning::chaoxing_get_session_status(&mut client, req.student_id.as_deref())
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_sso_get_diag" => Some(Ok(chaoxing_sso::get_sso_diag())),

        "chaoxing_fetch_courses" => Some(
            async {
                let req: ChaoxingCoursesRequest = parse_wrapped_args(args, &["req"], "学习通课程")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .courses(&req)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_fetch_course_outline" => Some(
            async {
                let req: OutlineQuery = parse_wrapped_args(args, &["req"], "学习通课程章节")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .outline(&req)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_fetch_course_progress" => Some(
            async {
                let req: OutlineQuery = parse_wrapped_args(args, &["req"], "学习通课程进度")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .progress(&req)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_get_knowledge_cards" => Some(
            async {
                let req: ChaoxingKnowledgeCardsArgs =
                    parse_wrapped_args(args, &["req"], "学习通知识卡片")?;
                let client = dispatcher.client().write().await;
                online_learning::chaoxing_get_knowledge_cards(
                    &client,
                    &req.clazz_id,
                    &req.course_id,
                    &req.knowledge_id,
                    &req.cpi,
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_get_video_status" => Some(
            async {
                let req: ChaoxingVideoStatusArgs =
                    parse_wrapped_args(args, &["req"], "学习通视频状态")?;
                let client = dispatcher.client().write().await;
                online_learning::chaoxing_get_video_status(&client, &req.object_id, &req.fid)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_fetch_course_score" => Some(
            async {
                let req: ChaoxingCourseScoreArgs =
                    parse_wrapped_args(args, &["req"], "学习通课程成绩")?;
                let client = dispatcher.client().write().await;
                online_learning::chaoxing_fetch_course_score(
                    &client,
                    &req.course_id,
                    &req.clazz_id,
                    &req.cpi,
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_fetch_tasks_all_courses" => Some(
            async {
                let req: ChaoxingTasksArgs = parse_wrapped_args(args, &["req"], "学习通全部待办")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .tasks(
                        req.student_id,
                        req.semester.as_deref(),
                        req.force.unwrap_or(false),
                        TaskView::Both,
                    )
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_fetch_works_all_courses" => Some(
            async {
                let req: ChaoxingTasksArgs = parse_wrapped_args(args, &["req"], "学习通全部作业")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .tasks(
                        req.student_id,
                        req.semester.as_deref(),
                        req.force.unwrap_or(false),
                        TaskView::Works,
                    )
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_fetch_exams_all_courses" => Some(
            async {
                let req: ChaoxingTasksArgs = parse_wrapped_args(args, &["req"], "学习通全部考试")?;
                ChaoxingReadService::new(dispatcher.app_context())
                    .tasks(
                        req.student_id,
                        req.semester.as_deref(),
                        req.force.unwrap_or(false),
                        TaskView::Exams,
                    )
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "chaoxing_resolve_task_url" => Some(
            async {
                let req: ChaoxingResolveTaskArgs =
                    parse_wrapped_args(args, &["req"], "解析学习通任务链接")?;
                let client = read_validated_snapshot(dispatcher, req.student_id.as_deref()).await?;
                let course = chaoxing_work::CourseRef {
                    course_id: req.course_id,
                    clazz_id: req.clazz_id,
                    cpi: req.cpi,
                    name: req.name,
                    semester: req.semester,
                };
                let result = chaoxing_work::resolve_course_task(
                    &client,
                    &course,
                    &req.task_id,
                    &req.event_type,
                )
                .await;
                verify_session(&client, &*dispatcher.client().read().await)
                    .map_err(map_app_error)?;
                match result {
                    Ok(Some(item)) => Ok(json!({
                        "success": true,
                        "url": item.url,
                        "name": item.name,
                        "deadline_text": item.deadline_text,
                    })),
                    Ok(None) => Ok(json!({
                        "success": false,
                        "url": "",
                        "message": "任务已不在待办列表中（可能已完成或已过期）",
                    })),
                    Err(e) => Err(DispatchError::RuntimeError(e.to_string())),
                }
            }
            .await,
        ),
        "chaoxing_fetch_study_record" => Some(
            async {
                let req: ChaoxingStudyRecordArgs =
                    parse_wrapped_args(args, &["req"], "学习通学情统计")?;
                let client = read_validated_snapshot(dispatcher, req.student_id.as_deref()).await?;
                let result = chaoxing_study::chaoxing_fetch_study_record(
                    &client,
                    &req.course_id,
                    &req.clazz_id,
                    &req.cpi,
                    &req.dimensions,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()));
                verify_session(&client, &*dispatcher.client().read().await)
                    .map_err(map_app_error)?;
                result
            }
            .await,
        ),

        // ── 班级资料 ──
        "chaoxing_class_ensure_sso" => Some(
            async {
                let req: ChaoxingClassSsoArgs =
                    parse_wrapped_args(args, &["req"], "学习通班级 SSO")?;
                let mut client = dispatcher.client().write().await;
                chaoxing_class::ensure_sso_session(
                    &mut client,
                    req.student_id.as_deref(),
                    req.portal_password.as_deref(),
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_class_preview_invite" => Some(
            async {
                let req: ChaoxingClassInviteArgs =
                    parse_wrapped_args(args, &["req"], "预览学习通邀请码")?;
                let mut client = dispatcher.client().write().await;
                let sid = resolve_cache_student_id(&client, req.student_id.as_deref());
                let cache_key = req.invite_code.trim().to_string();
                let result = chaoxing_class::preview_invite(
                    &mut client,
                    &req.invite_code,
                    req.portal_password.as_deref(),
                )
                .await
                .map(|preview| serde_json::to_value(preview).unwrap_or_default())
                .map_err(|e| e.to_string());
                chaoxing_class::offline_cache::resolve_with_cache(
                    dispatcher.context().db_path(),
                    chaoxing_class::offline_cache::TABLE_CLASS,
                    sid.as_deref(),
                    Some(&cache_key),
                    result,
                )
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "chaoxing_class_accept_invite" => Some(
            async {
                let req: ChaoxingClassInviteArgs =
                    parse_wrapped_args(args, &["req"], "接受学习通邀请入班")?;
                let mut client = dispatcher.client().write().await;
                chaoxing_class::accept_invite(
                    &mut client,
                    &req.invite_code,
                    req.portal_password.as_deref(),
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_class_list_resources" => Some(
            async {
                let req: ChaoxingClassResourcesArgs =
                    parse_wrapped_args(args, &["req"], "学习通班级资料列表")?;
                let mut client = dispatcher.client().write().await;
                let sid = resolve_cache_student_id(&client, req.student_id.as_deref());
                let cache_key = chaoxing_class::offline_cache::resource_dir_key(
                    &req.course_id,
                    &req.clazz_id,
                    req.folder_kind.as_deref().unwrap_or(""),
                    req.parent_data_id.as_deref().unwrap_or(""),
                );
                let result = chaoxing_class::list_resources(
                    &mut client,
                    &req.course_id,
                    &req.clazz_id,
                    chaoxing_class::ListResourcesOpts {
                        cpi: req.cpi,
                        parent_data_id: req.parent_data_id,
                        data_name: req.data_name,
                        parent_chain: req.parent_chain,
                        folder_kind: req.folder_kind,
                        portal_password: req.portal_password,
                        student_id: req.student_id,
                    },
                )
                .await
                .map_err(|e| e.to_string());
                chaoxing_class::offline_cache::resolve_with_cache(
                    dispatcher.context().db_path(),
                    chaoxing_class::offline_cache::TABLE_RESOURCE,
                    sid.as_deref(),
                    Some(&cache_key),
                    result,
                )
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "chaoxing_class_resolve_resource" => Some(
            async {
                let req: ChaoxingClassResourceAccessArgs =
                    parse_wrapped_args(args, &["req"], "解析学习通资料链接")?;
                let mut client = dispatcher.client().write().await;
                chaoxing_class::resolve_resource_access(
                    &mut client,
                    &req.course_id,
                    &req.clazz_id,
                    &req.data_id,
                    req.object_id.as_deref(),
                    req.cpi.as_deref(),
                    req.file_name.as_deref(),
                    req.file_type.as_deref(),
                    req.portal_password.as_deref(),
                )
                .await
                .map_err(|e| DispatchError::RuntimeError(e.to_string()))
            }
            .await,
        ),
        "chaoxing_class_download_resource" => Some(
            async {
                let req: ChaoxingClassDownloadArgs =
                    parse_wrapped_args(args, &["req"], "下载学习通班级资料")?;
                let base_dir = dispatcher
                    .context()
                    .ports()
                    .paths
                    .app_cache_dir()
                    .map_err(DispatchError::RuntimeError)?;
                let export_dir = base_dir.join("Mini-HBUT-Chaoxing");
                std::fs::create_dir_all(&export_dir)
                    .map_err(|e| DispatchError::RuntimeError(format!("创建下载目录失败: {e}")))?;

                let part_name = format!(".part_{}.download", req.data_id.trim());
                let part_path = export_dir.join(&part_name);

                let (bytes, file_name, source_url) = {
                    let mut client = dispatcher.client().write().await;
                    chaoxing_class::download_resource_bytes_with_part(
                        &mut client,
                        &req.course_id,
                        &req.clazz_id,
                        &req.data_id,
                        req.object_id.as_deref(),
                        req.cpi.as_deref(),
                        req.file_name.as_deref(),
                        Some(part_path.as_path()),
                    )
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?
                };
                let _ = std::fs::remove_file(&part_path);

                let mut path = export_dir.join(&file_name);
                if path.exists() {
                    let stem = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("file")
                        .to_string();
                    let ext = path
                        .extension()
                        .and_then(|s| s.to_str())
                        .map(|s| format!(".{s}"))
                        .unwrap_or_default();
                    for i in 1..50 {
                        let alt = export_dir.join(format!("{stem} ({i}){ext}"));
                        if !alt.exists() {
                            path = alt;
                            break;
                        }
                    }
                }

                let tmp = export_dir.join(format!("{part_name}.writing"));
                std::fs::write(&tmp, &bytes)
                    .map_err(|e| DispatchError::RuntimeError(format!("写入失败: {e}")))?;
                std::fs::rename(&tmp, &path)
                    .map_err(|e| DispatchError::RuntimeError(format!("重命名失败: {e}")))?;

                let path_str = path.to_string_lossy().to_string();
                let file_uri = if path_str.starts_with("file:") {
                    path_str.clone()
                } else {
                    format!("file:///{}", path_str.replace('\\', "/"))
                };
                Ok(json!({
                    "success": true,
                    "path": path_str,
                    "file_uri": file_uri,
                    "file_name": path.file_name().and_then(|s| s.to_str()).unwrap_or(&file_name),
                    "bytes": bytes.len(),
                    "source_url": source_url,
                    "mobile_share": true,
                    "hint": "已下载到应用沙箱缓存，可通过系统文件选择器保存",
                }))
            }
            .await,
        ),

        // ── 课堂签到 ──
        "chaoxing_checkin_list" => Some(
            async {
                let parsed: CheckinListArgs = parse_args(args, "拉取签到活动")?;
                let now_ms = chrono::Utc::now().timestamp_millis();
                let sid = active_student_id(&*dispatcher.client().read().await)
                    .ok_or_else(|| checkin_err(CheckinErrorCode::SessionExpired))?
                    .to_owned();

                if !parsed.force_refresh {
                    let cache = dispatcher.checkin_state().cached_activities.lock().await;
                    if let Some(snapshot) = cache.as_ref() {
                        if snapshot.student_id == sid
                            && now_ms - snapshot.timestamp_ms < ACTIVITY_CACHE_TTL_MS
                        {
                            return to_json_value(&snapshot.activities);
                        }
                    }
                }

                let client_ref = {
                    let mut client = dispatcher.client().write().await;
                    if active_student_id(&client) != Some(sid.as_str()) {
                        return Err(checkin_err(CheckinErrorCode::SessionExpired));
                    }
                    let ready =
                        online_learning::ensure_chaoxing_session_for_checkin(&mut client, &sid)
                            .await;
                    if !ready {
                        return Err(checkin_err(CheckinErrorCode::SessionExpired));
                    }
                    client.client.clone()
                };

                let raw_activities = protocol::list_activities(&client_ref, "")
                    .await
                    .map_err(checkin_err)?;
                let activities = protocol::normalize_activities(raw_activities, &[], now_ms);
                if active_student_id(&*dispatcher.client().read().await) != Some(sid.as_str()) {
                    return Err(checkin_err(CheckinErrorCode::SessionExpired));
                }
                {
                    let mut cache = dispatcher.checkin_state().cached_activities.lock().await;
                    *cache = Some(CachedActivities {
                        student_id: sid,
                        timestamp_ms: now_ms,
                        activities: activities.clone(),
                    });
                }
                to_json_value(activities)
            }
            .await,
        ),
        "chaoxing_checkin_submit_common" => Some(
            async {
                let parsed: CheckinCommonArgs = parse_args(args, "普通签到")?;
                if parsed.active_id.trim().is_empty() {
                    return Err(checkin_err(CheckinErrorCode::BadRequest));
                }
                let aid = parsed.active_id.clone();
                submit_checkin_with_history(
                    dispatcher,
                    &parsed.active_id,
                    "normal",
                    |client_ref| async move {
                        let _ = protocol::pre_sign(&client_ref, &aid, "0", "0", "", "").await;
                        let params = protocol::PptSignParams {
                            active_id: aid,
                            uid: String::new(),
                            fid: String::new(),
                            name: String::new(),
                            latitude: None,
                            longitude: None,
                            address: None,
                            object_id: None,
                            enc: None,
                        };
                        match protocol::ppt_sign(&client_ref, &params).await {
                            Ok(body) => map_ppt_sign_response(&body, "签到成功"),
                            Err(code) => CheckinSubmitResult {
                                result: SubmitResultKind::Failure,
                                message: crate::modules::chaoxing_checkin::errors::human_message(
                                    code, None,
                                ),
                                error_code: Some(code),
                            },
                        }
                    },
                )
                .await
            }
            .await,
        ),
        "chaoxing_checkin_submit_location" => Some(
            async {
                let parsed: CheckinLocationArgs = parse_args(args, "位置签到")?;
                types::validate_location(parsed.latitude, parsed.longitude, &parsed.address)
                    .map_err(checkin_err)?;
                if parsed.active_id.trim().is_empty() {
                    return Err(checkin_err(CheckinErrorCode::BadRequest));
                }
                let aid = parsed.active_id.clone();
                let lat = parsed.latitude;
                let lng = parsed.longitude;
                let addr = parsed.address.clone();
                submit_checkin_with_history(
                    dispatcher,
                    &parsed.active_id,
                    "location",
                    |client_ref| async move {
                        let _ = protocol::pre_sign(&client_ref, &aid, "0", "0", "", "").await;
                        let params = protocol::PptSignParams {
                            active_id: aid,
                            uid: String::new(),
                            fid: String::new(),
                            name: String::new(),
                            latitude: Some(lat),
                            longitude: Some(lng),
                            address: Some(addr),
                            object_id: None,
                            enc: None,
                        };
                        match protocol::ppt_sign(&client_ref, &params).await {
                            Ok(body) => map_ppt_sign_response(&body, "位置签到成功"),
                            Err(code) => CheckinSubmitResult {
                                result: SubmitResultKind::Failure,
                                message: crate::modules::chaoxing_checkin::errors::human_message(
                                    code, None,
                                ),
                                error_code: Some(code),
                            },
                        }
                    },
                )
                .await
            }
            .await,
        ),
        "chaoxing_checkin_upload_photo" => Some(
            async {
                let parsed: CheckinUploadPhotoArgs = parse_args(args, "上传签到照片")?;
                types::validate_photo_input(&parsed.image_bytes, &parsed.mime_type)
                    .map_err(checkin_err)?;
                let client_ref = dispatcher.client().write().await.client.clone();
                let res = protocol::upload_photo(
                    &client_ref,
                    &parsed.image_bytes,
                    &parsed.mime_type,
                    &parsed.file_name,
                    "",
                )
                .await
                .map_err(checkin_err)?;
                to_json_value(res)
            }
            .await,
        ),
        "chaoxing_checkin_submit_photo" => Some(
            async {
                let parsed: CheckinPhotoArgs = parse_args(args, "照片签到")?;
                if parsed.active_id.trim().is_empty() || parsed.object_id.trim().is_empty() {
                    return Err(checkin_err(CheckinErrorCode::BadRequest));
                }
                let aid = parsed.active_id.clone();
                let oid = parsed.object_id.clone();
                submit_checkin_with_history(
                    dispatcher,
                    &parsed.active_id,
                    "photo",
                    |client_ref| async move {
                        let _ = protocol::pre_sign(&client_ref, &aid, "0", "0", "", "").await;
                        let params = protocol::PptSignParams {
                            active_id: aid,
                            uid: String::new(),
                            fid: String::new(),
                            name: String::new(),
                            latitude: None,
                            longitude: None,
                            address: None,
                            object_id: Some(oid),
                            enc: None,
                        };
                        match protocol::ppt_sign(&client_ref, &params).await {
                            Ok(body) => map_ppt_sign_response(&body, "照片签到成功"),
                            Err(code) => CheckinSubmitResult {
                                result: SubmitResultKind::Failure,
                                message: crate::modules::chaoxing_checkin::errors::human_message(
                                    code, None,
                                ),
                                error_code: Some(code),
                            },
                        }
                    },
                )
                .await
            }
            .await,
        ),
        "chaoxing_checkin_submit_qrcode" => Some(
            async {
                let parsed: CheckinQrcodeArgs = parse_args(args, "二维码签到")?;
                if parsed.active_id.trim().is_empty() || parsed.enc.trim().is_empty() {
                    return Err(checkin_err(CheckinErrorCode::BadRequest));
                }
                let aid = parsed.active_id.clone();
                let enc = parsed.enc.clone();
                submit_checkin_with_history(
                    dispatcher,
                    &parsed.active_id,
                    "qrcode",
                    |client_ref| async move {
                        match protocol::qr_pre_sign(&client_ref, &aid, &enc, "", "", "").await {
                            Ok(body) => map_ppt_sign_response(&body, "二维码签到成功"),
                            Err(code) => CheckinSubmitResult {
                                result: SubmitResultKind::Failure,
                                message: crate::modules::chaoxing_checkin::errors::human_message(
                                    code, None,
                                ),
                                error_code: Some(code),
                            },
                        }
                    },
                )
                .await
            }
            .await,
        ),
        "chaoxing_checkin_submit_gesture" => Some(
            async {
                let parsed: CheckinGestureArgs = parse_args(args, "手势签到")?;
                types::validate_gesture_pattern(&parsed.pattern).map_err(checkin_err)?;
                if parsed.active_id.trim().is_empty() {
                    return Err(checkin_err(CheckinErrorCode::BadRequest));
                }
                let aid = parsed.active_id.clone();
                let pattern = parsed.pattern.clone();
                submit_checkin_with_history(
                    dispatcher,
                    &parsed.active_id,
                    "gesture",
                    |client_ref| async move {
                        match protocol::ppt_sign_with_code(&client_ref, &aid, "", "", "", &pattern)
                            .await
                        {
                            Ok(body) => map_ppt_sign_response(&body, "手势签到成功"),
                            Err(code) => CheckinSubmitResult {
                                result: SubmitResultKind::Failure,
                                message: crate::modules::chaoxing_checkin::errors::human_message(
                                    code, None,
                                ),
                                error_code: Some(code),
                            },
                        }
                    },
                )
                .await
            }
            .await,
        ),
        "chaoxing_checkin_history" => Some(
            async {
                let parsed: CheckinHistoryArgs = parse_args(args, "签到历史")?;
                let sid = active_student_id(&*dispatcher.client().read().await)
                    .ok_or_else(|| checkin_err(CheckinErrorCode::SessionExpired))?
                    .to_owned();
                let limit = parsed.limit.unwrap_or(50).min(200);
                let db_path = dispatcher.context().db_path().to_path_buf();
                let query_sid = sid.clone();
                let history = tokio::task::spawn_blocking(move || {
                    let conn = db::open_db_connection(&db_path)?;
                    log_repo::query_history(&conn, &query_sid, limit)
                })
                .await
                .map_err(|_| DispatchError::RuntimeError("无法读取签到历史，请重试".to_string()))?
                .map_err(|_| DispatchError::RuntimeError("无法读取签到历史，请重试".to_string()))?;
                if active_student_id(&*dispatcher.client().read().await) != Some(sid.as_str()) {
                    return Err(checkin_err(CheckinErrorCode::SessionExpired));
                }
                to_json_value(history)
            }
            .await,
        ),
        "chaoxing_checkin_parse_qr_url" => Some(
            async {
                let parsed: CheckinParseQrUrlArgs = parse_args(args, "解析签到二维码链接")?;
                let parts = qr_url::parse(&parsed.url).map_err(checkin_err)?;
                Ok(json!({
                    "active_id": parts.active_id,
                    "enc": parts.enc,
                }))
            }
            .await,
        ),
        "chaoxing_checkin_decode_qr_image" => Some(
            async {
                let parsed: CheckinDecodeQrImageArgs = parse_args(args, "解码签到二维码图片")?;
                let url = tokio::task::spawn_blocking(move || {
                    qr_decode::decode_qr_image(&parsed.image_bytes, &parsed.mime_type)
                })
                .await
                .map_err(|e| DispatchError::RuntimeError(format!("解码任务失败: {e}")))?
                .map_err(checkin_err)?;
                Ok(json!({ "url": url }))
            }
            .await,
        ),
        "clear_chaoxing_data" => Some(
            async {
                let state = dispatcher.checkin_state();
                state.inflight.clear();
                let mut cache = state.cached_activities.lock().await;
                *cache = None;
                Ok(Value::Null)
            }
            .await,
        ),
        _ => None,
    }
}
