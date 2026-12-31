//! 进程内运行时调试日志（始终可用，不依赖 debug_assertions）
//!
//! - 前端调试窗 / HTTP bridge 可拉取（内存环形缓冲）
//! - 覆盖重登、学习通、收件箱等关键路径
//! - **同步落到 `tauri-plugin-log` 的文件目标**（`%LOCALAPPDATA%\com.hbut.mini\logs\mini-hbut.log`，
//!   1MB 上限 + KeepSome(3) 轮转），使真机（release stderr 被丢弃）也能取证；
//!   落盘前做凭证兜底脱敏（绝不写 `enc` / `fidEnc` / `uid` / `code` 等原值）。

use chrono::Local;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

mod academic;
pub(crate) use academic::{note_academic_fallback, note_schedule_entry_cache};
pub use academic::{observe_academic, with_academic_trace};

const MAX_LOGS: usize = 3000;

/// 测试期串行锁。
///
/// `runtime_log` 是**进程级全局状态**，而测试默认并行跑：任何「清空缓冲」的测试
/// 都会把并发「断言缓冲内容」的测试（`http_client::auth::login_runtime_log_tests`）
/// 清掉，造成随机失败（实测踩到）。凡是要清空或断言缓冲内容的测试都必须先持有本锁。
#[doc(hidden)]
pub static TEST_SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// `tauri-plugin-log` 的文件目标 target。
///
/// `lib.rs` 已配置 LogDir 目标（文件 `mini-hbut`，1MB 上限 + KeepSome(3) 轮转），
/// 本模块复用该实现落盘，不再自建第二套文件日志。
const FILE_LOG_TARGET: &str = "hbut_helper::runtime_log";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeLogItem {
    pub id: u64,
    pub ts: i64,
    pub ts_text: String,
    pub level: String,
    pub scope: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
    /// 自进程启动的相对毫秒
    pub elapsed_ms: u64,
    pub v: u8,
    #[serde(rename = "event_id", skip_serializing_if = "Option::is_none")]
    pub event_id: Option<String>,
    #[serde(rename = "origin", skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(rename = "module", skip_serializing_if = "Option::is_none")]
    pub module: Option<String>,
    #[serde(rename = "action", skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(rename = "phase", skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    #[serde(rename = "trace_id", skip_serializing_if = "Option::is_none")]
    pub trace_id: Option<String>,
    #[serde(rename = "duration_ms", skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(rename = "status_code", skip_serializing_if = "Option::is_none")]
    pub status_code: Option<u16>,
    #[serde(rename = "error_code", skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(rename = "data", skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RuntimeLogItem {
    /// 报告只导出 §4 字段；旧轮询的 id/tsText/details 仍保留在 query_logs，不复制进压缩包。
    pub fn diagnostic_v1(&self) -> Value {
        let mut row = json!({"v":1,"ts":self.ts,"level":self.level,"message":self.message});
        for (key, val) in [
            ("event_id", &self.event_id),
            ("origin", &self.origin),
            ("module", &self.module),
            ("action", &self.action),
            ("phase", &self.phase),
            ("trace_id", &self.trace_id),
            ("error_code", &self.error_code),
        ] {
            if let Some(v) = val {
                row[key] = json!(v);
            }
        }
        if let Some(v) = self.duration_ms {
            row["duration_ms"] = json!(v);
        }
        if let Some(v) = self.status_code {
            row["status_code"] = json!(v);
        }
        if let Some(v) = self.data.as_ref() {
            row["data"] = v.clone();
        }
        row
    }
}

struct LogState {
    seq: u64,
    native_total: u64,
    items: VecDeque<RuntimeLogItem>,
    started: Instant,
}

/// 进程启动时刻：`(单调时钟, 墙钟 epoch ms)`。
///
/// ⚠️ 必须由 `mark_process_start()` 在 `run()` 最开始显式写入。`LogState.started` 是
/// **惰性**的（首次 `state()` 才 `Instant::now()`）；release 构建启动期若没有任何日志推送，
/// 拿它当进程启动时间会得到接近 0 的值 —— 前端据此推算「原生前置耗时」会得到一个假的 0ms。
/// 真机上已踩到这个坑，故这里显式记录。
static PROCESS_START: OnceLock<(Instant, i64)> = OnceLock::new();

