//! 学习通「作业 / 考试」跨课程聚合（P4-B，#1343）。
//!
//! ## 硬边界
//!
//! 本模块**只做查询提醒**：产出「有哪些作业/考试、何时截止/开考」的清单，
//! 绝不提供作答、提交、交卷、上传、代做入口。唯一的动作是「打开学习通官方页」。
//!
//! ## 数据来源（2026-11-20 真实账号实测，34 门课全量跑过）
//!
//! 学习通 PC 端的 `mooc2/work/list`、`exam-ans/.../exam-list` 都是**壳页面**
//! （返回「参数传递不正确 / 无权限的操作」，真实数据靠前端 XHR），因此这里不用它们，
//! 改用学情统计（stat2）里已经带齐「名称/截止/题数/完成率/直达 URL」的待办聚合：
//!
//! | 维度 | 作用 | 实测条目 |
//! |---|---|---|
//! | `behindTask` | 逾期未做任务（work/job/test） | 12 |
//! | `importWeekTask` | 本周重要任务（work/**exam**） | 22 |
//! | `work` | 课程维度作业计数（已完成/已布置） | 每课 1 条 |
//!
//! **考试（`eventType=exam`）只在 `importWeekTask` 里出现**，实测样本：
//! `{"eventType":"exam","name":"《教育学》测试二","endTimeStr":"2026-12-12 23:55",
//!   "url":"https://mooc1.chaoxing.com/exam/test/examcode/examnotes?examId=…"}`
//!
//! ## 成本控制
//!
//! 每门课 1 次 index（取 pEnc）+ 3 次维度请求 = 4 次；34 门课 ≈ 136 次。
//! 限制跨课程并发。单课程失败时仍展示其余结果，只有完整响应会替换上次快照。

use hbut_domain::semester::Semester;
use std::time::Duration;

use super::shared::{err_box, DynError, StaticPattern};
use crate::http_client::HbutClient;
use chrono::{Local, TimeZone};
use futures::stream::{self, StreamExt};
use serde_json::{json, Value};

/// 跨课程并发上限（#1434：控制移动端与桌面端内存峰值，避免 16 并发触发 OOM / Jetsam 强杀）。
#[cfg(any(target_os = "android", target_os = "ios"))]
const CONCURRENCY: usize = 4;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const CONCURRENCY: usize = 6;
/// 未匹配当前学期标签时的回退抓取课程上限，避免一次性拉取全部历史学期（34+ 门课）引发请求风暴。
const MAX_FALLBACK_COURSES: usize = 12;
/// 单次请求超时
const REQ_TIMEOUT: Duration = Duration::from_secs(15);
/// 浏览器 UA（stat2 对非常规 UA 会返回空壳）
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

/// 一门课的定位参数（跨课程聚合的最小单位）
#[derive(Debug, Clone)]
pub(crate) struct CourseRef {
    pub course_id: String,
    pub clazz_id: String,
    pub cpi: String,
    pub name: String,
    pub semester: String,
}

/// 一条待办任务（作业或考试）
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct TaskItem {
    /// 上游任务 id（同 id 不同课程需配合 course_id 去重）
    pub id: String,
    pub name: String,
    /// 课程名（用于列表副标题）
    pub course: String,
    pub course_id: String,
    pub clazz_id: String,
    pub cpi: String,
    /// 课程所属学期（`2026-2027-1`；用于列表按学期筛选/标注）
    pub semester: String,
    /// work / exam（本模块只产出这两类）
    pub event_type: String,
    /// 截止（或开考）时间戳（毫秒）；解析失败为 None
    pub deadline_ms: Option<i64>,
    /// 上游给的原始时间文案（`12-31 08:06` / `2026-12-12 23:55`）
    pub deadline_text: String,
    /// 题数（作业）
    pub question_num: Option<i64>,
    /// 班级完成率（作业）
    pub avg_finish_rate: Option<f64>,
    /// 官方页直达链接（**带 enc 票据，可能过期，调用方需现取**）
    #[serde(skip)]
    pub url: String,
    /// 是否已完成
    pub finished: bool,
}

