//! 课程中心一次聚合，同时提供作业和考试清单（#1343、#1434）。
//! 旧命令保留单栏响应。只记录一份完整快照，避免不同学期持续占用磁盘。

use std::path::Path;

use chrono::Utc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::chaoxing_work::{collect_pending_tasks, summarize, CourseRef, TaskBundle, TaskItem};
use super::shared::{err_box, now_sync_time, DynError, CACHE_CHAOXING_TASKS};
use crate::http_client::HbutClient;

const REFRESH_AFTER_SECONDS: i64 = 600;

pub(crate) enum TaskView {
    Both,
    Works,
    Exams,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Snapshot {
    signature: String,
    at_ms: i64,
    tasks: TaskBundle,
}

pub(crate) struct TaskBatch {
    snapshot: Snapshot,
    courses: usize,
    cached_age: Option<i64>,
    sync_time: String,
}

fn signature(owner: &str, courses: &[CourseRef]) -> String {
    let mut ordered: Vec<_> = courses
        .iter()
        .map(|course| {
            [
                course.course_id.as_str(),
                course.clazz_id.as_str(),
                course.cpi.as_str(),
                course.semester.as_str(),
                course.name.as_str(),
            ]
        })
        .collect();
    ordered.sort_unstable();
    let mut digest = Sha256::new();
    for field in std::iter::once(owner).chain(ordered.into_iter().flatten()) {
        digest.update((field.len() as u64).to_be_bytes());
        digest.update(field.as_bytes());
    }
    format!("{:x}", digest.finalize())
}

impl Snapshot {
    fn decode(data: Value, expected: &str, now: i64) -> Option<(Self, i64)> {
        let snapshot: Self = serde_json::from_value(data).ok()?;
        if snapshot.signature != expected
            || snapshot.at_ms <= 0
            || snapshot.at_ms > now
            || snapshot.tasks.failed_courses > 0
            || snapshot.tasks.finished_work_total < 0
            || snapshot
                .tasks
                .items
                .iter()
                .any(|task| task.finished || !matches!(task.event_type.as_str(), "work" | "exam"))
        {
            return None;
        }
        let age = (now - snapshot.at_ms) / 1000;
        Some((snapshot, age))
    }
}

impl TaskBatch {
    pub(crate) async fn load(
        client: &HbutClient,
        db_path: &Path,
        courses: &[CourseRef],
        force: bool,
    ) -> Result<Self, DynError> {
        let owner = client
            .active_account_id()
            .ok_or_else(|| err_box("请先登录"))?;
        let signature = signature(owner, courses);
        if !force && !courses.is_empty() {
            if let Some((data, sync_time)) =
                crate::db::get_cache(db_path, CACHE_CHAOXING_TASKS, owner)
                    .ok()
                    .flatten()
            {
                if let Some((snapshot, age)) =
                    Snapshot::decode(data, &signature, Utc::now().timestamp_millis())
                {
                    return Ok(Self {
                        snapshot,
                        courses: courses.len(),
                        cached_age: Some(age),
                        sync_time,
                    });
                }
            }
        }
        let tasks = collect_pending_tasks(client, courses).await;
        if tasks.failed_courses > 0
            && tasks.failed_courses == courses.len()
            && tasks.items.is_empty()
        {
            return Err(err_box("学习通暂无可用的待办数据，请稍后重试"));
        }
        Ok(Self {
            snapshot: Snapshot {
                signature,
                at_ms: Utc::now().timestamp_millis(),
                tasks,
            },
            courses: courses.len(),
            cached_age: None,
            sync_time: now_sync_time(),
        })
    }

    // 在持有当前会话读锁、复核账号后调用。失败或不完整的刷新不得覆盖已知的完整数据。
    pub(crate) fn persist(&self, db_path: &Path, owner: &str) {
        if self.cached_age.is_some() || self.courses == 0 || self.snapshot.tasks.failed_courses > 0
        {
            return;
        }
        if let Ok(data) = serde_json::to_value(&self.snapshot) {
            if crate::db::save_cache(db_path, CACHE_CHAOXING_TASKS, owner, &data).is_err() {
                crate::hbut_session_log!("ChaoxingTasks", "待办快照未能写入本地缓存");
            }
        }
    }