/// 记录进程启动时刻（幂等；在 `run()` 最开始调用）。
pub fn mark_process_start() {
    let _ = PROCESS_START.set((Instant::now(), Local::now().timestamp_millis()));
}

/// 取进程启动时刻；未显式标记时回落「首次访问时刻」，保证始终可用。
fn process_start() -> (Instant, i64) {
    *PROCESS_START.get_or_init(|| (Instant::now(), Local::now().timestamp_millis()))
}

fn state() -> &'static Mutex<LogState> {
    static STATE: OnceLock<Mutex<LogState>> = OnceLock::new();
    STATE.get_or_init(|| {
        Mutex::new(LogState {
            seq: 0,
            native_total: 0,
            items: VecDeque::with_capacity(512),
            started: Instant::now(),
        })
    })
}

/// 业务埋点只接受固定模块/阶段和短标签，不把命令参数、凭据或会话对象写入日志。
#[derive(Default)]
pub struct LogContext<'a> {
    pub module: Option<&'a str>,
    pub action: Option<&'a str>,
    pub phase: Option<&'a str>,
    pub trace_id: Option<&'a str>,
    pub duration_ms: Option<u64>,
    pub status_code: Option<u16>,
    pub error_code: Option<&'a str>,
}

fn module_for(scope: &str) -> &'static str {
    let lower = scope.to_ascii_lowercase();
    for (tag, module) in [
        ("school_verify", "auth.school_verify"),
        ("casdoor", "auth.casdoor"),
        ("auth", "auth.portal"),
        ("login", "auth.portal"),
        ("grade", "academic.grades"),
        ("成绩", "academic.grades"),
        ("exam", "academic.exams"),
        ("考试", "academic.exams"),
        ("schedule", "academic.schedule"),
        ("课表", "academic.schedule"),
        ("rank", "academic.ranking"),
        ("electric", "electricity"),
        ("notif", "notify"),
        ("weather", "weather"),
        ("library", "library"),
        ("chaoxing", "chaoxing"),
        ("cloud", "cloud_sync"),
        ("game", "game"),
        ("setting", "settings"),
        ("http", "network.http"),
        ("bootstrap", "bootstrap"),
        ("diagnostic", "diagnostics"),
    ] {
        if lower.contains(tag) {
            return module;
        }
    }
    "ipc.native"
}

const MODULES: &[&str] = &[
    "bootstrap",
    "auth.portal",
    "auth.school_verify",
    "auth.casdoor",
    "academic.schedule",
    "academic.grades",
    "academic.exams",
    "academic.ranking",
    "electricity",
    "notify",
    "weather",
    "library",
    "chaoxing",
    "cloud_sync",
    "game",
    "settings",
    "network.http",
    "ipc.native",
    "ui.error",
    "diagnostics",
];

fn event_id(value: Option<&str>) -> String {
    if let Some(id) = value.filter(|s| {
        let b = s.as_bytes();
        b.len() == 36
            && b[14] == b'4'
            && b"89abAB".contains(&b[19])
            && b.iter().enumerate().all(|(i, c)| {
                if [8, 13, 18, 23].contains(&i) {
                    *c == b'-'
                } else {
                    c.is_ascii_hexdigit()
                }
            })
    }) {
        return id.to_ascii_lowercase();
    }
    let mut b: [u8; 16] = rand::random();
    b[6] = (b[6] & 15) | 0x40;
    b[8] = (b[8] & 63) | 0x80;
    let h = format!("{:032x}", u128::from_be_bytes(b));
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    )
}

fn label(value: Option<&str>) -> Option<String> {
    value
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        })
        .map(redact_text)
}

fn push_inner(level: &str, scope: &str, message: &str, details: Option<Value>) {
    log_event(level, scope, message, details, LogContext::default());
}

pub fn log_event(
    level: &str,
    scope: &str,
    message: &str,
    details: Option<Value>,
    ctx: LogContext<'_>,
) {
    record(level, scope, message, details, ctx, false, None);
}