/// 一次聚合的结果
#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct TaskBundle {
    pub items: Vec<TaskItem>,
    /// 各课程 `work.finishCount` 之和（已完成作业数）
    pub finished_work_total: i64,
    /// 失败的课程数（诊断用）
    pub failed_courses: usize,
}

fn label_semester(label: &str) -> Option<Semester> {
    static LABEL: StaticPattern = StaticPattern::new(
        r"^\s*([0-9]{4})\s*[-–—]\s*([0-9]{4})\s*(?:学年)?\s*-?\s*第?\s*([一二12])\s*(?:学期)?\s*$",
    );
    let cap = LABEL.get()?.captures(label)?;
    let start = cap.get(1)?.as_str().parse().ok()?;
    let end = cap.get(2)?.as_str().parse().ok()?;
    let term = match cap.get(3)?.as_str() {
        "一" | "1" => 1,
        "二" | "2" => 2,
        _ => return None,
    };
    Semester::from_parts(start, end, term)
}

/// 显式学期精确匹配，默认合并同一学期的不同写法以及未归类课程。
fn courses_at(
    courses: &[CourseRef],
    requested: Option<&str>,
    today: chrono::NaiveDate,
) -> Vec<CourseRef> {
    if let Some(wanted) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        return courses
            .iter()
            .filter(|c| c.semester.trim() == wanted)
            .cloned()
            .collect();
    }
    let current = Semester::on(today);
    let mut selected = Vec::new();
    let mut has_current = false;
    for course in courses {
        let label = course.semester.trim();
        let matches = label == "本学期" || label_semester(label) == Some(current);
        has_current |= matches;
        if matches || label.is_empty() || label.contains("未分学期") {
            selected.push(course);
        }
    }
    // 找不到本学期时仍限制回退范围，避免为全部历史课程逐一发请求。
    if !has_current {
        return courses.iter().take(MAX_FALLBACK_COURSES).cloned().collect();
    }
    selected.into_iter().cloned().collect()
}

pub(crate) fn default_courses(courses: &[CourseRef], semester: Option<&str>) -> Vec<CourseRef> {
    courses_at(courses, semester, Local::now().date_naive())
}

/// 从 `chaoxing_fetch_courses` 的响应里取课程列表（保持上游顺序）
pub(crate) fn parse_courses(payload: &Value, semester: Option<&str>) -> Vec<CourseRef> {
    let Some(list) = payload.get("courses").and_then(Value::as_array) else {
        return Vec::new();
    };
    let wanted = semester.map(str::trim).filter(|s| !s.is_empty());
    list.iter()
        .filter_map(|course| {
            let course_id = course.get("course_id").and_then(Value::as_str)?.to_string();
            let clazz_id = course.get("clazz_id").and_then(Value::as_str)?.to_string();
            let name = course
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("未知课程")
                .to_string();
            let cpi = course
                .get("cpi")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let semester = course
                .get("semester")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            if course_id.is_empty() || clazz_id.is_empty() {
                return None;
            }
            if let Some(wanted) = wanted {
                if semester != wanted {
                    return None;
                }
            }
            Some(CourseRef {
                course_id,
                clazz_id,
                cpi,
                name,
                semester,
            })
        })
        .collect()
}

/// 毫秒时间戳 → `MM-DD HH:mm`（同年省略年，与列表展示一致）
fn format_deadline(ms: i64) -> String {
    match Local.timestamp_millis_opt(ms).single() {
        Some(dt) => dt.format("%m-%d %H:%M").to_string(),
        None => String::new(),
    }
}

fn value_to_i64(value: Option<&Value>) -> Option<i64> {
    let value = value?;
    if let Some(n) = value.as_i64() {
        return Some(n);
    }
    if let Some(n) = value.as_f64() {
        return Some(n as i64);
    }
    value.as_str().and_then(|s| s.trim().parse::<i64>().ok())
}

fn value_to_f64(value: Option<&Value>) -> Option<f64> {
    let value = value?;
    if let Some(n) = value.as_f64() {
        return Some(n);
    }
    value.as_str().and_then(|s| s.trim().parse::<f64>().ok())
}