    pub(crate) fn into_response(self, view: TaskView, semester: Option<&str>) -> Value {
        let TaskBundle {
            items,
            finished_work_total,
            failed_courses,
        } = self.snapshot.tasks;
        let (works, exams): (Vec<_>, Vec<_>) = items
            .into_iter()
            .partition(|task| task.event_type == "work");
        let section = |items: &[TaskItem], finished: i64, notice: &str| {
            let nearest = items.iter().find(|item| item.deadline_ms.is_some() || !item.deadline_text.is_empty())
                .map(|item| json!({
                    "name": item.name, "course": item.course, "deadline_text": item.deadline_text,
                }));
            json!({
                "success": true,
                "items": items,
                "stats": summarize(items, finished),
                "nearest": nearest,
                "courses": self.courses,
                "failed_courses": failed_courses,
                "cached": self.cached_age.is_some(),
                "cache_age_seconds": self.cached_age.unwrap_or_default(),
                "cache_stale": self.cached_age.is_some_and(|age| age >= REFRESH_AFTER_SECONDS),
                "semester": semester.unwrap_or(""),
                "sync_time": self.sync_time,
                "notice": notice,
            })
        };
        let work_list = || {
            section(
                &works,
                finished_work_total,
                "本页仅显示作业清单，作答请到学习通官方页",
            )
        };
        let exam_list = || section(&exams, 0, "本页仅显示考试安排，考试请到学习通官方页");
        match view {
            TaskView::Works => work_list(),
            TaskView::Exams => exam_list(),
            TaskView::Both => {
                let mut response = json!({ "success": true });
                response["works"] = work_list();
                response["exams"] = exam_list();
                response
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn course(cpi: &str) -> CourseRef {
        CourseRef {
            course_id: "same".into(),
            clazz_id: "shared".into(),
            cpi: cpi.into(),
            name: "课程".into(),
            semester: "2026-2027-1".into(),
        }
    }

    fn batch(cached_age: Option<i64>) -> TaskBatch {
        let items = ["work", "exam"]
            .into_iter()
            .map(|kind| TaskItem {
                id: "1".into(),
                name: kind.into(),
                course: "课程".into(),
                course_id: "same".into(),
                clazz_id: "shared".into(),
                cpi: "1".into(),
                semester: "2026-2027-1".into(),
                event_type: kind.into(),
                deadline_ms: Some(1_000),
                deadline_text: "日期".into(),
                question_num: None,
                avg_finish_rate: None,
                url: "https://example.invalid/?enc=one-time".into(),
                finished: false,
            })
            .collect();
        TaskBatch {
            courses: 1,
            cached_age,
            sync_time: "date".into(),
            snapshot: Snapshot {
                signature: signature("a", &[course("1")]),
                at_ms: 100_000,
                tasks: TaskBundle {
                    items,
                    finished_work_total: 7,
                    failed_courses: 0,
                },
            },
        }
    }

    #[test]
    fn identical_classes_do_not_share_another_owner_or_enrollment() {
        let a = signature("a", &[course("1"), course("2")]);
        assert_eq!(a, signature("a", &[course("2"), course("1")]));
        assert_ne!(a, signature("b", &[course("1"), course("2")]));
        assert_ne!(a, signature("a", &[course("1"), course("3")]));
        assert_ne!(
            signature("a:", &[course("1")]),
            signature("a", &[course(":1")])
        );
    }

    #[test]
    fn one_aggregation_preserves_both_legacy_schemas_without_access_urls() {
        let value = batch(Some(600)).into_response(TaskView::Both, None);
        assert_eq!(
            value["works"],
            batch(Some(600)).into_response(TaskView::Works, None)
        );
        assert_eq!(
            value["exams"],
            batch(Some(600)).into_response(TaskView::Exams, None)
        );
        assert_eq!(value["works"]["stats"]["finished_work"], 7);
        assert_eq!(value["exams"]["stats"]["finished_work"], 0);
        assert_eq!(value["exams"]["stats"]["pending_exam"], 1);
        assert_eq!(value["works"]["stats"]["pending_work"], 1);
        assert_eq!(value["works"]["cache_stale"], true);
        assert_eq!(value["exams"]["cache_age_seconds"], 600);
        assert!(!value.to_string().contains("one-time"));
    }

    #[test]
    fn snapshots_exclude_links_and_reject_invalid_partial_or_future_data() {
        let data = serde_json::to_value(batch(None).snapshot).unwrap();
        assert!(!data.to_string().contains("one-time"));
        let key = signature("a", &[course("1")]);
        let (snapshot, age) = Snapshot::decode(data.clone(), &key, 105_999).unwrap();
        assert_eq!(age, 5);
        assert_eq!(snapshot.tasks.items.len(), 2);
        assert!(snapshot.tasks.items[0].url.is_empty());
        assert!(Snapshot::decode(data.clone(), "other", 105_999).is_none());
        assert!(Snapshot::decode(data.clone(), &key, 1).is_none());
        let mut incomplete = data.clone();
        incomplete["tasks"]["failed_courses"] = json!(1);
        assert!(Snapshot::decode(incomplete, &key, 105_999).is_none());
        let mut invalid = data;
        invalid["tasks"]["items"][0] = Value::Null;
        assert!(Snapshot::decode(invalid, &key, 105_999).is_none());
    }
}
