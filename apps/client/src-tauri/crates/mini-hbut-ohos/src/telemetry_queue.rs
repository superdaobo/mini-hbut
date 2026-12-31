//! OHOS 专属非阻塞后台遥测与使用统计单连接队列（#1523）。
//!
//! ## 设计动机
//! 页面切换瞬间前端会并发触发 15+ 次 `push_runtime_log` 与 15+ 次 `usage_stats_record_event`。
//! 若每条均在 OHOS 轻量 Tokio 业务池内 `spawn_blocking` 重开 SQLite 连接并执行
//! `PRAGMA journal_mode=WAL` 独立写盘，单条耗时 38–58ms 且会挤占前景业务（课表/成绩/电费/缓存查询）
//! 的工作线程。
//!
//! 本模块将其彻底剥离至独立的单线程后台工作器 `mini-hbut-ohos-bg`：
//! 1. 调用入口先执行与 `mini-hbut-core` 完全一致的严格 JSON 与必填参数校验（确保错误码零漂移）；
//! 2. 校验通过后立即通过有界通道非阻塞入队并返回 `{"ok":true,"data":true}`（前景延迟 <0.2ms）；
//! 3. 后台线程对当前 `db_path` 复用单条持久化 WAL SQLite 连接串行落盘，消除并发写锁竞争与连接重建开销；
//! 4. 凡后续执行读取/更新统计或日志表、数据库热备、核心重置等命令前，经轻量栅栏 `flush()` /
//!    `release_connection()` 保证强因果一致（read-your-own-writes）与文件句柄安全释放。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender, TrySendError};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;

use mini_hbut_core::db;
use mini_hbut_core::modules::usage_stats::log_repo as usage_log_repo;
use mini_hbut_core::modules::usage_stats::types::{UsageEventInput, UsageSessionInput};
use mini_hbut_core::runtime_log;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

/// 有界队列容量：足够吸收切页与连续操作的突发遥测，极端洪峰下有界丢弃防止内存无限膨胀。
const TELEMETRY_QUEUE_CAPACITY: usize = 2048;
/// 读取前一致性栅栏超时上限（防止极端存储故障拖死调用方）。
const BARRIER_TIMEOUT: Duration = Duration::from_secs(5);

static ENQUEUED_COUNT: AtomicU64 = AtomicU64::new(0);
static DROPPED_COUNT: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Deserialize)]
struct PushRuntimeLogArgs {
    #[serde(default)]
    scope: Option<String>,
    message: String,
    #[serde(default)]
    level: Option<String>,
    #[serde(default)]
    details: Option<Value>,
}

enum TelemetryJob {
    RuntimeLog {
        level: String,
        scope: String,
        message: String,
        details: Option<Value>,
    },
    UsageEvent {
        db_path: PathBuf,
        event: UsageEventInput,
    },
    UsageSession {
        db_path: PathBuf,
        session: UsageSessionInput,
    },
    Flush {
        ack: SyncSender<()>,
    },
    ReleaseConnection {
        ack: SyncSender<()>,
    },
}

struct TelemetryWorker {
    tx: SyncSender<TelemetryJob>,
}

static WORKER: OnceLock<TelemetryWorker> = OnceLock::new();

fn worker() -> &'static TelemetryWorker {
    WORKER.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<TelemetryJob>(TELEMETRY_QUEUE_CAPACITY);
        let builder = thread::Builder::new().name("mini-hbut-ohos-bg".to_string());
        let spawned = builder.spawn(move || worker_loop(rx));
        if spawned.is_err() {
            // 极端受限环境下线程创建失败时仍返回有效句柄（后续发送自动降级）
            let _ = thread::spawn(|| {});
        }
        TelemetryWorker { tx }
    })
}