fn value_to_string(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// 把一条上游任务转成统一的 [`TaskItem`]。
///
/// 上游结构按 `eventType` 分化（实测）：
/// - `behindTask`：`{id,name,endDate,endTime,questionNum,avgFinishRate,url,eventType}`
/// - `importWeekTask`：`{id,name,beginTime,endTime,endTimeStr,isFinish,url,eventType}`
fn normalize_task(item: &Value, course: &CourseRef) -> Option<TaskItem> {
    let event_type = item
        .get("eventType")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if event_type != "work" && event_type != "exam" {
        return None;
    }
    // 已完成的不进「待做」清单
    let finished = item.get("isFinish");
    if finished.and_then(Value::as_bool) == Some(true)
        || value_to_i64(finished) == Some(1)
        || finished
            .and_then(Value::as_str)
            .is_some_and(|value| value.trim().eq_ignore_ascii_case("true"))
    {
        return None;
    }
    let name = item
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if name.is_empty() {
        return None;
    }
    let id = value_to_string(item.get("id"));
    // 实测：上游对「无截止时间」的任务给 `endTime: 0` + `endDate: "--"`，
    // 直接当时间戳会排到列表最前面（并污染「最近截止」），这里统一归一成「无」。
    let deadline_ms = value_to_i64(item.get("endTime")).filter(|ms| *ms > 0);
    let deadline_text = item
        .get("endDate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty() && *text != "--" && *text != "-")
        .map(str::to_string)
        .or_else(|| {
            item.get("endTimeStr")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|text| !text.is_empty() && *text != "--" && *text != "-")
                .map(str::to_string)
        })
        .or_else(|| deadline_ms.map(format_deadline))
        .unwrap_or_default();
    Some(TaskItem {
        id: if id.is_empty() {
            format!("{}-{}", course.course_id, name)
        } else {
            id
        },
        name,
        course: course.name.clone(),
        course_id: course.course_id.clone(),
        clazz_id: course.clazz_id.clone(),
        cpi: course.cpi.clone(),
        semester: course.semester.clone(),
        event_type,
        deadline_ms,
        deadline_text,
        question_num: value_to_i64(item.get("questionNum")),
        avg_finish_rate: value_to_f64(item.get("avgFinishRate")),
        url: item
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        finished: false,
    })
}

async fn task_dimension(
    client: &HbutClient,
    course: &CourseRef,
    enc: &super::chaoxing_study::StudyEnc,
    dimension: &str,
) -> Option<Value> {
    client
        .client
        .get(format!(
            "https://stat2-ans.chaoxing.com/stat2/study-data/{dimension}"
        ))
        .query(&[
            ("clazzid", course.clazz_id.as_str()),
            ("courseid", course.course_id.as_str()),
            ("cpi", course.cpi.as_str()),
            ("ut", "s"),
            ("pEnc", enc.penc.as_str()),
        ])
        .header("Referer", &enc.index_url)
        .header("User-Agent", UA)
        .timeout(REQ_TIMEOUT)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json::<Value>()
        .await
        .ok()
}

fn task_rows(response: &Value) -> Option<&[Value]> {
    let data = response.get("data")?;
    data.as_array()
        .or_else(|| data.get("resultList")?.as_array())
        .map(Vec::as_slice)
}

/// 点击直达链接只查待办，不必再请求整门课的完成统计。
async fn collect_course(
    client: &HbutClient,
    course: &CourseRef,
    include_counts: bool,
) -> (Vec<TaskItem>, i64, bool) {
    let enc = match super::chaoxing_study::fetch_study_enc(
        client,
        &course.course_id,
        &course.clazz_id,
        &course.cpi,
    )
    .await
    {
        Ok(enc) => enc,
        Err(_) => return (Vec::new(), 0, true),
    };
    let mut items = Vec::new();
    let mut failed = false;
    for dimension in ["behindTask", "importWeekTask"] {
        let response = task_dimension(client, course, &enc, dimension).await;
        let Some(rows) = response.as_ref().and_then(task_rows) else {
            failed = true;
            continue;
        };
        items.extend(rows.iter().filter_map(|row| normalize_task(row, course)));
    }
    let finished = if include_counts {
        let response = task_dimension(client, course, &enc, "work").await;
        value_to_i64(
            response
                .as_ref()
                .and_then(|v| v.pointer("/data/finishCount")),
        )
        .filter(|count| *count >= 0)
    } else {
        Some(0)
    };
    (
        items,
        finished.unwrap_or_default(),
        failed || finished.is_none(),
    )
}

/// 每次刷新只做一轮有界并发遍历，两栏使用同一批结果。
pub(crate) async fn collect_pending_tasks(
    client: &HbutClient,
    courses: &[CourseRef],
) -> TaskBundle {
    let results: Vec<(Vec<TaskItem>, i64, bool)> = stream::iter(courses.iter().cloned())
        .map(|course| async move { collect_course(client, &course, true).await })
        .buffer_unordered(CONCURRENCY)
        .collect()
        .await;

    let mut items = Vec::new();
    let mut finished_work_total = 0i64;
    let mut failed_courses = 0usize;
    for (course_items, finished, failed) in results {
        if failed {
            failed_courses += 1;
        }
        finished_work_total = finished_work_total.saturating_add(finished);
        items.extend(course_items);
    }

    // 同一任务可同时出现在逾期和本周清单。不同班级的同号任务仍要保留。
    let mut seen = std::collections::HashSet::new();
    items.retain(|item| {
        seen.insert((
            item.course_id.clone(),
            item.clazz_id.clone(),
            item.cpi.clone(),
            item.event_type.clone(),
            item.id.clone(),
        ))
    });
    // 按截止时间升序；没有截止时间的排最后
    items.sort_by(|a, b| match (a.deadline_ms, b.deadline_ms) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.name.cmp(&b.name),
    });

    TaskBundle {
        items,
        finished_work_total,
        failed_courses,
    }
}