/// 不相信前端自报 origin；即便旧客户端没有 eventId，该事件也不会混入原生快照。
pub fn log_from_web(
    level: &str,
    scope: &str,
    message: &str,
    details: Option<Value>,
    id: Option<&str>,
) {
    record(
        level,
        scope,
        message,
        details,
        LogContext::default(),
        true,
        id,
    );
}

/// 兼容旧链路的轻量埋点：只接受业务动词、阶段和白名单计数摘要，不带 HTTP URL。
pub fn operation(
    module: &str,
    action: &str,
    phase: &str,
    message: &str,
    data: Option<Value>,
    error: Option<&str>,
) {
    log_event(
        if phase == "failure" { "warn" } else { "info" },
        module,
        message,
        data,
        LogContext {
            module: Some(module),
            action: Some(action),
            phase: Some(phase),
            error_code: error,
            ..Default::default()
        },
    );
}

fn record(
    level: &str,
    scope: &str,
    message: &str,
    details: Option<Value>,
    ctx: LogContext<'_>,
    web: bool,
    id: Option<&str>,
) {
    let now = Local::now();
    let level = match level.to_ascii_lowercase().as_str() {
        "debug" => "debug",
        "error" => "error",
        "warning" | "warn" => "warn",
        _ => "info",
    };
    let phase = ctx
        .phase
        .filter(|v| {
            [
                "start",
                "success",
                "failure",
                "cache_hit",
                "fallback",
                "skip",
            ]
            .contains(v)
        })
        .unwrap_or(if level == "error" {
            "failure"
        } else {
            "success"
        });
    let module = ctx
        .module
        .filter(|v| MODULES.contains(v))
        .unwrap_or_else(|| module_for(scope));
    // 所有出口共用这一份已经脱敏的数据；耗时的文本处理在取锁前完成。
    let details = details.map(|value| sanitize_value(&value, 0, &mut 192, &mut 4096));
    let mut item = RuntimeLogItem {
        id: 0,
        ts: now.timestamp_millis(),
        ts_text: now.format("%H:%M:%S%.3f").to_string(),
        level: level.into(),
        scope: redact_text(scope).chars().take(100).collect(),
        message: redact_text(message),
        elapsed_ms: 0,
        details: details.clone(),
        v: 1,
        event_id: Some(event_id(id)),
        origin: Some(if web { "web" } else { "rust" }.into()),
        module: Some(module.into()),
        action: Some(label(ctx.action).unwrap_or_else(|| "record".into())),
        phase: Some(phase.into()),
        trace_id: ctx
            .trace_id
            .filter(|v| matches!(v.len(), 16 | 32) && v.bytes().all(|c| c.is_ascii_hexdigit()))
            .map(str::to_ascii_lowercase)
            .or_else(|| if web { None } else { academic::current_trace() }),
        duration_ms: ctx.duration_ms,
        status_code: ctx.status_code.filter(|n| (100..=599).contains(n)),
        error_code: label(ctx.error_code),
        data: details,
    };
    {
        let mut guard = state().lock().unwrap_or_else(|e| e.into_inner());
        guard.seq = guard.seq.saturating_add(1);
        if !web {
            guard.native_total = guard.native_total.saturating_add(1);
        }
        item.id = guard.seq;
        item.elapsed_ms = guard.started.elapsed().as_millis() as u64;
        guard.items.push_back(item.clone());
        if guard.items.len() > MAX_LOGS {
            guard.items.pop_front();
        }
    }
    eprintln!(
        "[{}][{}][{}] {}",
        item.ts_text, item.level, item.scope, item.message
    );
    emit_file_log(&item);
}

/// 先按来源过滤，再取尾部 limit 行；统计与日志在同一临界区读取。
pub fn diagnostic_snapshot(limit: usize) -> (Vec<RuntimeLogItem>, u64, usize) {
    let state = state().lock().unwrap_or_else(|e| e.into_inner());
    let native = || {
        state
            .items
            .iter()
            .filter(|x| x.origin.as_deref() == Some("rust"))
    };
    let buffered = native().count();
    let mut logs: Vec<_> = native().rev().take(limit.min(MAX_LOGS)).cloned().collect();
    logs.reverse();
    (logs, state.native_total, buffered)
}