fn worker_loop(rx: mpsc::Receiver<TelemetryJob>) {
    // 后台线程独占的持久化 SQLite 连接（自动推导类型，无需在 mini-hbut-ohos 额外引入 rusqlite 依赖）
    let mut cached_path: Option<PathBuf> = None;
    let mut cached_conn = None;

    while let Ok(job) = rx.recv() {
        match job {
            TelemetryJob::RuntimeLog {
                level,
                scope,
                message,
                details,
            } => {
                if let Some(d) = details {
                    runtime_log::log_with_details(&level, scope, message, d);
                } else {
                    match level.as_str() {
                        "error" => runtime_log::log_error(scope, message),
                        "warn" => runtime_log::log_warn(scope, message),
                        "debug" => runtime_log::log_debug(scope, message),
                        _ => runtime_log::log_info(scope, message),
                    }
                }
            }
            TelemetryJob::UsageEvent { db_path, event } => {
                if cached_path.as_ref() != Some(&db_path) || cached_conn.is_none() {
                    cached_conn = None;
                    cached_path = None;
                    if let Ok(conn) = db::open_db_connection(&db_path) {
                        cached_conn = Some(conn);
                        cached_path = Some(db_path.clone());
                    }
                }
                if let Some(ref conn) = cached_conn {
                    if usage_log_repo::append_event(conn, &event).is_err() {
                        // 连接可能因数据库重建或锁异常失效，主动丢弃待下次重建并重试一次
                        cached_conn = None;
                        cached_path = None;
                        if let Ok(fresh) = db::open_db_connection(&db_path) {
                            let _ = usage_log_repo::append_event(&fresh, &event);
                            cached_conn = Some(fresh);
                            cached_path = Some(db_path);
                        }
                    }
                }
            }
            TelemetryJob::UsageSession { db_path, session } => {
                if cached_path.as_ref() != Some(&db_path) || cached_conn.is_none() {
                    cached_conn = None;
                    cached_path = None;
                    if let Ok(conn) = db::open_db_connection(&db_path) {
                        cached_conn = Some(conn);
                        cached_path = Some(db_path.clone());
                    }
                }
                if let Some(ref conn) = cached_conn {
                    if usage_log_repo::append_session(conn, &session).is_err() {
                        cached_conn = None;
                        cached_path = None;
                        if let Ok(fresh) = db::open_db_connection(&db_path) {
                            let _ = usage_log_repo::append_session(&fresh, &session);
                            cached_conn = Some(fresh);
                            cached_path = Some(db_path);
                        }
                    }
                }
            }
            TelemetryJob::Flush { ack } => {
                let _ = ack.send(());
            }
            TelemetryJob::ReleaseConnection { ack } => {
                cached_conn = None;
                cached_path = None;
                let _ = ack.send(());
            }
        }
    }
}

/// 等待此前所有已入队的日志与统计写入完成落盘（保证 read-your-own-writes 强因果一致）。
pub(crate) fn flush() {
    let Some(w) = WORKER.get() else {
        return;
    };
    let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
    if w.tx.send(TelemetryJob::Flush { ack: ack_tx }).is_ok() {
        let _ = ack_rx.recv_timeout(BARRIER_TIMEOUT);
    }
}

/// 排空后台队列并显式关闭后台持有的 SQLite 持久连接（供 `reset_core` 与 `backup_database_now` 前调用）。
pub(crate) fn release_connection() {
    let Some(w) = WORKER.get() else {
        return;
    };
    let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
    if w.tx
        .send(TelemetryJob::ReleaseConnection { ack: ack_tx })
        .is_ok()
    {
        let _ = ack_rx.recv_timeout(BARRIER_TIMEOUT);
    }
}

/// 返回 `(已成功入队条数, 满载丢弃条数)`，用于可观测性与单测验证。
pub fn telemetry_queue_metrics() -> (u64, u64) {
    (
        ENQUEUED_COUNT.load(Ordering::Relaxed),
        DROPPED_COUNT.load(Ordering::Relaxed),
    )
}

/// 判断给定命令执行前是否需排空后台队列以保证读取一致性。
pub(crate) fn needs_flush_before(command: &str) -> bool {
    matches!(
        command,
        "get_runtime_logs"
            | "clear_runtime_logs"
            | "get_runtime_diag"
            | "usage_stats_get_personal_summary"
            | "usage_stats_list_pending_upload"
            | "usage_stats_mark_uploaded"
            | "usage_stats_rebind_pending_identity"
            | "usage_stats_upsert_device_profile"
    )
}

/// 判断给定命令执行前是否需释放后台持有的持久化 SQLite 连接。
pub(crate) fn needs_release_before(command: &str) -> bool {
    matches!(command, "backup_database_now")
}

// ─────────────── 与 mini-hbut-core 一致的参数归一化与校验 ───────────────

