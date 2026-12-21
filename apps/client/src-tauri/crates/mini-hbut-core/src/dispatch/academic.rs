//! 教务、成绩、考试、空教室、培养方案、校历、图书馆与全校课表域非 Tauri 分发处理。
//!
//! 全部只读同步与离线缓存降级直接复用 `application::AcademicReadService` 与
//! `grade::service::GradeService`，所有缓存路径均显式绑定到 `CoreContext::db_path()`。

use std::collections::HashMap;

use chrono::{Local, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use super::params::{
    map_app_error, parse_args, parse_wrapped_args, require_non_empty, unwrap_object_arg,
};
use super::{CoreDispatcher, DispatchError};
use crate::application::AcademicReadService;
use crate::grade::domain::Grade;
use crate::grade::service::{
    grade_snapshot_at, merge_teacher_cache_into_payload, GradeService, SqlitePathGradeCache,
};
use crate::semester_catalog::{build_recent_semesters, current_semester_by_date};
use crate::{attach_sync_time, db, qxzkb_options};

/// 教务/成绩/图书馆/全校课表域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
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
];

#[derive(Debug, Deserialize, Default)]
struct SyncGradesArgs {
    #[serde(default, alias = "currentOnly")]
    current_only: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct StudentIdArgs {
    #[serde(alias = "studentId")]
    student_id: String,
}

#[derive(Debug, Deserialize, Default)]
struct OptionalStudentIdArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct SemesterArgs {
    #[serde(default)]
    semester: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct RankingArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default)]
    semester: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct LoginAccessArgs {
    #[serde(default)]
    page: Option<i32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i32>,
}

#[derive(Debug, Deserialize, Default)]
struct ClassroomsArgs {
    #[serde(default)]
    week: Option<i32>,
    #[serde(default)]
    weekday: Option<i32>,
    #[serde(default)]
    periods: Option<Vec<i32>>,
    #[serde(default)]
    building: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TrainingPlanJysArgs {
    #[serde(alias = "kkyx")]
    yxid: String,
}

#[derive(Debug, Deserialize, Default)]
struct TrainingPlanCoursesArgs {
    #[serde(default)]
    grade: Option<String>,
    #[serde(default)]
    kkxq: Option<String>,
    #[serde(default)]
    kkyx: Option<String>,
    #[serde(default)]
    kkjys: Option<String>,
    #[serde(default)]
    kcxz: Option<String>,
    #[serde(default)]
    kcgs: Option<String>,
    #[serde(default)]
    kcbh: Option<String>,
    #[serde(default)]
    kcmc: Option<String>,
    #[serde(default)]
    page: Option<i32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i32>,
}

#[derive(Debug, Deserialize, Default)]
struct AcademicProgressArgs {
    #[serde(default)]
    fasz: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct LibraryDetailArgs {
    #[serde(default)]
    title: String,
    #[serde(default)]
    isbn: String,
    #[serde(default, alias = "recordId")]
    record_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct QxzkbJcInfoArgs {
    xnxq: String,
}

#[derive(Debug, Deserialize)]
struct QxzkbZyxxArgs {
    yxid: String,
    nj: String,
}

#[derive(Debug, Deserialize)]
struct QxzkbKkjysArgs {
    kkyxid: String,
}

#[derive(Debug, Deserialize)]
struct QxzkbQueryArgs {
    xnxq: String,
    #[serde(default)]
    xqid: Option<String>,
    #[serde(default)]
    nj: Option<String>,
    #[serde(default)]
    yxid: Option<String>,
    #[serde(default)]
    zyid: Option<String>,
    #[serde(default)]
    kkyxid: Option<String>,
    #[serde(default)]
    kkjysid: Option<String>,
    #[serde(default)]
    kcxz: Option<String>,
    #[serde(default)]
    kclb: Option<String>,
    #[serde(default)]
    xslx: Option<String>,
    #[serde(default)]
    kcmc: Option<String>,
    #[serde(default)]
    skjs: Option<String>,
    #[serde(default)]
    jxlid: Option<String>,
    #[serde(default)]
    jslx: Option<String>,
    #[serde(default)]
    ksxs: Option<String>,
    #[serde(default)]
    ksfs: Option<String>,
    #[serde(default)]
    jsmc: Option<String>,
    #[serde(default)]
    zxjc: Option<String>,
    #[serde(default)]
    zdjc: Option<String>,
    #[serde(default)]
    zxzc: Option<String>,
    #[serde(default)]
    zdzc: Option<String>,
    #[serde(default)]
    zxxq: Option<String>,
    #[serde(default)]
    zdxq: Option<String>,
    #[serde(default)]
    xsqbkb: Option<String>,
    #[serde(default)]
    kklx: Option<Vec<String>>,
    #[serde(default)]
    page: Option<i32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i32>,
    #[serde(default)]
    sort: Option<String>,
    #[serde(default)]
    order: Option<String>,
}

/// 分发教务/成绩/图书馆/全校课表域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "get_semester_catalog" => {
            let current = current_semester_by_date();
            let recent = build_recent_semesters(&current);
            Some(Ok(json!({
                "current": current,
                "semesters": recent,
            })))
        }

