//! 课表、自定义课程、个人日程 CRUD 与课表 ICS/JSON 导出域非 Tauri 分发处理。
//!
//! 复用 `application::ScheduleService`、`db` 仓储与 `utils::ics` 纯函数，
//! 所有 SQLite 读写全部显式落在 `CoreContext::db_path()` 隔离数据库中。

use std::time::Duration;

use base64::{engine::general_purpose, Engine as _};
use chrono::{Local, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::params::{map_app_error, parse_args, parse_wrapped_args, require_non_empty};
use super::{CoreDispatcher, DispatchError};
use crate::application::ScheduleService;
use crate::db;
use crate::utils::ics::{
    escape_ics_text, fold_ics_line, parse_ics_datetime, sanitize_filename_part,
};

const DEFAULT_TEMP_UPLOAD_ENDPOINT: &str = "https://mini.hbut.site/api/temp/upload";

/// 课表与个人日程域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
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
];

#[derive(Debug, Deserialize, Default)]
struct SyncScheduleArgs {
    #[serde(default)]
    semester: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StudentIdArgs {
    #[serde(alias = "studentId")]
    student_id: String,
}

#[derive(Debug, Deserialize)]
struct ListCustomCoursesArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    semester: String,
}

#[derive(Debug, Deserialize)]
struct AddCustomCourseArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    semester: String,
    name: String,
    #[serde(default)]
    teacher: Option<String>,
    weekday: i32,
    period: i32,
    djs: i32,
    weeks: Vec<i32>,
    #[serde(default)]
    room: Option<String>,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateCustomCourseArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    semester: String,
    #[serde(alias = "courseId")]
    course_id: String,
    name: String,
    #[serde(default)]
    teacher: Option<String>,
    weekday: i32,
    period: i32,
    djs: i32,
    weeks: Vec<i32>,
    #[serde(default)]
    room: Option<String>,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeleteCustomCourseArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    semester: String,
    #[serde(alias = "courseId")]
    course_id: String,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default, alias = "currentWeek")]
    current_week: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct AddScheduleEventArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    title: String,
    date: String,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default, alias = "reminderMinutes")]
    reminder_minutes: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct UpdateScheduleEventArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(alias = "eventId")]
    event_id: String,
    title: String,
    date: String,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default, alias = "reminderMinutes")]
    reminder_minutes: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct ListScheduleEventsRangeArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(alias = "startDate")]
    start_date: String,
    #[serde(alias = "endDate")]
    end_date: String,
}

#[derive(Debug, Deserialize)]
struct DeleteScheduleEventArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(alias = "eventId")]
    event_id: String,
}

#[derive(Debug, Deserialize)]
struct SyncScheduleEventInput {
    id: String,
    title: String,
    date: String,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default, alias = "reminderMinutes")]
    reminder_minutes: Option<i64>,
    #[serde(default, alias = "createdAt")]
    created_at: Option<String>,
    #[serde(default, alias = "updatedAt")]
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ReplaceScheduleEventsArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(default)]
    events: Vec<SyncScheduleEventInput>,
    #[serde(default, alias = "expectedRevision")]
    expected_revision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ScheduleExportEvent {
    summary: String,
    start: String,
    end: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    location: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ScheduleExportArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default)]
    semester: Option<String>,
    #[serde(default)]
    week: Option<i32>,
    #[serde(default)]
    events: Vec<ScheduleExportEvent>,
    #[serde(default, alias = "uploadEndpoint")]
    upload_endpoint: Option<String>,
    #[serde(default, alias = "ttlSeconds")]
    ttl_seconds: Option<i64>,
    /// 可选导出格式：`"ics"`（默认）或 `"json"`；搭配 `local_only = true` 可直接离线返回内容。
    #[serde(default)]
    format: Option<String>,
    #[serde(default, alias = "localOnly")]
    local_only: Option<bool>,
}

fn normalize_custom_weeks(input: &[i32]) -> Vec<i32> {
    let mut weeks = input
        .iter()
        .copied()
        .filter(|w| *w > 0 && *w <= 60)
        .collect::<Vec<_>>();
    weeks.sort_unstable();
    weeks.dedup();
    weeks
}