fn snake_to_camel(key: &str) -> Option<String> {
    if !key.contains('_') {
        return None;
    }
    let mut out = String::with_capacity(key.len());
    let mut upper_next = false;
    for ch in key.chars() {
        if ch == '_' {
            upper_next = true;
            continue;
        }
        if upper_next {
            out.extend(ch.to_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    if out.is_empty() || out == key {
        None
    } else {
        Some(out)
    }
}

fn is_effectively_empty(val: &Value) -> bool {
    match val {
        Value::Null => true,
        Value::String(s) => s.trim().is_empty(),
        _ => false,
    }
}

fn dedupe_dual_case_keys(value: Value) -> Value {
    match value {
        Value::Object(mut map) => {
            let keys: Vec<String> = map.keys().cloned().collect();
            for key in keys {
                if let Some(camel) = snake_to_camel(&key) {
                    if map.contains_key(&camel) && map.contains_key(&key) {
                        if let Some(camel_val) = map.remove(&camel) {
                            let should_replace = map.get(&key).is_some_and(is_effectively_empty)
                                && !is_effectively_empty(&camel_val);
                            if should_replace {
                                map.insert(key, camel_val);
                            }
                        }
                    }
                }
            }
            for (_, v) in map.iter_mut() {
                if v.is_object() || v.is_array() {
                    let owned = std::mem::replace(v, Value::Null);
                    *v = dedupe_dual_case_keys(owned);
                }
            }
            Value::Object(map)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(dedupe_dual_case_keys).collect()),
        other => other,
    }
}

fn parse_raw_json_args(args_json: &str) -> Result<Value, String> {
    let trimmed = args_json.trim();
    if trimmed.is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(trimmed).map_err(|err| {
        json!({
            "ok": false,
            "code": "INVALID_JSON_ARGS",
            "error": format!("解析命令参数 JSON 失败: {err}")
        })
        .to_string()
    })
}

fn parse_typed<T: DeserializeOwned>(
    raw: Value,
    wrapper_keys: &[&str],
    context: &str,
) -> Result<T, String> {
    let normalized = match raw {
        Value::Null => json!({}),
        other => dedupe_dual_case_keys(other),
    };
    let unwrapped = if !wrapper_keys.is_empty() {
        if let Value::Object(mut map) = normalized {
            let mut found = None;
            for key in wrapper_keys {
                if let Some(inner) = map.remove(*key) {
                    if inner.is_object() {
                        found = Some(inner);
                        break;
                    }
                    map.insert((*key).to_string(), inner);
                }
            }
            found.unwrap_or(Value::Object(map))
        } else {
            normalized
        }
    } else {
        normalized
    };
    serde_json::from_value(unwrapped).map_err(|err| {
        json!({
            "ok": false,
            "code": "INVALID_PARAMS",
            "error": format!("{context}参数无效: {err}")
        })
        .to_string()
    })
}

fn enqueue_nonblocking(job: TelemetryJob) {
    match worker().tx.try_send(job) {
        Ok(()) => {
            ENQUEUED_COUNT.fetch_add(1, Ordering::Relaxed);
        }
        Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => {
            DROPPED_COUNT.fetch_add(1, Ordering::Relaxed);
        }
    }
}

/// 尝试以非阻塞快路径承接 OHOS 后台遥测/使用统计写入命令。
///
/// 返回 `Some(response_json)` 表示命令已由本快路径完整处理（含参数校验错误信封）；
/// 返回 `None` 表示非后台追加命令，交由标准 `CoreDispatcher` 异步执行。
pub(crate) fn try_handle_fast_write(
    command: &str,
    args_json: &str,
    db_path: &Path,
) -> Option<String> {
    match command {
        "push_runtime_log" => {
            let raw = match parse_raw_json_args(args_json) {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            let parsed: PushRuntimeLogArgs = match parse_typed(raw, &[], "写入运行时日志") {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            let scope = parsed.scope.unwrap_or_else(|| "Frontend".to_string());
            let level = parsed.level.unwrap_or_else(|| "info".to_string());
            enqueue_nonblocking(TelemetryJob::RuntimeLog {
                level,
                scope,
                message: parsed.message,
                details: parsed.details,
            });
            Some(r#"{"ok":true,"data":true}"#.to_string())
        }
        "usage_stats_record_event" => {
            let raw = match parse_raw_json_args(args_json) {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            let event: UsageEventInput = match parse_typed(raw, &["event"], "记录使用事件") {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            enqueue_nonblocking(TelemetryJob::UsageEvent {
                db_path: db_path.to_path_buf(),
                event,
            });
            Some(r#"{"ok":true,"data":true}"#.to_string())
        }
        "usage_stats_end_session" => {
            let raw = match parse_raw_json_args(args_json) {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            let session: UsageSessionInput = match parse_typed(raw, &["session"], "结束使用会话")
            {
                Ok(v) => v,
                Err(env) => return Some(env),
            };
            enqueue_nonblocking(TelemetryJob::UsageSession {
                db_path: db_path.to_path_buf(),
                session,
            });
            Some(r#"{"ok":true,"data":true}"#.to_string())
        }
        _ => None,
    }
}