        "sync_grades" => Some(handle_sync_grades(dispatcher, args).await),
        "get_grades_local" => Some(handle_get_grades_local(dispatcher, args)),
        "get_grade_teacher_cache" => Some(handle_get_grade_teacher_cache(dispatcher, args).await),
        "sync_grade_teachers_current_semester" => {
            Some(handle_sync_grade_teachers_current_semester(dispatcher).await)
        }

        "fetch_exams" => Some(handle_fetch_exams(dispatcher, args).await),
        "fetch_ranking" => Some(handle_fetch_ranking(dispatcher, args).await),
        "fetch_student_info" => Some(
            AcademicReadService::new(dispatcher.app_context())
                .fetch_student_info()
                .await
                .map_err(map_app_error),
        ),
        "fetch_personal_login_access_info" => {
            Some(handle_fetch_personal_login_access_info(dispatcher, args).await)
        }
        "fetch_semesters" => Some(
            AcademicReadService::new(dispatcher.app_context())
                .fetch_semesters()
                .await
                .map_err(map_app_error),
        ),
        "fetch_classroom_buildings" => Some(
            AcademicReadService::new(dispatcher.app_context())
                .fetch_classroom_buildings()
                .await
                .map_err(map_app_error),
        ),
        "fetch_classrooms" => Some(handle_fetch_classrooms(dispatcher, args).await),
        "fetch_training_plan_options" => Some(
            AcademicReadService::new(dispatcher.app_context())
                .fetch_training_plan_options()
                .await
                .map_err(map_app_error),
        ),
        "fetch_training_plan_jys" => Some(handle_fetch_training_plan_jys(dispatcher, args).await),
        "fetch_training_plan_courses" => {
            Some(handle_fetch_training_plan_courses(dispatcher, args).await)
        }
        "fetch_calendar_data" => Some(handle_fetch_calendar_data(dispatcher, args).await),
        "fetch_academic_progress" => Some(handle_fetch_academic_progress(dispatcher, args).await),

        "fetch_library_dict" => Some(
            AcademicReadService::new(dispatcher.app_context())
                .fetch_library_dict()
                .await
                .map_err(map_app_error),
        ),
        "search_library_books" => Some(handle_search_library_books(dispatcher, args).await),
        "fetch_library_book_detail" => {
            Some(handle_fetch_library_book_detail(dispatcher, args).await)
        }

        "fetch_qxzkb_options" => Some(handle_fetch_qxzkb_options(dispatcher).await),
        "fetch_qxzkb_jcinfo" => Some(handle_fetch_qxzkb_jcinfo(dispatcher, args).await),
        "fetch_qxzkb_zyxx" => Some(handle_fetch_qxzkb_zyxx(dispatcher, args).await),
        "fetch_qxzkb_kkjys" => Some(handle_fetch_qxzkb_kkjys(dispatcher, args).await),
        "fetch_qxzkb_list" => Some(handle_fetch_qxzkb_list(dispatcher, args).await),

        _ => None,
    }
}

