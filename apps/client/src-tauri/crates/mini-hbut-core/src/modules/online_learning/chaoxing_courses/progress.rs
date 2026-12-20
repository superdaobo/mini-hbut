//! 进度是可选信息。移动端最多同时读两门，保持课程顺序，部分失败不抹去课程。

use std::{future::Future, path::Path, time::Duration};

use chrono::{DateTime, Utc};
use futures::{stream, StreamExt};
use serde_json::{json, Value};
use tokio::time::{timeout_at, Instant};

use crate::http_client::HbutClient;
use crate::modules::online_learning::{
    chaoxing_outline::fetch_chaoxing_course_progress_fast,
    shared::{cache_key, CACHE_CHAOXING_PROGRESS},
};

const CONCURRENCY: usize = if cfg!(any(target_os = "android", target_os = "ios")) {
    2
} else {
    3
};
const BATCH_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_AGE_SECONDS: i64 = 30 * 60;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Chapters {
    total: u64,
    completed: u64,
}

impl Chapters {
    // 列表按章节计数，详情按任务点计数。旧缓存只有任务点数时不能把两种计量单位相加。
    fn exact(course: &Value, data: &Value, time: &str, now: i64) -> Option<Self> {
        let at = DateTime::parse_from_rfc3339(time).ok()?.timestamp();
        if !(0..=MAX_AGE_SECONDS).contains(&now.saturating_sub(at))
            || data["progress_partial"] != false
            || ["course_id", "clazz_id", "cpi"]
                .iter()
                .any(|key| data[*key].as_str() != course[*key].as_str())
            || data["cpi"].as_str().is_none()
        {
            return None;
        }
        let total = data["total_nodes"].as_u64()?;
        let completed = data["completed_nodes"].as_u64()?;
        (completed <= total).then_some(Self { total, completed })
    }

    fn cached(path: &Path, owner: &str, course: &Value) -> Option<Self> {
        let cid = course["course_id"].as_str()?;
        let class = course["clazz_id"].as_str()?;
        let key = cache_key(owner, &format!("progress:{cid}:{class}"));
        let (data, time) = crate::db::get_cache(path, CACHE_CHAOXING_PROGRESS, &key).ok()??;
        Self::exact(course, &data, &time, Utc::now().timestamp())
    }

    async fn read(client: &HbutClient, course: &Value, deadline: Instant) -> Option<Self> {
        let cid = course["course_id"].as_str()?.trim();
        let class = course["clazz_id"].as_str()?.trim();
        if cid.is_empty() || class.is_empty() || Instant::now() >= deadline {
            return None;
        }
        let request = fetch_chaoxing_course_progress_fast(
            client,
            cid,
            class,
            course["cpi"].as_str().unwrap_or_default().trim(),
            course["course_url"].as_str(),
        );
        // 快速估算只随列表保存，不能覆盖详情中逐任务点核验的快照。
        let data = timeout_at(deadline, request).await.ok()?.ok()?;
        let total = data["total_count"].as_u64()?;
        let completed = data["completed_count"].as_u64()?;
        (completed <= total).then_some(Self { total, completed })
    }
}

fn apply(course: &mut Value, chapters: Option<Chapters>, teacher: bool) -> u64 {
    let Some(row) = course.as_object_mut() else {
        return 0;
    };
    let Chapters { total, completed } = chapters.unwrap_or(Chapters {
        total: 0,
        completed: 0,
    });
    let percent = if total > 0 {
        completed as f64 * 100.0 / total as f64
    } else {
        0.0
    };
    let text = if teacher {
        "教师视角课程，暂不统计学习进度".to_string()
    } else if chapters.is_none() {
        "章节进度待确认".to_string()
    } else {
        format!("已完成 {completed} / {total}")
    };
    let pending = total.saturating_sub(completed);
    row.insert(
        "progress_partial".into(),
        json!(!teacher && chapters.is_none()),
    );
    row.insert("progress_text".into(), json!(text));
    row.insert("progress_rate".into(), json!(percent));
    row.insert("progress_percent".into(), json!(percent));
    row.insert("pending_count".into(), json!(pending));
    row.insert("completed_count".into(), json!(completed));
    row.insert("total_count".into(), json!(total));
    row.insert(
        "auto_supported".into(),
        json!(!teacher && (total > 0 || chapters.is_none())),
    );
    pending
}