/// 把一条日志同步写入 `log` crate（由 `tauri-plugin-log` 落到日志目录 `mini-hbut.log`）。
///
/// 复用而非另造：`lib.rs`（#671）已用 tauri-plugin-log 提供「LogDir 文件 + 1MB 上限 +
/// KeepSome(3) 轮转」的落盘实现（`%LOCALAPPDATA%\com.hbut.mini\logs`），本模块接入即可。
///
/// 此处直接使用入环前处理过的条目，不再对 JSON 字符串二次序列化/重做脱敏。
fn emit_file_log(item: &RuntimeLogItem) {
    let mut line = format!("[{}] {}", item.scope, item.message);
    if let Some(details) = &item.details {
        let text = details.to_string();
        if text.len() < 2000 {
            line.push_str(" details=");
            line.push_str(&text);
        }
    }
    let target = if item.module.as_deref() == Some("diagnostics") {
        "hbut_helper::diagnostics"
    } else {
        FILE_LOG_TARGET
    };
    match item.level.as_str() {
        "error" => log::error!(target: target,"{}",line),
        "warn" => log::warn!(target: target,"{}",line),
        "debug" => log::debug!(target: target,"{}",line),
        _ => log::info!(target: target,"{}",line),
    }
}

fn sensitive(k: &str) -> bool {
    let k = k.to_ascii_lowercase();
    k != "error_code"
        && ([
            "password",
            "passwd",
            "cookie",
            "authorization",
            "token",
            "secret",
            "handoff",
            "credential",
            "private_key",
            "api_key",
            "signature",
        ]
        .iter()
        .any(|t| k.contains(t))
            || [
                "code",
                "enc",
                "fidenc",
                "uid",
                "mappidenc",
                "seatidenc",
                "reserveidenc",
                "deptidenc",
                "wfwenc",
                "wfwengineenc",
                "appkey",
                "appid",
                "ticket",
                "session",
            ]
            .contains(&k.as_str()))
}

macro_rules! pattern {
    ($p:literal) => {{
        static RE: OnceLock<regex::Regex> = OnceLock::new();
        RE.get_or_init(|| regex::Regex::new($p).expect("固定日志脱敏表达式必须可编译"))
    }}
}