async fn handle_sync_grades(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SyncGradesArgs = parse_args(args, "同步成绩")?;
    let current_only = parsed.current_only.unwrap_or(false);
    let db_path = dispatcher.context().db_path().to_path_buf();
    let (client, uid) = grade_snapshot_at(dispatcher.client_handle(), &db_path).await;
    let service = GradeService::new(client, SqlitePathGradeCache::new(db_path));
    let result = service
        .sync_grades(uid.as_deref(), current_only)
        .await
        .map_err(DispatchError::RuntimeError)?;
    if let Some(job) = result.enrichment {
        service.spawn_enrichment(job);
    }
    Ok(result.payload)
}

fn handle_get_grades_local(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "读取本地成绩")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let db_path = dispatcher.context().db_path();
    let cache = SqlitePathGradeCache::new(db_path);
    match db::get_cache(db_path, "grades_cache", sid)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
    {
        Some((data, sync_time)) => {
            let data = merge_teacher_cache_into_payload(data, sid, &cache);
            Ok(json!({
                "success": true,
                "data": data,
                "sync_time": sync_time,
            }))
        }
        None => Ok(Value::Null),
    }
}

async fn handle_get_grade_teacher_cache(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: OptionalStudentIdArgs = parse_args(args, "读取任课教师缓存")?;
    let sid = match parsed
        .student_id
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        Some(sid) => sid,
        None => {
            let client = dispatcher.client().read().await;
            client
                .user_info
                .as_ref()
                .map(|u| u.student_id.clone())
                .unwrap_or_default()
        }
    };
    if sid.trim().is_empty() {
        return Ok(json!({
            "success": true,
            "by_kcbh": {},
            "semesters": {},
        }));
    }
    let service = GradeService::new(
        dispatcher.client_handle(),
        SqlitePathGradeCache::new(dispatcher.context().db_path()),
    );
    Ok(service.read_teacher_cache(&sid).unwrap_or_else(|| {
        json!({
            "success": true,
            "by_kcbh": {},
            "semesters": {},
        })
    }))
}

async fn handle_sync_grade_teachers_current_semester(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let db_path = dispatcher.context().db_path().to_path_buf();
    let (client, uid) = grade_snapshot_at(dispatcher.client_handle(), &db_path).await;
    let uid = uid.ok_or_else(|| DispatchError::RuntimeError("当前未登录".to_string()))?;
    let mut grades_payload = db::get_cache(&db_path, "grades_cache", &uid)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .map(|(data, _)| data)
        .ok_or_else(|| DispatchError::RuntimeError("暂无成绩缓存".to_string()))?;
    let grades: Vec<Grade> = serde_json::from_value(
        grades_payload
            .get_mut("data")
            .map(Value::take)
            .unwrap_or_else(|| Value::Array(Vec::new())),
    )
    .unwrap_or_default();
    let semester = crate::grade::domain::current_grade_semester(&grades)
        .ok_or_else(|| DispatchError::RuntimeError("暂无可补齐的成绩学期".to_string()))?;
    let courses = client
        .fetch_course_teachers(&semester)
        .await
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let service = GradeService::new(client, SqlitePathGradeCache::new(db_path));
    service
        .save_teacher_cache(&uid, &semester, courses)
        .map_err(DispatchError::RuntimeError)
}