fn format_weeks_text(weeks: &[i32]) -> String {
    let values = normalize_custom_weeks(weeks);
    let Some((&first, rest)) = values.split_first() else {
        return String::new();
    };
    let mut parts: Vec<String> = Vec::new();
    let mut start = first;
    let mut prev = first;
    for &current in rest {
        if current == prev + 1 {
            prev = current;
            continue;
        }
        parts.push(if start == prev {
            start.to_string()
        } else {
            format!("{start}-{prev}")
        });
        start = current;
        prev = current;
    }
    parts.push(if start == prev {
        start.to_string()
    } else {
        format!("{start}-{prev}")
    });
    parts.join(",")
}

fn strip_custom_course_id(value: &str) -> String {
    value.trim().trim_start_matches("custom:").to_string()
}

fn custom_course_to_payload(course: &db::CustomScheduleCourseRecord) -> Value {
    let color = db::normalize_course_color(Some(course.color.as_str())).unwrap_or_default();
    json!({
        "id": format!("custom:{}", course.id),
        "source_id": course.id,
        "name": course.name,
        "teacher": course.teacher,
        "room": course.room,
        "room_code": course.room,
        "building": "自定义",
        "weekday": course.weekday,
        "period": course.period,
        "djs": course.djs,
        "weeks": normalize_custom_weeks(&course.weeks),
        "weeks_text": format_weeks_text(&course.weeks),
        "credit": "",
        "class_name": "自定义课程",
        "semester": course.semester,
        "color": color,
        "is_custom": true,
        "created_at": course.created_at,
        "updated_at": course.updated_at
    })
}

/// 分发课表/自定义课程/个人日程域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "sync_schedule" => Some(handle_sync_schedule(dispatcher, args).await),
        "get_schedule_local" => Some(handle_get_schedule_local(dispatcher, args)),
        "list_custom_schedule_courses" => Some(handle_list_custom_courses(dispatcher, args)),
        "list_all_custom_schedule_courses" => {
            Some(handle_list_all_custom_courses(dispatcher, args))
        }
        "add_custom_schedule_course" => Some(handle_add_custom_course(dispatcher, args)),
        "update_custom_schedule_course" => Some(handle_update_custom_course(dispatcher, args)),
        "delete_custom_schedule_course" => Some(handle_delete_custom_course(dispatcher, args)),
        "add_schedule_event" => Some(handle_add_schedule_event(dispatcher, args)),
        "list_schedule_events_range" => Some(handle_list_schedule_events_range(dispatcher, args)),
        "list_schedule_events_all" => Some(handle_list_schedule_events_all(dispatcher, args)),
        "update_schedule_event" => Some(handle_update_schedule_event(dispatcher, args)),
        "delete_schedule_event" => Some(handle_delete_schedule_event(dispatcher, args)),
        "replace_schedule_events" => Some(handle_replace_schedule_events(dispatcher, args)),
        "export_schedule_calendar" => Some(handle_export_schedule_calendar(dispatcher, args).await),
        _ => None,
    }
}

async fn handle_sync_schedule(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SyncScheduleArgs = parse_args(args, "同步课表")?;
    ScheduleService::new(dispatcher.app_context())
        .sync_schedule(parsed.semester)
        .await
        .map_err(map_app_error)
}

fn handle_get_schedule_local(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "读取本地课表")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    match db::get_cache(dispatcher.context().db_path(), "schedule_cache", sid)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
    {
        Some((data, sync_time)) => Ok(json!({
            "success": true,
            "data": data,
            "sync_time": sync_time,
        })),
        None => Ok(Value::Null),
    }
}

fn handle_list_custom_courses(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ListCustomCoursesArgs = parse_args(args, "查询自定义课程")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let sem = require_non_empty(&parsed.semester, "semester")?;
    let list = db::list_custom_schedule_courses(dispatcher.context().db_path(), sid, sem)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let data = list
        .iter()
        .map(custom_course_to_payload)
        .collect::<Vec<_>>();
    Ok(json!({ "success": true, "data": data }))
}

