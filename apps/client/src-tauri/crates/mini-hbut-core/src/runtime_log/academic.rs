//! Closed-set diagnostics for the academic fetch path. Never format raw errors into a log event.
use super::{log_event, operation, LogContext};
use serde_json::json;
use std::{cell::Cell, error::Error, future::Future, time::Instant};

type FetchError = Box<dyn Error + Send + Sync>;
#[derive(Copy, Clone, Default)]
struct Route {
    fallback: Option<&'static str>,
    entry_cache_hit: bool,
}

tokio::task_local! {
    static TRACE: String;
    static ROUTE: Cell<Route>;
}

pub(super) fn current_trace() -> Option<String> {
    TRACE.try_with(Clone::clone).ok()
}

/// Tauri/Harmony accept an optional, strictly shaped correlation id. No credentials cross this boundary.
pub async fn with_academic_trace<F: Future>(trace: Option<String>, f: F) -> F::Output {
    let trace =
        trace.filter(|s| matches!(s.len(), 16 | 32) && s.bytes().all(|b| b.is_ascii_hexdigit()));
    if trace.is_none() && TRACE.try_with(|_| ()).is_ok() {
        return f.await;
    }
    let trace = trace
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| format!("{:032x}", rand::random::<u128>()));
    TRACE.scope(trace, f).await
}

pub(crate) fn note_academic_fallback(source: &'static str) {
    let _ = ROUTE.try_with(|r| {
        r.set(Route {
            fallback: Some(source),
            ..r.get()
        })
    });
}
pub(crate) fn note_schedule_entry_cache() {
    let _ = ROUTE.try_with(|r| {
        r.set(Route {
            entry_cache_hit: true,
            ..r.get()
        })
    });
}

fn error_code(error: &(dyn Error + Send + Sync + 'static)) -> &'static str {
    if let Some(err) = error.downcast_ref::<reqwest::Error>() {
        if err.is_timeout() {
            return "TIMEOUT";
        }
        if err.is_status() {
            return "HTTP_STATUS";
        }
        if err.is_decode() {
            return "PARSE_FAILED";
        }
        return "NETWORK_ERROR";
    }
    if error.is::<serde_json::Error>() {
        return "PARSE_FAILED";
    }
    // Legacy service errors are user-facing strings. Inspect locally, return ONLY a fixed category.
    let msg = error.to_string().to_lowercase();
    if msg.contains("维护") {
        "UPSTREAM_MAINTENANCE"
    } else if msg.contains("超时") || msg.contains("timed out") || msg.contains("timeout") {
        "TIMEOUT"
    } else if msg.contains("http ") || msg.contains("状态码异常") {
        "HTTP_STATUS"
    } else if msg.contains("解析") || msg.contains("格式") || msg.contains("未提取到 xhid")
    {
        "PARSE_FAILED"
    } else if msg.contains("请求失败:") || msg.contains("读取响应失败") {
        "NETWORK_ERROR"
    } else if msg.contains("会话已过期") || msg.contains("重新登录") {
        "AUTH_REQUIRED"
    } else if msg.contains("无课表") {
        "NO_SCHEDULE"
    } else {
        "UPSTREAM_ERROR"
    }
}

/// One start + one terminal event for every Ok/Err, including early returns and `?`.
/// The task-local route distinguishes cached endpoint discovery (not cached course data) from real fallback.
pub async fn observe_academic<T>(
    module: &'static str,
    action: &'static str,
    title: &'static str,
    fetch: impl Future<Output = Result<T, FetchError>>,
    count: impl FnOnce(&T) -> usize,
) -> Result<T, FetchError> {
    with_academic_trace(
        None,
        ROUTE.scope(Cell::new(Route::default()), async {
            let start = Instant::now();
            operation(module, action, "start", &format!("{title}开始"), None, None);
            let result = fetch.await;
            let route = ROUTE.with(Cell::get);
            let (phase, level, summary, rows, code) = match &result {
                Ok(value) => ("success", "info", "成功", Some(count(value)), None),
                Err(e) => (
                    "failure",
                    "warn",
                    "失败",
                    None,
                    Some(error_code(e.as_ref())),
                ),
            };
            let mut data = json!({"source":"network","entry_cache_hit":route.entry_cache_hit});
            if let Some(n) = rows {
                data["count"] = json!(n);
            }
            if let Some(path) = route.fallback {
                data["fallback"] = json!(path);
            }
            log_event(
                level,
                module,
                &format!("{title}{summary}"),
                Some(data),
                LogContext {
                    module: Some(module),
                    action: Some(action),
                    phase: Some(phase),
                    duration_ms: Some(start.elapsed().as_millis() as u64),
                    error_code: code,
                    ..Default::default()
                },
            );
            result
        }),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_errors_have_stable_categories_without_recording_text() {
        for (msg, code) in [
            ("教务系统暂时不可用（502 维护中）", "UPSTREAM_MAINTENANCE"),
            ("会话已过期，请重新登录", "AUTH_REQUIRED"),
            ("请求超时 (private test details)", "TIMEOUT"),
            ("状态码异常: 403", "HTTP_STATUS"),
            ("成绩数据格式不正确", "PARSE_FAILED"),
            ("该学期无课表，请切换学期", "NO_SCHEDULE"),
        ] {
            let e: FetchError = msg.into();
            assert_eq!(error_code(e.as_ref()), code);
        }
    }
    #[tokio::test]
    async fn concurrent_calls_keep_their_own_trace_and_drop_it_afterwards() {
        let sample = |id: &str| {
            let trace = id.to_owned();
            with_academic_trace(Some(trace), async {
                tokio::task::yield_now().await;
                with_academic_trace(None, async { current_trace().unwrap() }).await
            })
        };
        let (a, b) = tokio::join!(sample("aaaaaaaaaaaaaaaa"), sample("bbbbbbbbbbbbbbbb"));
        assert_eq!(a, "aaaaaaaaaaaaaaaa");
        assert_eq!(b, "bbbbbbbbbbbbbbbb");
        assert!(current_trace().is_none());
    }
}