async fn collect<F, Fut>(courses: Vec<Value>, read: F) -> (Vec<Value>, u64, bool)
where
    F: Fn(Value) -> Fut,
    Fut: Future<Output = (Value, Option<Chapters>)>,
{
    let mut rows = Vec::with_capacity(courses.len());
    let mut pending = 0u64;
    let mut partial = false;
    let mut stream = stream::iter(courses)
        .map(|course| {
            let teacher = course["role_type"] == 1;
            let read = &read;
            async move {
                let (mut course, result) = if teacher {
                    (course, None)
                } else {
                    read(course).await
                };
                let n = apply(&mut course, result, teacher);
                (course, n, !teacher && result.is_none())
            }
        })
        .buffered(CONCURRENCY);
    while let Some((row, count, incomplete)) = stream.next().await {
        pending = pending.saturating_add(count);
        partial |= incomplete;
        rows.push(row);
    }
    (rows, pending, partial)
}

pub(super) async fn enrich(
    client: &HbutClient,
    path: &Path,
    owner: &str,
    courses: Vec<Value>,
    force: bool,
) -> (Vec<Value>, u64, bool) {
    let deadline = Instant::now() + BATCH_TIMEOUT;
    collect(courses, |course| async move {
        let cached = if force {
            None
        } else {
            Chapters::cached(path, owner, &course)
        };
        let result = match cached {
            Some(data) => Some(data),
            None => Chapters::read(client, &course, deadline).await,
        };
        (course, result)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[tokio::test]
    async fn keeps_order_bounds_concurrency_and_distinguishes_skips_from_errors() {
        let inflight = Cell::new(0usize);
        let maximum = Cell::new(0);
        let calls = Cell::new(0);
        let rows = (0..34)
            .map(|i| json!({"id":i,"role_type":if i==3 {1}else{3}}))
            .collect();
        let (result, count, partial) = collect(rows, |course| async {
            calls.set(calls.get() + 1);
            inflight.set(inflight.get() + 1);
            maximum.set(maximum.get().max(inflight.get()));
            tokio::task::yield_now().await;
            if course["id"] == 0 {
                tokio::task::yield_now().await;
            }
            inflight.set(inflight.get() - 1);
            let progress = (course["id"] != 9).then_some(Chapters {
                total: 5,
                completed: 2,
            });
            (course, progress)
        })
        .await;
        assert_eq!(maximum.get(), CONCURRENCY);
        assert_eq!(calls.get(), 33);
        assert_eq!(inflight.get(), 0);
        assert_eq!(count, 32 * 3);
        assert!(partial);
        assert_eq!(result.len(), 34);
        for (idx, row) in result.iter().enumerate() {
            assert_eq!(row["id"], idx);
        }
        assert_eq!(result[3]["progress_partial"], false);
        assert_eq!(result[3]["auto_supported"], false);
        assert_eq!(result[9]["progress_partial"], true);
        assert_eq!(result[7]["progress_rate"], 40.0);
    }

    #[test]
    fn exact_snapshot_requires_enrolment_freshness_and_chapter_counts() {
        let course = json!({"course_id":"1","clazz_id":"2","cpi":"3"});
        let mut data = course.clone();
        let at = "2026-01-01T00:00:00Z";
        let now = DateTime::parse_from_rfc3339(at).unwrap().timestamp();
        data["progress_partial"] = json!(false);
        data["total_count"] = json!(30);
        assert_eq!(Chapters::exact(&course, &data, at, now), None);
        data["total_nodes"] = json!(7);
        data["completed_nodes"] = json!(5);
        assert_eq!(
            Chapters::exact(&course, &data, at, now),
            Some(Chapters {
                total: 7,
                completed: 5
            })
        );
        for time in [now - 1, now + MAX_AGE_SECONDS + 1] {
            assert_eq!(Chapters::exact(&course, &data, at, time), None);
        }
        for (key, value) in [
            ("cpi", json!("4")),
            ("clazz_id", json!("4")),
            ("course_id", json!("4")),
            ("progress_partial", json!(true)),
            ("completed_nodes", json!(9)),
        ] {
            let mut changed = data.clone();
            changed[key] = value;
            assert_eq!(Chapters::exact(&course, &changed, at, now), None);
        }
    }
}