fn handle_list_all_custom_courses(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "查询全部自定义课程")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let list = db::list_all_custom_schedule_courses(dispatcher.context().db_path(), sid)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let data = list
        .iter()
        .map(custom_course_to_payload)
        .collect::<Vec<_>>();
    Ok(json!({ "success": true, "data": data }))
}

fn validate_custom_course_schedule(
    weekday: i32,
    period: i32,
    djs: i32,
    raw_weeks: &[i32],
    color: Option<&str>,
) -> Result<(Vec<i32>, String), DispatchError> {
    if !(1..=7).contains(&weekday) {
        return Err(DispatchError::InvalidParams(
            "上课时间必须是周一到周日".to_string(),
        ));
    }
    if !(1..=11).contains(&period) {
        return Err(DispatchError::InvalidParams(
            "开始节次必须在 1-11 节".to_string(),
        ));
    }
    let max_span = 12 - period;
    if djs < 1 || djs > max_span {
        return Err(DispatchError::InvalidParams(format!(
            "上课节数不合法，当前最多可选 {max_span} 节"
        )));
    }
    let weeks = normalize_custom_weeks(raw_weeks);
    if weeks.is_empty() {
        return Err(DispatchError::InvalidParams(
            "请至少选择一个上课周次".to_string(),
        ));
    }
    let normalized_color = db::normalize_course_color(color).ok_or_else(|| {
        DispatchError::InvalidParams("颜色格式不合法，请使用 #RRGGBB".to_string())
    })?;
    Ok((weeks, normalized_color))
}