/// 待办统计（按类型分别计数；`now_ms` 用于判定逾期）
pub(crate) fn summarize(items: &[TaskItem], finished_work_total: i64) -> Value {
    let now_ms = Local::now().timestamp_millis();
    let work_total = items.iter().filter(|i| i.event_type == "work").count();
    let exam_total = items.iter().filter(|i| i.event_type == "exam").count();
    let overdue = items
        .iter()
        .filter(|i| i.deadline_ms.map(|ms| ms < now_ms).unwrap_or(false))
        .count();
    let soon = items
        .iter()
        .filter(|i| {
            i.deadline_ms
                .map(|ms| ms >= now_ms && ms - now_ms <= 3 * 24 * 3600 * 1000)
                .unwrap_or(false)
        })
        .count();
    json!({
        "pending_work": work_total,
        "pending_exam": exam_total,
        "overdue": overdue,
        "due_within_3d": soon,
        "finished_work": finished_work_total,
    })
}

/// 保持学期过滤和默认范围与课程中心一致，不依赖传输层锁或触发额外网络调用。
pub(crate) fn prepare_task_courses(
    payload: &Value,
    semester: Option<&str>,
) -> Result<Vec<CourseRef>, DynError> {
    if payload
        .pointer("/platform_status/connected")
        .and_then(Value::as_bool)
        == Some(false)
    {
        return Err(err_box("学习通会话未就绪，请重新加载课程"));
    }
    Ok(default_courses(&parse_courses(payload, None), semester))
}

