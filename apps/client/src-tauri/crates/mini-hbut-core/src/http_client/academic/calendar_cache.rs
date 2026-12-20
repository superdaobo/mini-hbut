//! 校历与课表、考试、学期列表共享同一登录会话内的请求。等待网络时不持有线程锁。
use super::semester::CalendarTermSummary;
use chrono::NaiveDate;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::OnceCell;

const MAX_TERMS: usize = 6;
const SUMMARY_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct CalendarKey {
    pub semester: String,
    pub today: NaiveDate,
    pub teacher: bool,
    pub base: &'static str,
}

pub(super) struct TermCalendar {
    pub data: serde_json::Value,
    pub summary: Option<CalendarTermSummary>,
}

type ResultSlot = Arc<OnceCell<Result<Arc<TermCalendar>, String>>>;

struct Slot {
    key: CalendarKey,
    started: Instant,
    result: ResultSlot,
}

#[derive(Clone, Default)]
pub(in crate::http_client) struct CalendarCache(Arc<Mutex<VecDeque<Slot>>>);

impl CalendarCache {
    fn slot(&self, key: CalendarKey, refresh: bool) -> ResultSlot {
        let mut entries = self.0.lock().unwrap_or_else(|err| err.into_inner());
        entries.retain(|item| item.started.elapsed() < SUMMARY_TTL);
        if let Some(index) = entries.iter().position(|item| item.key == key) {
            let slot = &entries[index];
            // 手动刷新跳过已完成的缓存，但可以复用相同的在途请求。
            if !refresh || !slot.result.initialized() {
                return slot.result.clone();
            }
            entries.remove(index);
        }
        let result = Arc::new(OnceCell::new());
        if entries.len() >= MAX_TERMS {
            if let Some(index) = entries.iter().position(|item| item.result.initialized()) {
                entries.remove(index);
            } else {
                return result;
            }
        }
        entries.push_back(Slot {
            key,
            started: Instant::now(),
            result: result.clone(),
        });
        result
    }

    pub(super) async fn resolve<F, Fut>(
        &self,
        key: CalendarKey,
        refresh: bool,
        load: F,
    ) -> Result<Arc<TermCalendar>, String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<TermCalendar, String>>,
    {
        let slot = self.slot(key, refresh);
        let result = slot
            .get_or_init(|| async { load().await.map(Arc::new) })
            .await;
        // 当前并发调用共享错误。下一次调用可重试，过期的失败不能删除新的成功结果。
        if !matches!(result, Ok(calendar) if calendar.summary.is_some()) {
            let mut entries = self.0.lock().unwrap_or_else(|err| err.into_inner());
            entries.retain(|item| !Arc::ptr_eq(&item.result, &slot));
        }
        result.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn key() -> CalendarKey {
        CalendarKey {
            semester: "2026-2027-1".into(),
            today: NaiveDate::from_ymd_opt(2026, 9, 14).unwrap(),
            teacher: false,
            base: "primary",
        }
    }

    fn value() -> TermCalendar {
        let key = key();
        TermCalendar {
            data: serde_json::json!([]),
            summary: Some(CalendarTermSummary {
                semester: key.semester,
                start_date: key.today,
                end_date: key.today,
                total_weeks: 1,
                current_week: 1,
                is_in_semester: true,
            }),
        }
    }

    #[tokio::test]
    async fn overlapping_calendar_schedule_and_exam_use_one_request() {
        let cache = CalendarCache::default();
        let other = cache.clone();
        let calls = AtomicUsize::new(0);
        let load = || async {
            calls.fetch_add(1, Ordering::SeqCst);
            tokio::task::yield_now().await;
            Ok(value())
        };
        let (summary, calendar, exams) = tokio::join!(
            cache.resolve(key(), false, load),
            other.resolve(key(), true, load),
            other.resolve(key(), false, load)
        );
        assert!(Arc::ptr_eq(&summary.unwrap(), &calendar.unwrap()));
        assert!(exams.is_ok());
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        cache.resolve(key(), false, load).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        cache.resolve(key(), true, load).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn cancelled_load_allows_another_caller_to_finish() {
        let cache = CalendarCache::default();
        let result = tokio::time::timeout(
            Duration::from_millis(5),
            cache.resolve(key(), false, std::future::pending),
        )
        .await;
        assert!(result.is_err());
        let resolved = tokio::time::timeout(
            Duration::from_secs(1),
            cache.resolve(key(), false, || async { Ok(value()) }),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(resolved.summary.is_some());
    }

    #[tokio::test]
    async fn invalid_or_failed_responses_do_not_block_retries() {
        let cache = CalendarCache::default();
        assert!(cache
            .resolve(key(), false, || async { Err("offline".into()) })
            .await
            .is_err());
        cache
            .resolve(key(), false, || async {
                Ok(TermCalendar {
                    data: serde_json::json!([]),
                    summary: None,
                })
            })
            .await
            .unwrap();
        let result = cache
            .resolve(key(), false, || async { Ok(value()) })
            .await
            .unwrap();
        assert!(result.summary.is_some());
    }

    #[test]
    fn isolates_sessions_roles_dates_and_hosts_and_bounds_retained_terms() {
        let cache = CalendarCache::default();
        let first = cache.slot(key(), false);
        assert!(!Arc::ptr_eq(
            &first,
            &CalendarCache::default().slot(key(), false)
        ));
        for candidate in [
            CalendarKey {
                teacher: true,
                ..key()
            },
            CalendarKey {
                today: key().today.succ_opt().unwrap(),
                ..key()
            },
            CalendarKey {
                base: "backup",
                ..key()
            },
        ] {
            assert!(!Arc::ptr_eq(&first, &cache.slot(candidate, false)));
        }
        cache.0.lock().unwrap().front_mut().unwrap().started -= SUMMARY_TTL;
        assert!(!Arc::ptr_eq(&first, &cache.slot(key(), false)));
        for n in 0..MAX_TERMS * 3 {
            cache.slot(
                CalendarKey {
                    semester: n.to_string(),
                    ..key()
                },
                false,
            );
        }
        assert!(cache.0.lock().unwrap().len() <= MAX_TERMS);
    }
}
