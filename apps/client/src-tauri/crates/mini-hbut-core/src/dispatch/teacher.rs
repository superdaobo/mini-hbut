//! 教师端全量只读业务命令非 Tauri 分发处理（与 Tauri `transport/tauri/teacher.rs` 1:1 对齐）。

use serde::Deserialize;
use serde_json::Value;

use super::params::{map_app_error, parse_args};
use super::{CoreDispatcher, DispatchError};
use crate::application::TeacherService;

/// 教师端命令清单（25 条，与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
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
];

#[derive(Debug, Deserialize, Default)]
struct OptionalSemesterArgs {
    #[serde(default)]
    semester: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherNoticesArgs {
    #[serde(default)]
    page: Option<i64>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i64>,
    #[serde(default)]
    keyword: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherRosterArgs {
    #[serde(default)]
    bjid: Option<String>,
    #[serde(default)]
    page: Option<u32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<u32>,
    #[serde(default)]
    keyword: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherScheduleListsArgs {
    #[serde(default)]
    semester: Option<String>,
    #[serde(default)]
    keyword: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TeacherChaoxingCourseArgs {
    #[serde(alias = "courseId", alias = "course_id")]
    courseid: String,
    #[serde(alias = "clazzId", alias = "clazz_id", alias = "classId")]
    clazzid: String,
    cpi: String,
}

#[derive(Debug, Deserialize)]
struct TeacherChaoxingWebviewUrlArgs {
    target: String,
    #[serde(alias = "courseId", alias = "course_id")]
    courseid: String,
    #[serde(alias = "clazzId", alias = "clazz_id", alias = "classId")]
    clazzid: String,
    cpi: String,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherEntityScheduleArgs {
    #[serde(default, alias = "encodeId")]
    encode_id: Option<String>,
    #[serde(default)]
    semester: Option<String>,
    #[serde(default, alias = "campusId")]
    campus_id: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherRosterByClassArgs {
    #[serde(default)]
    jxbid: Option<String>,
    #[serde(default)]
    page: Option<u32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<u32>,
}

#[derive(Debug, Deserialize, Default)]
struct TeacherOneCodeTradesArgs {
    #[serde(default)]
    domain: Option<String>,
    #[serde(default, alias = "startDate")]
    start_date: Option<String>,
    #[serde(default, alias = "endDate")]
    end_date: Option<String>,
    #[serde(default, alias = "tradeType")]
    trade_type: Option<String>,
    #[serde(default, alias = "pageNo")]
    page_no: Option<i32>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i32>,
}

fn service(dispatcher: &CoreDispatcher) -> TeacherService {
    TeacherService::new(dispatcher.app_context())
}

/// 分发教师端命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "teacher_profile_fetch" => Some(
            service(dispatcher)
                .fetch_profile()
                .await
                .map_err(map_app_error),
        ),
        "teacher_teaching_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师教学任务")?;
                service(dispatcher)
                    .fetch_teaching(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_exams_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师监考与考试")?;
                service(dispatcher)
                    .fetch_exams(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_notices_fetch" => Some(
            async {
                let parsed: TeacherNoticesArgs = parse_args(args, "教师教务通知")?;
                service(dispatcher)
                    .fetch_notices(parsed.page, parsed.page_size, parsed.keyword)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_attendance_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师考勤统计")?;
                service(dispatcher)
                    .fetch_attendance(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_workload_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师工作量")?;
                service(dispatcher)
                    .fetch_workload(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_workflow_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师审批工作流")?;
                service(dispatcher)
                    .fetch_workflow(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_exam_affairs_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师考试事务")?;
                service(dispatcher)
                    .fetch_exam_affairs(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_credits_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师学分统计")?;
                service(dispatcher)
                    .fetch_credits(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_adjustment_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师调停补申请")?;
                service(dispatcher)
                    .fetch_adjustment(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_roster_fetch" => Some(
            async {
                let parsed: TeacherRosterArgs = parse_args(args, "教师学生名册")?;
                service(dispatcher)
                    .fetch_roster(parsed.bjid, parsed.page, parsed.page_size, parsed.keyword)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_grade_entry_fetch" => Some(
            async {
                let parsed: OptionalSemesterArgs = parse_args(args, "教师成绩录入进度")?;
                service(dispatcher)
                    .fetch_grade_entry(parsed.semester)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_schedule_lists_fetch" => Some(
            async {
                let parsed: TeacherScheduleListsArgs = parse_args(args, "教师班级/教室课表目录")?;
                service(dispatcher)
                    .fetch_schedule_lists(parsed.semester, parsed.keyword)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_portal_cards_fetch" => Some(
            service(dispatcher)
                .fetch_portal_cards()
                .await
                .map_err(map_app_error),
        ),
        "teacher_chaoxing_courses_fetch" => Some(
            service(dispatcher)
                .fetch_chaoxing_courses()
                .await
                .map_err(map_app_error),
        ),
        "teacher_chaoxing_analytics_fetch" => Some(
            async {
                let parsed: TeacherChaoxingCourseArgs = parse_args(args, "教师学习通学情")?;
                service(dispatcher)
                    .fetch_chaoxing_analytics(parsed.courseid, parsed.clazzid, parsed.cpi)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_chaoxing_scores_fetch" => Some(
            async {
                let parsed: TeacherChaoxingCourseArgs = parse_args(args, "教师学习通成绩")?;
                service(dispatcher)
                    .fetch_chaoxing_scores(parsed.courseid, parsed.clazzid, parsed.cpi)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_chaoxing_monitor_fetch" => Some(
            async {
                let parsed: TeacherChaoxingCourseArgs = parse_args(args, "教师学习通监控")?;
                service(dispatcher)
                    .fetch_chaoxing_monitor(parsed.courseid, parsed.clazzid, parsed.cpi)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_chaoxing_webview_url_fetch" => Some(
            async {
                let parsed: TeacherChaoxingWebviewUrlArgs =
                    parse_args(args, "教师学习通作业考试链接")?;
                service(dispatcher)
                    .fetch_chaoxing_webview_url(
                        parsed.target,
                        parsed.courseid,
                        parsed.clazzid,
                        parsed.cpi,
                    )
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_class_schedule_fetch" => Some(
            async {
                let parsed: TeacherEntityScheduleArgs = parse_args(args, "教师班级课表")?;
                service(dispatcher)
                    .fetch_class_schedule(parsed.encode_id, parsed.semester, parsed.campus_id)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_room_schedule_fetch" => Some(
            async {
                let parsed: TeacherEntityScheduleArgs = parse_args(args, "教师教室课表")?;
                service(dispatcher)
                    .fetch_room_schedule(parsed.encode_id, parsed.semester, parsed.campus_id)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_roster_by_class_fetch" => Some(
            async {
                let parsed: TeacherRosterByClassArgs = parse_args(args, "教师教学班学生名册")?;
                service(dispatcher)
                    .fetch_roster_by_class(parsed.jxbid, parsed.page, parsed.page_size)
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        "teacher_campus_code_fetch" => Some(
            service(dispatcher)
                .fetch_campus_code()
                .await
                .map_err(map_app_error),
        ),
        "teacher_one_code_overview_fetch" => Some(
            service(dispatcher)
                .fetch_one_code_overview()
                .await
                .map_err(map_app_error),
        ),
        "teacher_one_code_trades_fetch" => Some(
            async {
                let parsed: TeacherOneCodeTradesArgs = parse_args(args, "教师一码通流水")?;
                service(dispatcher)
                    .fetch_one_code_trades(
                        parsed.domain,
                        parsed.start_date,
                        parsed.end_date,
                        parsed.trade_type,
                        parsed.page_no,
                        parsed.page_size,
                    )
                    .await
                    .map_err(map_app_error)
            }
            .await,
        ),
        _ => None,
    }
}