/// 单课程待办（供「点击时实时取 URL」使用：enc 票据会过期，不能缓存）。
pub(crate) async fn resolve_course_task(
    client: &HbutClient,
    course: &CourseRef,
    task_id: &str,
    event_type: &str,
) -> Result<Option<TaskItem>, DynError> {
    let (items, _, failed) = collect_course(client, course, false).await;
    if failed && items.is_empty() {
        return Err(err_box("学习通待办接口暂时不可用，请稍后重试"));
    }
    Ok(items
        .into_iter()
        .find(|item| item.id == task_id && item.event_type == event_type))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn course() -> CourseRef {
        CourseRef {
            course_id: "100".into(),
            clazz_id: "200".into(),
            cpi: "300".into(),
            name: "工程力学".into(),
            semester: "2026-2027-1".into(),
        }
    }

    #[test]
    fn parses_courses_and_filters_semester() {
        let payload = json!({
            "courses": [
                {"course_id": "1", "clazz_id": "2", "cpi": "3", "name": "A", "semester": "2026-2027-1"},
                {"course_id": "4", "clazz_id": "5", "cpi": "6", "name": "B", "semester": "2025-2026-2"},
                {"course_id": "", "clazz_id": "9", "name": "坏数据"}
            ]
        });
        let all = parse_courses(&payload, None);
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].course_id, "1");
        let current = parse_courses(&payload, Some("2025-2026-2"));
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].name, "B");
    }

    #[test]
    fn picks_current_semester() {
        let first = Semester::from_parts(2026, 2027, 1);
        for label in [
            "2026-2027第一学期",
            "2026-2027 学年第一学期",
            "2026-2027-1",
            "2026-2027 第一学期",
        ] {
            assert_eq!(label_semester(label), first);
        }
        assert_eq!(
            label_semester("2026-2027第二学期"),
            Semester::from_parts(2026, 2027, 2)
        );
        for invalid in ["2026-2028第一学期", "2026-2027-12", "2026-2027-3", ""] {
            assert_eq!(label_semester(invalid), None);
        }
    }

    #[test]
    fn defaults_to_current_semester_plus_unassigned() {
        let mk = |semester: &str| CourseRef {
            course_id: "1".into(),
            clazz_id: "2".into(),
            cpi: "3".into(),
            name: "x".into(),
            semester: semester.into(),
        };
        let courses = vec![
            mk("2026-2027第一学期"),
            mk("2026-2027 第一学期"),
            mk("2026-2027-1"),
            mk("2026-2027第二学期"),
            mk("2025-2026第二学期"),
            mk("未分学期"),
            mk(""),
        ];
        let date = |m, d| chrono::NaiveDate::from_ymd_opt(2027, m, d).unwrap();
        let explicit = courses_at(&courses, Some("2026-2027第一学期"), date(2, 15));
        assert_eq!(explicit.len(), 1);
        let winter = courses_at(&courses, None, date(2, 14));
        assert_eq!(winter.len(), 5);
        assert!(winter.iter().all(|c| !c.semester.contains("第二学期")));
        let spring = courses_at(&courses, None, date(2, 15));
        assert_eq!(spring.len(), 3);
        assert_eq!(spring[0].semester, "2026-2027第二学期");
    }

    #[test]
    fn unmatched_semester_fallback_is_capped_to_prevent_request_storm() {
        // #1434：未匹配到当前学期标签时，回退抓取必须受限于 MAX_FALLBACK_COURSES，不能拉爆 34+ 门历史课
        let courses: Vec<CourseRef> = (0..34)
            .map(|i| CourseRef {
                course_id: format!("c-{i}"),
                clazz_id: format!("z-{i}"),
                cpi: "1".into(),
                name: format!("历史课程 {i}"),
                semester: "2020-2021第一学期".into(),
            })
            .collect();
        let fallback = courses_at(
            &courses,
            None,
            chrono::NaiveDate::from_ymd_opt(2027, 4, 1).unwrap(),
        );
        assert_eq!(fallback.len(), MAX_FALLBACK_COURSES);
        assert!(CONCURRENCY <= 6);
    }

    #[test]
    fn normalizes_work_item_from_behind_task() {
        let raw = json!({
            "name": "新建作业20261020075320",
            "endDate": "12-31 08:06",
            "endTime": 1798675560000i64,
            "questionNum": 1,
            "avgFinishRate": 82.17,
            "eventType": "work",
            "id": 57227407,
            "url": "https://mooc1.chaoxing.com/mooc2/work/task?enc=abc"
        });
        let item = normalize_task(&raw, &course()).expect("应解析成功");
        assert_eq!(item.event_type, "work");
        assert_eq!(item.name, "新建作业20261020075320");
        assert_eq!(item.id, "57227407");
        assert_eq!(item.deadline_text, "12-31 08:06");
        assert_eq!(item.question_num, Some(1));
        assert_eq!(item.avg_finish_rate, Some(82.17));
        assert!(item.url.contains("enc=abc"));
        assert_eq!(item.course, "工程力学");
    }

    #[test]
    fn normalizes_exam_item_from_import_week_task() {
        let raw = json!({
            "beginTime": 1794700800000i64,
            "endTime": 1797090945000i64,
            "endTimeStr": "2026-12-12 23:55",
            "eventType": "exam",
            "id": 11214243,
            "isFinish": false,
            "name": "《教育学》测试二",
            "url": "https://mooc1.chaoxing.com/exam/test/examcode/examnotes?examId=11214243"
        });
        let item = normalize_task(&raw, &course()).expect("应解析成功");
        assert_eq!(item.event_type, "exam");
        assert_eq!(item.deadline_text, "2026-12-12 23:55");
        assert_eq!(item.deadline_ms, Some(1797090945000));
        assert!(item.url.contains("examnotes"));
    }

    #[test]
    fn treats_dash_and_zero_deadline_as_missing() {
        // 实测：无截止时间的任务上游给 endTime=0 + endDate="--"
        let raw = json!({
            "name": "百日在线锦囊（5）切磋琢磨",
            "endDate": "--",
            "endTime": 0,
            "eventType": "work",
            "id": 1
        });
        let item = normalize_task(&raw, &course()).expect("应解析成功");
        assert_eq!(item.deadline_ms, None);
        assert_eq!(item.deadline_text, "");
    }

    #[test]
    fn empty_task_rows_are_distinct_from_unavailable_or_invalid_responses() {
        assert_eq!(task_rows(&json!({"data": []})), Some([].as_slice()));
        assert_eq!(
            task_rows(&json!({"data": {"resultList": []}})),
            Some([].as_slice())
        );
        assert!(task_rows(&json!({"data": null})).is_none());
        assert!(task_rows(&json!({"error": "session"})).is_none());
    }

    #[test]
    fn drops_finished_and_irrelevant_types() {
        for flag in [json!(true), json!(1), json!("1"), json!("true")] {
            let finished = json!({"name": "x", "eventType": "work", "isFinish": flag});
            assert!(normalize_task(&finished, &course()).is_none());
        }
        for other in ["job", "test", "topic", ""] {
            let raw = json!({"name": "x", "eventType": other});
            assert!(
                normalize_task(&raw, &course()).is_none(),
                "{other} 不应进作业/考试清单"
            );
        }
        let nameless = json!({"eventType": "work"});
        assert!(normalize_task(&nameless, &course()).is_none());
    }

    #[test]
    fn summarizes_counts_and_overdue() {
        let now = Local::now().timestamp_millis();
        let items = vec![
            TaskItem {
                id: "1".into(),
                name: "逾期作业".into(),
                course: "A".into(),
                course_id: "1".into(),
                clazz_id: "2".into(),
                cpi: "3".into(),
                semester: "2026-2027-1".into(),
                event_type: "work".into(),
                deadline_ms: Some(now - 86_400_000),
                deadline_text: "".into(),
                question_num: None,
                avg_finish_rate: None,
                url: String::new(),
                finished: false,
            },
            TaskItem {
                id: "2".into(),
                name: "临近作业".into(),
                course: "A".into(),
                course_id: "1".into(),
                clazz_id: "2".into(),
                cpi: "3".into(),
                semester: "2026-2027-1".into(),
                event_type: "work".into(),
                deadline_ms: Some(now + 86_400_000),
                deadline_text: "".into(),
                question_num: None,
                avg_finish_rate: None,
                url: String::new(),
                finished: false,
            },
            TaskItem {
                id: "3".into(),
                name: "考试".into(),
                course: "A".into(),
                course_id: "1".into(),
                clazz_id: "2".into(),
                cpi: "3".into(),
                semester: "2026-2027-1".into(),
                event_type: "exam".into(),
                deadline_ms: Some(now + 10 * 86_400_000),
                deadline_text: "".into(),
                question_num: None,
                avg_finish_rate: None,
                url: String::new(),
                finished: false,
            },
        ];
        let stats = summarize(&items, 7);
        assert_eq!(stats["pending_work"], 2);
        assert_eq!(stats["pending_exam"], 1);
        assert_eq!(stats["overdue"], 1);
        assert_eq!(stats["due_within_3d"], 1);
        assert_eq!(stats["finished_work"], 7);
    }
}