pub fn redact_text(input: &str) -> String {
    // 不扫描整份网页/响应体；日志永远不需要返回这种大小的原文。
    if input.len() > 32 * 1024 {
        return "[长文本已省略]".into();
    }
    // 异常对象有时把已序列化的 JSON 再显示为字符串，先还原引号/斜杠，再执行相同的脱敏规则。
    let mut unescaped = std::borrow::Cow::Borrowed(input);
    for _ in 0..3 {
        if !(unescaped.contains(r#"\""#) || unescaped.contains(r"\'") || unescaped.contains(r"\/"))
        {
            break;
        }
        unescaped = std::borrow::Cow::Owned(
            unescaped
                .replace(r#"\""#, "\"")
                .replace(r"\'", "'")
                .replace(r"\/", "/"),
        );
    }
    let input = unescaped.as_ref();
    // 服务端异常文本不可信，Cookie 头整行隐藏（值可能包含分号/空格）；URL 只留 origin+path。
    let s = pattern!(r"(?im)\b((?:set-cookie|cookie|(?:proxy-)?authorization)\s*[:=])[^\r\n]*")
        .replace_all(input, "$1 ***");
    let s = pattern!(r#"(?i)\bhttps?://[^\s"'<>]+"#).replace_all(&s, |c: &regex::Captures| {
        url::Url::parse(&c[0])
            .map(|u| format!("{}{}", u.origin().ascii_serialization(), u.path()))
            .unwrap_or_else(|_| "[url]".to_owned())
    });
    let s = pattern!(r#"(?m)(^|[\s("'=])(/[^\s"'<>?#]*)[?#][^\s"'<>]*"#).replace_all(&s, "$1$2");
    let s = pattern!(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+").replace_all(&s, "Bearer ***");
    // 只匹配敏感键；普通 payload= 前缀不能吞掉后面嵌套 JSON 的敏感字段。
    const KEY: &str = r"[\w.-]*(?:password|passwd|cookie|authorization|token|secret|handoff|credential|private_key|api_key|signature)[\w.-]*|code|enc|fidenc|uid|mappidenc|seatidenc|reserveidenc|deptidenc|wfwenc|wfwengineenc|appkey|appid|ticket|session";
    static ASSIGN: OnceLock<regex::Regex> = OnceLock::new();
    let re = ASSIGN.get_or_init(|| {
        let expression = format!(r#"(?i)\b({KEY})\b["']?\s*[:=]\s*(?:[\[{{][^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s&,;}}\]"']*)"#);
        regex::Regex::new(&expression).expect("固定敏感键表达式必须可编译")
    });
    let s = re.replace_all(&s, "$1=***");
    let s = pattern!(r"(?i)(?:hbut_)?[0-9](?:[\s\-]*[0-9]){7,}").replace_all(
        &s,
        |c: &regex::Captures| {
            let first: String = c[0].chars().filter(char::is_ascii_digit).take(4).collect();
            format!("{first}***")
        },
    );
    s.chars().take(2048).collect()
}

fn budget_text(s: &str, budget: &mut usize) -> String {
    let result: String = redact_text(s).chars().take(*budget).collect();
    *budget = budget.saturating_sub(result.chars().count());
    result
}

fn sanitize_value(v: &Value, depth: usize, left: &mut usize, budget: &mut usize) -> Value {
    if depth > 10 || *left == 0 || *budget == 0 {
        return Value::String("…".into());
    }
    *left -= 1;
    match v {
        Value::String(s) => Value::String(budget_text(s, budget)),
        Value::Object(obj) => {
            let mut out = serde_json::Map::new();
            for (k, v) in obj.iter().take(64) {
                if *left == 0 || *budget == 0 {
                    break;
                }
                let key = budget_text(k, budget);
                let safe = if sensitive(k) {
                    Value::String("***".into())
                } else {
                    sanitize_value(v, depth + 1, left, budget)
                };
                out.insert(key, safe);
            }
            Value::Object(out)
        }
        Value::Array(a) => {
            let mut out = Vec::new();
            for v in a.iter().take(64) {
                if *left == 0 || *budget == 0 {
                    break;
                }
                out.push(sanitize_value(v, depth + 1, left, budget));
            }
            Value::Array(out)
        }
        Value::Number(n) if n.as_u64().is_some_and(|n| n >= 10_000_000) => {
            Value::String(redact_text(&n.to_string()))
        }
        _ => v.clone(),
    }
}

pub fn log_debug(scope: impl AsRef<str>, message: impl AsRef<str>) {
    push_inner("debug", scope.as_ref(), message.as_ref(), None);
}

pub fn log_info(scope: impl AsRef<str>, message: impl AsRef<str>) {
    push_inner("info", scope.as_ref(), message.as_ref(), None);
}

pub fn log_warn(scope: impl AsRef<str>, message: impl AsRef<str>) {
    push_inner("warn", scope.as_ref(), message.as_ref(), None);
}

pub fn log_error(scope: impl AsRef<str>, message: impl AsRef<str>) {
    push_inner("error", scope.as_ref(), message.as_ref(), None);
}

pub fn log_with_details(
    level: &str,
    scope: impl AsRef<str>,
    message: impl AsRef<str>,
    details: Value,
) {
    push_inner(level, scope.as_ref(), message.as_ref(), Some(details));
}

/// 计时辅助：结束时自动写一条 info
pub struct ScopedTimer {
    scope: String,
    label: String,
    trace: String,
    start: Instant,
}
impl ScopedTimer {
    pub fn start(scope: impl Into<String>, label: impl Into<String>) -> Self {
        let t = Self {
            scope: scope.into(),
            label: label.into(),
            trace: format!("{:016x}", rand::random::<u64>()),
            start: Instant::now(),
        };
        t.emit(
            "debug",
            "start",
            &format!("⏱ 开始 {}", t.label),
            None,
            None,
            None,
        );
        t
    }
    fn emit(
        &self,
        level: &str,
        phase: &str,
        msg: &str,
        data: Option<Value>,
        elapsed: Option<u64>,
        error: Option<&str>,
    ) {
        let structured_action = label(Some(&self.label));
        log_event(
            level,
            &self.scope,
            msg,
            data,
            LogContext {
                action: Some(structured_action.as_deref().unwrap_or("timed_operation")),
                phase: Some(phase),
                trace_id: Some(&self.trace),
                duration_ms: elapsed,
                error_code: error,
                ..Default::default()
            },
        );
    }
    pub fn finish(self, extra: Option<Value>) {
        let ms = self.start.elapsed().as_millis() as u64;
        let mut d = json!({"elapsed_ms":ms});
        if let Some(v) = extra {
            d["extra"] = v;
        }
        self.emit(
            "info",
            "success",
            &format!("⏱ 完成 {} ({}ms)", self.label, ms),
            Some(d),
            Some(ms),
            None,
        );
    }
    pub fn fail(self, err: impl AsRef<str>) {
        let ms = self.start.elapsed().as_millis() as u64;
        self.emit(
            "error",
            "failure",
            &format!("⏱ 失败 {} ({}ms): {}", self.label, ms, err.as_ref()),
            Some(json!({"elapsed_ms":ms,"error":err.as_ref()})),
            Some(ms),
            Some("NATIVE_OPERATION_FAILED"),
        );
    }
}

#[derive(Debug, Clone, Default)]
pub struct LogQuery {
    pub limit: usize,
    pub since_id: Option<u64>,
    pub scope_contains: Option<String>,
    pub level: Option<String>,
    pub message_contains: Option<String>,
}

pub fn query_logs(q: LogQuery) -> Vec<RuntimeLogItem> {
    let limit = if q.limit == 0 { 200 } else { q.limit.min(2000) };
    let guard = match state().lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    let scope_f = q
        .scope_contains
        .as_ref()
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty());
    let level_f = q
        .level
        .as_ref()
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty());
    let msg_f = q
        .message_contains
        .as_ref()
        .map(|s| s.to_lowercase())
        .filter(|s| !s.is_empty());

    let filtered = guard.items.iter().filter(|item| {
        if let Some(since) = q.since_id {
            if item.id <= since {
                return false;
            }
        }
        if let Some(ref lv) = level_f {
            if item.level.to_lowercase() != *lv {
                return false;
            }
        }
        if let Some(ref sc) = scope_f {
            if !item.scope.to_lowercase().contains(sc) {
                return false;
            }
        }
        if let Some(ref m) = msg_f {
            if !item.message.to_lowercase().contains(m) {
                return false;
            }
        }
        true
    });
    if q.since_id.is_some() {
        // Cursor pages consume the earliest matches first; never skip over an unread page.
        return filtered.take(limit).cloned().collect();
    }
    let mut latest: Vec<_> = filtered.rev().take(limit).cloned().collect();
    latest.reverse();
    latest
}

pub fn clear_logs() {
    // 保留单调游标，但不写“已清空”事件，避免前端下一轮又收到一个旧会话条目。
    state()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .items
        .clear();
}

pub fn stats() -> Value {
    let guard = match state().lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    let (process_started, process_started_epoch_ms) = process_start();
    json!({
        "count": guard.items.len(),
        "max": MAX_LOGS,
        "last_id": guard.seq,
        // 进程启动至今（**不是**日志状态初始化至今，见 `PROCESS_START` 说明）
        "uptime_ms": process_started.elapsed().as_millis() as u64,
        // 进程启动墙钟（epoch ms）——前端据此算「原生前置耗时」与「本进程已运行多久」
        "started_at_epoch_ms": process_started_epoch_ms,
    })
}

/// 从任意 format 参数写入（兼容旧 println 风格）
pub fn log_fmt(level: &str, scope: &str, args: std::fmt::Arguments<'_>) {
    push_inner(level, scope, &format!("{args}"), None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_credentials_removes_sensitive_values() {
        // query / 表单形态
        let q = redact_text("enc=3efcb238a7f6beed95a11530b27d5825&fidEnc=c7450f13f8a0e9ab&uid=406591160&code=ONESHOT");
        assert!(!q.contains("3efcb238"), "enc 原值不得保留：{q}");
        assert!(!q.contains("c7450f13"), "fidEnc 原值不得保留：{q}");
        assert!(!q.contains("406591160"), "uid 原值不得保留：{q}");
        assert!(!q.contains("ONESHOT"), "code 原值不得保留：{q}");
        assert!(q.contains("enc=***"));
        assert!(q.contains("fidEnc=***"));
        assert!(q.contains("uid=***"));
        assert!(q.contains("code=***"));

        // JSON 形态
        let j = redact_text(
            r#"{"reserveIdEnc":"838c48dae07db28c","seatIdEnc":"b146028eafa4eea9","code":0}"#,
        );
        assert!(
            !j.contains("838c48dae07db28c"),
            "reserveIdEnc 原值不得保留：{j}"
        );
        assert!(
            !j.contains("b146028eafa4eea9"),
            "seatIdEnc 原值不得保留：{j}"
        );
        assert!(j.contains("***"), "应替换为占位符：{j}");
        // 键名与结构保留（便于定位是哪条日志）
        assert!(j.contains("reserveIdEnc"), "键名应保留：{j}");
        assert!(j.contains("seatIdEnc"), "键名应保留：{j}");

        // 非敏感文本不被破坏（含 reserveId 明文等稳定标识）
        let safe = "app=quiet_room reserveId=24727 参数数=4";
        assert_eq!(redact_text(safe), safe);
        // 词内出现敏感子串（如 errorCode）不误伤
        let err = "errorCode=500 statusCode=200";
        assert_eq!(redact_text(err), err);
    }

    #[test]
    fn redaction_covers_embedded_text_url_headers_stack_and_structures() {
        let sample = json!({"authToken":{"nested":"private-value"}, "stack":"stack hbut_2510-99 9999\nBearer hidden-value",
            "error_code":"UPSTREAM_FAILED","url":"https://name:pw@example.invalid/p/2510999999?x=private-query#frag",
            "more":[{"SEATIDENC":"secret-one"}],"debug":"payload={\"api_key\":\"private-json\"}",
            "headers":"Cookie: a=first; b=second\nAccept: ok"});
        assert!(
            !redact_text(r#"wrapped={\"api_key\":\"nested-canary\"}"#).contains("nested-canary")
        );
        assert_eq!(redact_text("/calendar?token=canary&other=no"), "/calendar");
        assert_eq!(redact_text(&"长内容".repeat(20000)), "[长文本已省略]");
        let value = sanitize_value(&sample, 0, &mut 192, &mut 4096);
        assert_eq!(value["authToken"], "***");
        assert_eq!(value["error_code"], "UPSTREAM_FAILED");
        assert_eq!(value["url"], "https://example.invalid/p/2510***");
        assert!(value["stack"].as_str().unwrap().contains("Bearer ***"));
        let s = value.to_string();
        for forbidden in [
            "hidden-value",
            "9999",
            "first",
            "second",
            "private-",
            "secret-one",
            "name:pw",
            "frag",
        ] {
            assert!(!s.contains(forbidden), "{forbidden}");
        }
    }

    #[tokio::test]
    async fn snapshot_filters_web_before_limit_and_preserves_event_identity() {
        let _guard = TEST_SERIAL.lock().await;
        let id = "450e8400-e29b-41d4-a716-446655440000";
        log_event(
            "warning",
            "Grades",
            "成绩请求",
            None,
            LogContext {
                module: Some("academic.grades"),
                action: Some("fetch_grades"),
                phase: Some("failure"),
                trace_id: Some("0123456789abcdef"),
                duration_ms: Some(8),
                status_code: Some(502),
                error_code: Some("UPSTREAM"),
                ..Default::default()
            },
        );
        log_from_web("log", "web", "test-web-mirror", None, Some(id));
        let legacy = query_logs(LogQuery {
            limit: 1,
            ..Default::default()
        });
        let v = serde_json::to_value(&legacy[0]).unwrap();
        assert_eq!(v["level"], "info");
        assert_eq!(v["event_id"], id);
        assert_eq!(v["origin"], "web");
        assert!(v.get("tsText").is_some());
        let (out, total, buffered) = diagnostic_snapshot(1);
        assert!(total >= buffered as u64);
        let v = out[0].diagnostic_v1();
        assert!(v.get("details").is_none() && v.get("scope").is_none());
        assert_eq!(v["v"], 1);
        assert_eq!(v["level"], "warn");
        assert_eq!(v["origin"], "rust");
        assert_eq!(v["phase"], "failure");
        assert_eq!(v["trace_id"], "0123456789abcdef");
        assert_eq!(v["duration_ms"], 8);
        assert_eq!(v["status_code"], 502);
        assert_eq!(v["event_id"].as_str().unwrap().as_bytes()[14], b'4');
        assert!(v.get("data").is_none());
        assert_eq!(diagnostic_snapshot(0).0.len(), 0);
    }

    #[tokio::test]
    async fn timer_carries_a_single_native_trace_from_start_to_failure() {
        let _guard = TEST_SERIAL.lock().await;
        let op = ScopedTimer::start("ChaoxingSession", "test_timer");
        op.fail("Bearer test-canary");
        let (entries, _, _) = diagnostic_snapshot(3000);
        let rows: Vec<_> = entries
            .iter()
            .filter(|e| e.action.as_deref() == Some("test_timer"))
            .collect();
        let first = rows
            .iter()
            .find(|e| e.phase.as_deref() == Some("start"))
            .unwrap();
        let last = rows
            .iter()
            .find(|e| e.phase.as_deref() == Some("failure"))
            .unwrap();
        assert_eq!(first.trace_id, last.trace_id);
        assert_eq!(first.trace_id.as_ref().unwrap().len(), 16);
        assert!(last.duration_ms.is_some());
        assert!(!last.diagnostic_v1().to_string().contains("test-canary"));
    }

    #[tokio::test]
    async fn cursor_pages_do_not_skip_a_500_event_burst_and_tail_query_stays_latest() {
        let _guard = TEST_SERIAL.lock().await;
        let start = stats()["last_id"].as_u64().unwrap();
        for i in 1..=500 {
            log_info("cursor-burst-fixture", i.to_string());
        }
        let query = |since_id| {
            query_logs(LogQuery {
                limit: 200,
                since_id,
                scope_contains: Some("cursor-burst-fixture".into()),
                ..Default::default()
            })
        };
        let mut cursor = start;
        let mut seen = Vec::new();
        for expected in [200, 200, 100, 0] {
            let page = query(Some(cursor));
            assert_eq!(page.len(), expected);
            for row in page {
                assert!(row.id > cursor);
                cursor = row.id;
                seen.push(row.message.parse::<usize>().unwrap());
            }
        }
        assert_eq!(seen, (1..=500).collect::<Vec<_>>());
        let tail = query(None);
        assert_eq!(tail[0].message, "301");
        assert_eq!(tail[199].message, "500");
    }

    /// 回归：`clear_logs` 曾在**持锁**状态下调用 `log_info`（同一把不可重入 `Mutex`）→ 自死锁，
    /// 之后所有 `/debug/logs` 查询永久挂起（实测 2026-10-16：调试桥 DELETE /debug/logs 后
    /// GET 全部超时）。用 `spawn_blocking` + 超时把死锁变成**断言失败**而不是把测试挂死。
    ///
    /// ⚠️ 必须持有 [`TEST_SERIAL`]：本测试会清空进程级缓冲，与并发断言日志内容的测试
    /// （如 `http_client::auth::login_runtime_log_tests`）会互相踩踏。
    #[tokio::test]
    async fn clear_logs_does_not_deadlock_and_buffer_stays_usable() {
        let _serial = TEST_SERIAL.lock().await;
        log_info("RuntimeLogTest", "清理前");
        let before = stats()["last_id"].as_u64().unwrap();
        let stale_count = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            tokio::task::spawn_blocking(move || {
                clear_logs();
                query_logs(LogQuery::default())
                    .iter()
                    .filter(|item| item.id <= before)
                    .count()
            }),
        )
        .await
        .expect("clear_logs 必须在 5 秒内返回")
        .expect("清理线程应正常结束");
        assert_eq!(stale_count, 0);
        log_info("RuntimeLogTest", "清理后的新事件");
        assert!(!query_logs(LogQuery {
            since_id: Some(before),
            ..Default::default()
        })
        .is_empty());
    }
}