async fn handle_fetch_exams(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SemesterArgs = parse_args(args, "查询考试")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_exams(parsed.semester)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_ranking(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: RankingArgs = parse_args(args, "查询排名")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_ranking(parsed.student_id, parsed.semester)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_personal_login_access_info(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: LoginAccessArgs = parse_args(args, "查询门户登录访问记录")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_personal_login_access_info(parsed.page, parsed.page_size)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_classrooms(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ClassroomsArgs = parse_args(args, "查询空教室")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_classrooms(parsed.week, parsed.weekday, parsed.periods, parsed.building)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_training_plan_jys(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: TrainingPlanJysArgs = parse_args(args, "查询培养方案教研室")?;
    let yxid = require_non_empty(&parsed.yxid, "yxid")?.to_string();
    AcademicReadService::new(dispatcher.app_context())
        .fetch_training_plan_jys(yxid)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_training_plan_courses(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: TrainingPlanCoursesArgs = parse_args(args, "查询培养方案课程")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_training_plan_courses(
            parsed.grade,
            parsed.kkxq,
            parsed.kkyx,
            parsed.kkjys,
            parsed.kcxz,
            parsed.kcgs,
            parsed.kcbh,
            parsed.kcmc,
            parsed.page,
            parsed.page_size,
        )
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_calendar_data(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SemesterArgs = parse_args(args, "查询校历")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_calendar_data(parsed.semester)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_academic_progress(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: AcademicProgressArgs = parse_args(args, "查询学业进度")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_academic_progress(parsed.fasz)
        .await
        .map_err(map_app_error)
}

async fn handle_search_library_books(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let params = unwrap_object_arg(args, &["params", "query", "req"]);
    AcademicReadService::new(dispatcher.app_context())
        .search_library_books(params)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_library_book_detail(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: LibraryDetailArgs = parse_wrapped_args(args, &["params", "req"], "查询图书详情")?;
    AcademicReadService::new(dispatcher.app_context())
        .fetch_library_book_detail(parsed.title, parsed.isbn, parsed.record_id)
        .await
        .map_err(map_app_error)
}

async fn handle_fetch_qxzkb_options(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let client = dispatcher.app_context().client_snapshot().await;
    let context = client.resolve_schedule_context(None).await;
    Ok(qxzkb_options::qxzkb_options_for_context(&context))
}

async fn handle_fetch_qxzkb_jcinfo(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: QxzkbJcInfoArgs = parse_args(args, "查询全校课表节次")?;
    let xnxq = require_non_empty(&parsed.xnxq, "xnxq")?;
    let db_path = dispatcher.context().db_path();
    let cache_key = format!("jcinfo:{xnxq}");
    let client = dispatcher.app_context().client_snapshot().await;
    match client.fetch_qxzkb_jcinfo(xnxq).await {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            let _ = db::save_cache(db_path, "qxzkb_public_cache", &cache_key, &payload);
            Ok(payload)
        }
        Err(err) => {
            if let Ok(Some((cached, sync_time))) =
                db::get_cache(db_path, "qxzkb_public_cache", &cache_key)
            {
                return Ok(attach_sync_time(cached, &sync_time, true));
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}

async fn handle_fetch_qxzkb_zyxx(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: QxzkbZyxxArgs = parse_args(args, "查询全校课表专业")?;
    let yxid = require_non_empty(&parsed.yxid, "yxid")?;
    let nj = require_non_empty(&parsed.nj, "nj")?;
    let db_path = dispatcher.context().db_path();
    let cache_key = format!("zyxx:{yxid}:{nj}");
    let client = dispatcher.app_context().client_snapshot().await;
    match client.fetch_qxzkb_zyxx(yxid, nj).await {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            let _ = db::save_cache(db_path, "qxzkb_public_cache", &cache_key, &payload);
            Ok(payload)
        }
        Err(err) => {
            if let Ok(Some((cached, sync_time))) =
                db::get_cache(db_path, "qxzkb_public_cache", &cache_key)
            {
                return Ok(attach_sync_time(cached, &sync_time, true));
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}

async fn handle_fetch_qxzkb_kkjys(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: QxzkbKkjysArgs = parse_args(args, "查询全校课表开课教研室")?;
    let kkyxid = require_non_empty(&parsed.kkyxid, "kkyxid")?;
    let db_path = dispatcher.context().db_path();
    let cache_key = format!("kkjys:{kkyxid}");
    let client = dispatcher.app_context().client_snapshot().await;
    match client.fetch_qxzkb_kkjys(kkyxid).await {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            let _ = db::save_cache(db_path, "qxzkb_public_cache", &cache_key, &payload);
            Ok(payload)
        }
        Err(err) => {
            if let Ok(Some((cached, sync_time))) =
                db::get_cache(db_path, "qxzkb_public_cache", &cache_key)
            {
                return Ok(attach_sync_time(cached, &sync_time, true));
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}

async fn handle_fetch_qxzkb_list(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let query: QxzkbQueryArgs = parse_wrapped_args(args, &["query", "req"], "查询全校课表")?;
    if query.xnxq.trim().is_empty() {
        return Err(DispatchError::InvalidParams("请选择学年学期".to_string()));
    }

    let mut params: HashMap<String, String> = HashMap::new();
    params.insert(
        "queryFields".to_string(),
        qxzkb_options::QXZKB_QUERY_FIELDS.to_string(),
    );
    params.insert("_search".to_string(), "false".to_string());
    params.insert("nd".to_string(), Utc::now().timestamp_millis().to_string());
    params.insert("xnxq".to_string(), query.xnxq.trim().to_string());

    let get_val = |val: &Option<String>| -> String {
        val.as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("")
            .to_string()
    };

    for (key, value) in [
        ("xqid", get_val(&query.xqid)),
        ("nj", get_val(&query.nj)),
        ("yxid", get_val(&query.yxid)),
        ("zyid", get_val(&query.zyid)),
        ("kkyxid", get_val(&query.kkyxid)),
        ("kkjysid", get_val(&query.kkjysid)),
        ("kcxz", get_val(&query.kcxz)),
        ("kclb", get_val(&query.kclb)),
        ("xslx", get_val(&query.xslx)),
        ("kcmc", get_val(&query.kcmc)),
        ("skjs", get_val(&query.skjs)),
        ("jxlid", get_val(&query.jxlid)),
        ("jslx", get_val(&query.jslx)),
        ("ksxs", get_val(&query.ksxs)),
        ("ksfs", get_val(&query.ksfs)),
        ("jsmc", get_val(&query.jsmc)),
        ("zxjc", get_val(&query.zxjc)),
        ("zdjc", get_val(&query.zdjc)),
        ("zxxq", get_val(&query.zxxq)),
        ("zdxq", get_val(&query.zdxq)),
    ] {
        params.insert(key.to_string(), value);
    }

    let xsqbkb = query.xsqbkb.clone().unwrap_or_else(|| "0".to_string());
    params.insert("xsqbkb".to_string(), xsqbkb.clone());
    if xsqbkb != "1" {
        params.insert("zxzc".to_string(), get_val(&query.zxzc));
        params.insert("zdzc".to_string(), get_val(&query.zdzc));
    }

    let kklx = query
        .kklx
        .as_ref()
        .map(|list| {
            list.iter()
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .collect::<Vec<_>>()
                .join(",")
        })
        .unwrap_or_default();
    params.insert("kklx".to_string(), kklx);

    let page = query.page.unwrap_or(1);
    let page_size = query.page_size.unwrap_or(50);
    params.insert("page.pn".to_string(), page.to_string());
    params.insert("page.size".to_string(), page_size.to_string());
    let sort = query
        .sort
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("kcmc");
    let order = query
        .order
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("asc");
    params.insert("sort".to_string(), sort.to_string());
    params.insert("order".to_string(), order.to_string());

    for key in [
        "xnxq", "xqid", "nj", "yxid", "zyid", "kkyxid", "kkjysid", "kcxz", "kclb", "xslx", "kcmc",
        "skjs", "jxlid", "jslx", "ksxs", "ksfs", "jsmc", "zxjc", "zdjc", "zxzc", "zdzc", "zxxq",
        "zdxq", "xsqbkb", "kklx",
    ] {
        if xsqbkb == "1" && (key == "zxzc" || key == "zdzc") {
            continue;
        }
        let value = params.get(key).cloned().unwrap_or_default();
        params.insert(format!("query.{key}||"), value);
    }

    let mut items: Vec<(&String, &String)> =
        params.iter().filter(|(k, _)| k.as_str() != "nd").collect();
    items.sort_by(|a, b| a.0.cmp(b.0));
    let cache_key = items
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");

    let db_path = dispatcher.context().db_path();
    let client = dispatcher.app_context().client_snapshot().await;
    match client.fetch_qxzkb_list(&params).await {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            let _ = db::save_cache(db_path, "qxzkb_public_cache", &cache_key, &payload);
            Ok(payload)
        }
        Err(err) => {
            if let Ok(Some((cached, sync_time))) =
                db::get_cache(db_path, "qxzkb_public_cache", &cache_key)
            {
                return Ok(attach_sync_time(cached, &sync_time, true));
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}