fn handle_add_custom_course(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: AddCustomCourseArgs = parse_wrapped_args(args, &["req"], "新增自定义课程")?;
    let sid = require_non_empty(&req.student_id, "student_id")?.to_string();
    let sem = require_non_empty(&req.semester, "semester")?.to_string();
    let name = require_non_empty(&req.name, "课程名称")?.to_string();
    let (weeks, color) = validate_custom_course_schedule(
        req.weekday,
        req.period,
        req.djs,
        &req.weeks,
        req.color.as_deref(),
    )?;

    let mut rng = rand::thread_rng();
    let id = format!(
        "c{}{:04}",
        Utc::now().timestamp_millis(),
        rng.gen_range(0..10000)
    );
    let now = Local::now().to_rfc3339();
    let record = db::CustomScheduleCourseRecord {
        id,
        student_id: sid.clone(),
        semester: sem,
        name,
        teacher: req.teacher.unwrap_or_default().trim().to_string(),
        room: req.room.unwrap_or_default().trim().to_string(),
        weekday: req.weekday,
        period: req.period,
        djs: req.djs,
        weeks,
        color,
        created_at: now.clone(),
        updated_at: now,
    };
    let db_path = dispatcher.context().db_path();
    db::add_custom_schedule_course(db_path, &record)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let saved = db::get_custom_schedule_course(db_path, &sid, &record.id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .unwrap_or(record);
    Ok(json!({
        "success": true,
        "data": custom_course_to_payload(&saved),
    }))
}

fn handle_update_custom_course(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: UpdateCustomCourseArgs = parse_wrapped_args(args, &["req"], "修改自定义课程")?;
    let sid = require_non_empty(&req.student_id, "student_id")?.to_string();
    let sem = require_non_empty(&req.semester, "semester")?.to_string();
    let course_id = strip_custom_course_id(&req.course_id);
    if course_id.is_empty() {
        return Err(DispatchError::InvalidParams(
            "course_id 不能为空".to_string(),
        ));
    }
    let name = require_non_empty(&req.name, "课程名称")?.to_string();
    let (weeks, color) = validate_custom_course_schedule(
        req.weekday,
        req.period,
        req.djs,
        &req.weeks,
        req.color.as_deref(),
    )?;

    let db_path = dispatcher.context().db_path();
    let existing = db::get_custom_schedule_course(db_path, &sid, &course_id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .ok_or_else(|| DispatchError::RuntimeError("未找到要修改的自定义课程".to_string()))?;
    if existing.semester != sem {
        return Err(DispatchError::InvalidParams(
            "学期不匹配，无法修改该课程".to_string(),
        ));
    }

    let record = db::CustomScheduleCourseRecord {
        id: existing.id,
        student_id: sid.clone(),
        semester: sem,
        name,
        teacher: req.teacher.unwrap_or_default().trim().to_string(),
        room: req.room.unwrap_or_default().trim().to_string(),
        weekday: req.weekday,
        period: req.period,
        djs: req.djs,
        weeks,
        color,
        created_at: existing.created_at,
        updated_at: existing.updated_at,
    };
    let affected = db::update_custom_schedule_course(db_path, &record)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    if affected == 0 {
        return Err(DispatchError::RuntimeError(
            "未找到要修改的自定义课程".to_string(),
        ));
    }
    let updated = db::get_custom_schedule_course(db_path, &sid, &record.id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .ok_or_else(|| DispatchError::RuntimeError("更新后未找到课程记录".to_string()))?;
    Ok(json!({
        "success": true,
        "data": custom_course_to_payload(&updated),
    }))
}

fn handle_delete_custom_course(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: DeleteCustomCourseArgs = parse_wrapped_args(args, &["req"], "删除自定义课程")?;
    let sid = require_non_empty(&req.student_id, "student_id")?;
    let sem = require_non_empty(&req.semester, "semester")?;
    let course_id = strip_custom_course_id(&req.course_id);
    if course_id.is_empty() {
        return Err(DispatchError::InvalidParams(
            "course_id 不能为空".to_string(),
        ));
    }

    let db_path = dispatcher.context().db_path();
    let mode = req.mode.unwrap_or_else(|| "all".to_string()).to_lowercase();
    if mode == "current_week" {
        let week = req.current_week.unwrap_or(0);
        if week <= 0 {
            return Err(DispatchError::InvalidParams(
                "current_week 参数不合法".to_string(),
            ));
        }
        let existing = db::get_custom_schedule_course(db_path, sid, &course_id)
            .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
            .ok_or_else(|| DispatchError::RuntimeError("未找到要删除的自定义课程".to_string()))?;
        if existing.semester != sem {
            return Err(DispatchError::InvalidParams(
                "学期不匹配，无法删除该课程".to_string(),
            ));
        }
        let mut weeks = normalize_custom_weeks(&existing.weeks);
        let before_len = weeks.len();
        weeks.retain(|w| *w != week);
        if weeks.len() == before_len {
            return Err(DispatchError::InvalidParams(
                "当前周不在该课程周次中".to_string(),
            ));
        }
        if weeks.is_empty() {
            db::delete_custom_schedule_course(db_path, sid, &course_id)
                .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
            return Ok(json!({
                "success": true,
                "deleted": true,
                "mode": "current_week",
                "removed_week": week,
            }));
        }
        db::update_custom_schedule_course_weeks(db_path, sid, &course_id, &weeks)
            .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
        let updated = db::get_custom_schedule_course(db_path, sid, &course_id)
            .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
            .ok_or_else(|| DispatchError::RuntimeError("更新后未找到课程记录".to_string()))?;
        return Ok(json!({
            "success": true,
            "deleted": false,
            "mode": "current_week",
            "removed_week": week,
            "data": custom_course_to_payload(&updated),
        }));
    }

    let affected = db::delete_custom_schedule_course(db_path, sid, &course_id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    if affected == 0 {
        return Err(DispatchError::RuntimeError(
            "未找到要删除的自定义课程".to_string(),
        ));
    }
    Ok(json!({
        "success": true,
        "deleted": true,
        "mode": "all",
    }))
}

fn handle_add_schedule_event(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: AddScheduleEventArgs = parse_wrapped_args(args, &["req"], "新增个人日程")?;
    let validated = db::validate_schedule_event_input(
        &req.student_id,
        &req.title,
        &req.date,
        &req.start_time,
        &req.end_time,
        req.reminder_minutes,
    )
    .map_err(DispatchError::InvalidParams)?;

    let now = Local::now().to_rfc3339();
    let record = db::ScheduleEventRecord {
        id: db::new_schedule_event_id(),
        student_id: validated.student_id,
        title: validated.title,
        date: validated.date,
        start_time: validated.start_time,
        end_time: validated.end_time,
        location: req.location.unwrap_or_default().trim().to_string(),
        note: req.note.unwrap_or_default().trim().to_string(),
        color: req.color.unwrap_or_default().trim().to_string(),
        reminder_minutes: req.reminder_minutes,
        created_at: now.clone(),
        updated_at: now,
    };
    let db_path = dispatcher.context().db_path();
    db::add_schedule_event(db_path, &record)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let saved = db::get_schedule_event(db_path, &record.student_id, &record.id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .unwrap_or(record);
    Ok(json!({
        "success": true,
        "data": db::schedule_event_payload(&saved),
    }))
}

fn handle_list_schedule_events_range(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ListScheduleEventsRangeArgs = parse_args(args, "按日期范围查询日程")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let (start_date, end_date) =
        db::validate_schedule_event_date_range(&parsed.start_date, &parsed.end_date)
            .map_err(DispatchError::InvalidParams)?;
    let list =
        db::list_schedule_events_range(dispatcher.context().db_path(), sid, &start_date, &end_date)
            .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let data = list
        .iter()
        .map(db::schedule_event_payload)
        .collect::<Vec<_>>();
    Ok(json!({ "success": true, "data": data }))
}

fn handle_list_schedule_events_all(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "查询全部日程")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let list = db::list_schedule_events_all(dispatcher.context().db_path(), sid)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    let data = list
        .iter()
        .map(db::schedule_event_payload)
        .collect::<Vec<_>>();
    Ok(json!({
        "success": true,
        "data": data,
        "revision": db::schedule_events_revision(&list),
    }))
}

fn handle_update_schedule_event(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: UpdateScheduleEventArgs = parse_wrapped_args(args, &["req"], "修改个人日程")?;
    let event_id = require_non_empty(&req.event_id, "event_id")?.to_string();
    let validated = db::validate_schedule_event_input(
        &req.student_id,
        &req.title,
        &req.date,
        &req.start_time,
        &req.end_time,
        req.reminder_minutes,
    )
    .map_err(DispatchError::InvalidParams)?;

    let db_path = dispatcher.context().db_path();
    let existing = db::get_schedule_event(db_path, &validated.student_id, &event_id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .ok_or_else(|| DispatchError::RuntimeError("未找到要修改的日程".to_string()))?;

    let record = db::ScheduleEventRecord {
        id: existing.id,
        student_id: validated.student_id,
        title: validated.title,
        date: validated.date,
        start_time: validated.start_time,
        end_time: validated.end_time,
        location: req.location.unwrap_or_default().trim().to_string(),
        note: req.note.unwrap_or_default().trim().to_string(),
        color: req.color.unwrap_or_default().trim().to_string(),
        reminder_minutes: req.reminder_minutes,
        created_at: existing.created_at,
        updated_at: existing.updated_at,
    };
    let affected = db::update_schedule_event(db_path, &record)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    if affected == 0 {
        return Err(DispatchError::RuntimeError(
            "未找到要修改的日程".to_string(),
        ));
    }
    let updated = db::get_schedule_event(db_path, &record.student_id, &record.id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?
        .ok_or_else(|| DispatchError::RuntimeError("更新后未找到日程记录".to_string()))?;
    Ok(json!({
        "success": true,
        "data": db::schedule_event_payload(&updated),
    }))
}

fn handle_delete_schedule_event(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: DeleteScheduleEventArgs = parse_args(args, "删除个人日程")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let event_id = require_non_empty(&parsed.event_id, "event_id")?;
    let affected = db::delete_schedule_event(dispatcher.context().db_path(), sid, event_id)
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    if affected == 0 {
        return Err(DispatchError::RuntimeError(
            "未找到要删除的日程".to_string(),
        ));
    }
    Ok(json!({ "success": true, "deleted": true }))
}

fn handle_replace_schedule_events(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: ReplaceScheduleEventsArgs = parse_wrapped_args(args, &["req"], "批量替换日程")?;
    let sid = require_non_empty(&req.student_id, "student_id")?.to_string();
    let now = Local::now().to_rfc3339();
    let mut records = Vec::with_capacity(req.events.len());
    for item in req.events {
        let event_id = require_non_empty(&item.id, "日程 id")?.to_string();
        let validated = db::validate_schedule_event_input(
            &sid,
            &item.title,
            &item.date,
            &item.start_time,
            &item.end_time,
            item.reminder_minutes,
        )
        .map_err(DispatchError::InvalidParams)?;
        let created_at = item.created_at.unwrap_or_default().trim().to_string();
        let updated_at = item.updated_at.unwrap_or_default().trim().to_string();
        records.push(db::ScheduleEventRecord {
            id: event_id,
            student_id: validated.student_id,
            title: validated.title,
            date: validated.date,
            start_time: validated.start_time,
            end_time: validated.end_time,
            location: item.location.unwrap_or_default().trim().to_string(),
            note: item.note.unwrap_or_default().trim().to_string(),
            color: item.color.unwrap_or_default().trim().to_string(),
            reminder_minutes: item.reminder_minutes,
            created_at: if created_at.is_empty() {
                now.clone()
            } else {
                created_at
            },
            updated_at: if updated_at.is_empty() {
                now.clone()
            } else {
                updated_at
            },
        });
    }
    let applied = db::replace_schedule_events_for_student(
        dispatcher.context().db_path(),
        &sid,
        &records,
        req.expected_revision.as_deref(),
    )
    .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    if !applied {
        return Ok(json!({
            "success": false,
            "conflict": true,
            "error": "本地日程已更新，请重试",
        }));
    }
    Ok(json!({
        "success": true,
        "replaced": records.len(),
    }))
}

fn build_ics_document(ts: &str, events: &[ScheduleExportEvent]) -> String {
    let mut ics = String::new();
    ics.push_str("BEGIN:VCALENDAR\r\n");
    ics.push_str("VERSION:2.0\r\n");
    ics.push_str("CALSCALE:GREGORIAN\r\n");
    ics.push_str("METHOD:PUBLISH\r\n");
    ics.push_str("X-WR-CALNAME:HBUT 课表\r\n");
    ics.push_str("X-WR-TIMEZONE:Asia/Shanghai\r\n");
    ics.push_str("PRODID:-//Mini-HBUT//Schedule Export//CN\r\n");
    ics.push_str("BEGIN:VTIMEZONE\r\n");
    ics.push_str("TZID:Asia/Shanghai\r\n");
    ics.push_str("X-LIC-LOCATION:Asia/Shanghai\r\n");
    ics.push_str("BEGIN:STANDARD\r\n");
    ics.push_str("DTSTART:19700101T000000\r\n");
    ics.push_str("TZOFFSETFROM:+0800\r\n");
    ics.push_str("TZOFFSETTO:+0800\r\n");
    ics.push_str("TZNAME:CST\r\n");
    ics.push_str("END:STANDARD\r\n");
    ics.push_str("END:VTIMEZONE\r\n");

    let dtstamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    for (idx, ev) in events.iter().enumerate() {
        let Some(start) = parse_ics_datetime(&ev.start) else {
            continue;
        };
        let Some(end) = parse_ics_datetime(&ev.end) else {
            continue;
        };
        let summary = escape_ics_text(&ev.summary);
        let desc = ev.description.as_deref().map(escape_ics_text);
        let location = ev.location.as_deref().map(escape_ics_text);
        let uid = format!("hbut-{ts}-{idx}@mini-hbut");

        ics.push_str("BEGIN:VEVENT\r\n");
        ics.push_str(&fold_ics_line(&format!("UID:{uid}")));
        ics.push_str(&fold_ics_line(&format!("DTSTAMP:{dtstamp}")));
        ics.push_str(&fold_ics_line(&format!(
            "DTSTART;TZID=Asia/Shanghai:{}",
            start.format("%Y%m%dT%H%M%S")
        )));
        ics.push_str(&fold_ics_line(&format!(
            "DTEND;TZID=Asia/Shanghai:{}",
            end.format("%Y%m%dT%H%M%S")
        )));
        ics.push_str(&fold_ics_line(&format!("SUMMARY:{summary}")));
        if let Some(desc) = desc {
            ics.push_str(&fold_ics_line(&format!("DESCRIPTION:{desc}")));
        }
        if let Some(location) = location {
            ics.push_str(&fold_ics_line(&format!("LOCATION:{location}")));
        }
        ics.push_str("END:VEVENT\r\n");
    }
    ics.push_str("END:VCALENDAR\r\n");
    ics
}

async fn handle_export_schedule_calendar(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: ScheduleExportArgs = parse_wrapped_args(args, &["req"], "导出课表日历")?;
    if req.events.is_empty() {
        return Err(DispatchError::InvalidParams(
            "没有可导出的课表数据".to_string(),
        ));
    }

    let ts = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let sid = sanitize_filename_part(req.student_id.as_deref().unwrap_or("student"));
    let semester = sanitize_filename_part(req.semester.as_deref().unwrap_or("semester"));
    let week = req.week.unwrap_or(0);
    let format = req
        .format
        .as_deref()
        .map(str::trim)
        .unwrap_or("ics")
        .to_ascii_lowercase();

    if format == "json" {
        let filename = format!("schedule_{sid}_{semester}_w{week}_{ts}.json");
        let content = serde_json::to_string_pretty(&req.events)
            .map_err(|err| DispatchError::RuntimeError(format!("序列化课表 JSON 失败: {err}")))?;
        return Ok(json!({
            "success": true,
            "format": "json",
            "filename": filename,
            "content": content,
            "content_base64": general_purpose::STANDARD.encode(content.as_bytes()),
            "count": req.events.len(),
            "provider": "local",
        }));
    }

    let filename = format!("schedule_{sid}_{semester}_w{week}_{ts}.ics");
    let ics = build_ics_document(&ts, &req.events);
    if req.local_only.unwrap_or(false) {
        return Ok(json!({
            "success": true,
            "format": "ics",
            "filename": filename,
            "content": ics,
            "content_base64": general_purpose::STANDARD.encode(ics.as_bytes()),
            "count": req.events.len(),
            "provider": "local",
        }));
    }

    let mut upload_endpoints = Vec::new();
    if let Some(ep) = req
        .upload_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        upload_endpoints.push(ep.to_string());
    }
    if let Some(rt) = dispatcher.temp_upload_endpoint() {
        if !upload_endpoints.contains(&rt) {
            upload_endpoints.push(rt);
        }
    }
    let default_ep = DEFAULT_TEMP_UPLOAD_ENDPOINT.to_string();
    if !upload_endpoints.contains(&default_ep) {
        upload_endpoints.push(default_ep);
    }

    let ttl = req.ttl_seconds.unwrap_or(24 * 3600).clamp(3600, 72 * 3600);
    let payload = json!({
        "filename": filename.clone(),
        "content_base64": general_purpose::STANDARD.encode(ics.as_bytes()),
        "content_type": "text/calendar; charset=utf-8",
        "ttl_seconds": ttl,
    });
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|err| DispatchError::RuntimeError(format!("创建上传客户端失败: {err}")))?;

    let mut last_err = String::new();
    let mut resp_body: Option<Value> = None;
    for ep in &upload_endpoints {
        match http.post(ep.as_str()).json(&payload).send().await {
            Ok(resp) => {
                let status = resp.status();
                match resp.json::<Value>().await {
                    Ok(body) => {
                        if status.is_success()
                            && body
                                .get("success")
                                .and_then(Value::as_bool)
                                .unwrap_or(false)
                        {
                            resp_body = Some(body);
                            break;
                        }
                        let msg = body
                            .get("error")
                            .and_then(Value::as_str)
                            .unwrap_or("上传服务返回失败");
                        last_err = format!("端点 {ep} 失败: {msg}");
                    }
                    Err(err) => last_err = format!("端点 {ep} 解析响应失败: {err}"),
                }
            }
            Err(err) => last_err = format!("端点 {ep} 请求失败: {err}"),
        }
    }

    let body = resp_body.ok_or_else(|| {
        DispatchError::RuntimeError(format!(
            "课表导出上传失败（已尝试 {} 个端点）: {last_err}",
            upload_endpoints.len()
        ))
    })?;
    let url = body
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| DispatchError::RuntimeError("上传成功但未返回链接".to_string()))?;
    let remote_filename = body
        .get("filename")
        .and_then(Value::as_str)
        .unwrap_or(&filename)
        .to_string();
    let expires_at = body
        .get("expires_at")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(json!({
        "success": true,
        "url": url,
        "filename": remote_filename,
        "count": req.events.len(),
        "expires_at": expires_at,
        "provider": "hf-temp-storage",
    }))
}
