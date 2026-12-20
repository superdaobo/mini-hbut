//! 非 Tauri / HarmonyOS NEXT 宿主专用的最小统一 JSON 命令分发器（#1484）。
//!
//! ## 架构红线（五端零性能损耗）
//! - 本模块**仅服务于非 Tauri 宿主**（如 HarmonyOS NEXT `mini-hbut-ohos` 原生桥接、
//!   无头冒烟测试或未来 CLI/SDK 宿主），与前端 `window.__MINIHBUT_OHOS__.invoke(cmd, argsJson)`
//!   的 JSON 字符串边界天然对齐；
//! - Windows / macOS / Linux / Android / iOS 五端 Tauri 壳（`hbut-helper`）**禁止调用**本模块，
//!   必须继续保持 `#[tauri::command]` 强类型 Rust 函数直调 `mini-hbut-core`（配合 `lto = "fat"`
//!   实现跨 crate 内联，避免运行期 JSON 二次序列化/反序列化开销）。

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::RwLock;

use crate::application::{ApplicationContext, SessionService};
use crate::context::CoreContext;
use crate::credential_store::{
    forget_password_with_store, save_remembered_credential_with_store,
    try_load_remembered_credential_with_store,
};
use crate::db;
use crate::http_client::HbutClient;
use crate::identity::models::current_platform;
use crate::ports::CorePorts;
use crate::semester_catalog::{build_recent_semesters, current_semester_by_date};

/// 允许经统一分发器读写的本地 SQLite 缓存表白名单（与 HTTP Bridge 保持同源收口，防 SQL 注入）。
const ALLOWED_CACHE_TABLES: &[&str] = &[
    "grades_cache",
    "schedule_cache",
    "exams_cache",
    "studentinfo_cache",
    "calendar_cache",
    "ranking_cache",
    "academic_progress_cache",
    "training_plan_cache",
    "classroom_cache",
    "electricity_cache",
    "transaction_cache",
    "student_login_access_cache",
    "calendar_public_cache",
    "classroom_public_cache",
    "semesters_public_cache",
    "qxzkb_public_cache",
    "library_public_cache",
];

/// Phase 1 最小统一分发器支持的代表性核心命令清单（覆盖只读/配置/缓存/凭据鉴权四域）。
pub const SUPPORTED_COMMANDS: &[&str] = &[
    "core_health",
    "get_session_health",
    "get_semester_catalog",
    "get_local_cache",
    "set_local_cache",
    "save_saved_credential",
    "load_saved_credential",
    "clear_saved_credential",
];

/// 分发器结构化错误类型（稳定机器可读 `code` + 人类可读中文说明）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DispatchError {
    InvalidJsonArgs(String),
    InvalidParams(String),
    UnknownCommand(String),
    RuntimeError(String),
}

impl DispatchError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidJsonArgs(_) => "INVALID_JSON_ARGS",
            Self::InvalidParams(_) => "INVALID_PARAMS",
            Self::UnknownCommand(_) => "UNKNOWN_COMMAND",
            Self::RuntimeError(_) => "RUNTIME_ERROR",
        }
    }

    pub fn message(&self) -> &str {
        match self {
            Self::InvalidJsonArgs(msg)
            | Self::InvalidParams(msg)
            | Self::UnknownCommand(msg)
            | Self::RuntimeError(msg) => msg,
        }
    }
}

impl std::fmt::Display for DispatchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.code(), self.message())
    }
}

impl std::error::Error for DispatchError {}

/// 非 Tauri 宿主核心分发器实例（持有显式 `CoreContext` 与无水化 `HbutClient`）。
#[derive(Clone)]
pub struct CoreDispatcher {
    context: CoreContext,
    client: Arc<RwLock<HbutClient>>,
}

#[derive(Debug, Deserialize)]
struct CacheReadArgs {
    table: String,
    key: String,
}

#[derive(Debug, Deserialize)]
struct CacheWriteArgs {
    table: String,
    key: String,
    data: Value,
}

#[derive(Debug, Deserialize)]
struct SaveCredentialArgs {
    #[serde(alias = "studentId", alias = "accountKey")]
    account_key: String,
    password: String,
}

#[derive(Debug, Deserialize)]
struct AccountKeyArgs {
    #[serde(alias = "studentId", alias = "accountKey")]
    account_key: String,
}

#[derive(Debug, Serialize)]
struct DispatchEnvelope {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn is_allowed_cache_table(table: &str) -> bool {
    ALLOWED_CACHE_TABLES.contains(&table)
}

impl CoreDispatcher {
    /// 通过显式 `CorePorts` 初始化核心上下文、主数据库与 HTTP 客户端（完全脱离 Tauri）。
    pub fn new(ports: Arc<CorePorts>) -> Result<Self, String> {
        let context = CoreContext::from_ports(ports)?;
        db::init_db(context.db_path()).map_err(|e| format!("初始化核心数据库失败: {e}"))?;
        let client =
            HbutClient::new_unhydrated().map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
        Ok(Self {
            context,
            client: Arc::new(RwLock::new(client)),
        })
    }

    /// 返回绑定的核心运行时上下文。
    pub fn context(&self) -> &CoreContext {
        &self.context
    }

    /// 返回当前支持的命令列表。
    pub fn supported_commands() -> &'static [&'static str] {
        SUPPORTED_COMMANDS
    }

    /// 异步分发核心命令（结构化 `serde_json::Value` 入参/出参）。
    pub async fn invoke(&self, command: &str, args: Value) -> Result<Value, DispatchError> {
        match command.trim() {
            "core_health" => Ok(json!({
                "ready": true,
                "platform": current_platform(),
                "db_initialized": self.context.db_path().is_file(),
                "secret_store_persistent": self.context.ports().secrets.is_persistent_backend(),
                "supported_commands": SUPPORTED_COMMANDS,
            })),

            "get_session_health" => {
                let db_path = self.context.db_path().to_string_lossy().to_string();
                let service =
                    SessionService::new(ApplicationContext::new(Arc::clone(&self.client), db_path));
                Ok(service.health().await)
            }

            "get_semester_catalog" => {
                let current = current_semester_by_date();
                let recent = build_recent_semesters(&current);
                Ok(json!({
                    "current": current,
                    "semesters": recent,
                }))
            }

            "get_local_cache" => {
                let parsed: CacheReadArgs = serde_json::from_value(args)
                    .map_err(|e| DispatchError::InvalidParams(format!("缓存读取参数无效: {e}")))?;
                let table = parsed.table.trim();
                let key = parsed.key.trim();
                if table.is_empty() || key.is_empty() {
                    return Err(DispatchError::InvalidParams(
                        "table 和 key 不能为空".to_string(),
                    ));
                }
                if !is_allowed_cache_table(table) {
                    return Err(DispatchError::InvalidParams(format!(
                        "不允许访问缓存表: {table}"
                    )));
                }
                match db::get_cache(self.context.db_path(), table, key)
                    .map_err(|e| DispatchError::RuntimeError(format!("读取缓存失败: {e}")))?
                {
                    Some((data, sync_time)) => Ok(json!({
                        "found": true,
                        "data": data,
                        "sync_time": sync_time,
                    })),
                    None => Ok(json!({
                        "found": false,
                        "data": Value::Null,
                    })),
                }
            }

            "set_local_cache" => {
                let parsed: CacheWriteArgs = serde_json::from_value(args)
                    .map_err(|e| DispatchError::InvalidParams(format!("缓存写入参数无效: {e}")))?;
                let table = parsed.table.trim();
                let key = parsed.key.trim();
                if table.is_empty() || key.is_empty() {
                    return Err(DispatchError::InvalidParams(
                        "table 和 key 不能为空".to_string(),
                    ));
                }
                if !is_allowed_cache_table(table) {
                    return Err(DispatchError::InvalidParams(format!(
                        "不允许写入缓存表: {table}"
                    )));
                }
                db::save_cache(self.context.db_path(), table, key, &parsed.data)
                    .map_err(|e| DispatchError::RuntimeError(format!("写入缓存失败: {e}")))?;
                Ok(json!({
                    "saved": true,
                    "table": table,
                    "key": key,
                }))
            }

            "save_saved_credential" => {
                let parsed: SaveCredentialArgs = serde_json::from_value(args)
                    .map_err(|e| DispatchError::InvalidParams(format!("保存凭据参数无效: {e}")))?;
                let account_key = parsed.account_key.trim();
                if account_key.is_empty() || parsed.password.is_empty() {
                    return Err(DispatchError::InvalidParams(
                        "account_key 和 password 不能为空".to_string(),
                    ));
                }
                save_remembered_credential_with_store(
                    self.context.ports().secrets.as_ref(),
                    account_key,
                    &parsed.password,
                )
                .map_err(DispatchError::RuntimeError)?;
                Ok(json!({ "saved": true }))
            }

            "load_saved_credential" => {
                let parsed: AccountKeyArgs = serde_json::from_value(args)
                    .map_err(|e| DispatchError::InvalidParams(format!("读取凭据参数无效: {e}")))?;
                let account_key = parsed.account_key.trim();
                if account_key.is_empty() {
                    return Err(DispatchError::InvalidParams(
                        "account_key 不能为空".to_string(),
                    ));
                }
                let secret = try_load_remembered_credential_with_store(
                    self.context.ports().secrets.as_ref(),
                    account_key,
                )
                .map_err(DispatchError::RuntimeError)?;
                Ok(json!({
                    "found": secret.is_some(),
                    "password": secret,
                }))
            }

            "clear_saved_credential" => {
                let parsed: AccountKeyArgs = serde_json::from_value(args)
                    .map_err(|e| DispatchError::InvalidParams(format!("清理凭据参数无效: {e}")))?;
                let account_key = parsed.account_key.trim();
                if account_key.is_empty() {
                    return Err(DispatchError::InvalidParams(
                        "account_key 不能为空".to_string(),
                    ));
                }
                forget_password_with_store(self.context.ports().secrets.as_ref(), account_key)
                    .map_err(DispatchError::RuntimeError)?;
                Ok(json!({ "cleared": true }))
            }

            other => Err(DispatchError::UnknownCommand(format!(
                "未注册的非 Tauri 核心命令: {other}"
            ))),
        }
    }

    /// 面向 NAPI / C-ABI / WebView 桥接的字符串分发入口（永不 panic，固定返回标准 JSON 信封）。
    pub async fn invoke_json(&self, command: &str, args_json: &str) -> String {
        let trimmed = args_json.trim();
        let args = if trimmed.is_empty() {
            json!({})
        } else {
            match serde_json::from_str::<Value>(trimmed) {
                Ok(value) => value,
                Err(err) => {
                    return encode_error(&DispatchError::InvalidJsonArgs(format!(
                        "JSON 参数解析失败: {err}"
                    )));
                }
            }
        };

        match self.invoke(command, args).await {
            Ok(data) => encode_ok(data),
            Err(err) => encode_error(&err),
        }
    }
}

fn encode_ok(data: Value) -> String {
    serde_json::to_string(&DispatchEnvelope {
        ok: true,
        data: Some(data),
        code: None,
        error: None,
    })
    .unwrap_or_else(|_| r#"{"ok":false,"code":"RUNTIME_ERROR","error":"序列化响应失败"}"#.into())
}

fn encode_error(err: &DispatchError) -> String {
    serde_json::to_string(&DispatchEnvelope {
        ok: false,
        data: None,
        code: Some(err.code()),
        error: Some(err.message().to_string()),
    })
    .unwrap_or_else(|_| r#"{"ok":false,"code":"RUNTIME_ERROR","error":"序列化错误失败"}"#.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::testing::{
        FailingSecretStore, NoopHostBridge, StaticModuleHost, TempDirRuntimePaths,
    };

    #[tokio::test]
    async fn core_dispatcher_handles_health_catalog_cache_and_credentials_without_tauri() {
        let temp = tempfile::tempdir().expect("创建临时目录失败");
        let ports = Arc::new(CorePorts::for_testing(temp.path()));
        let dispatcher = CoreDispatcher::new(ports).expect("初始化分发器失败");

        // 1. core_health 与 get_session_health
        let health = dispatcher
            .invoke("core_health", json!({}))
            .await
            .expect("core_health 应成功");
        assert_eq!(health["ready"], Value::Bool(true));
        assert_eq!(health["db_initialized"], Value::Bool(true));
        assert_eq!(health["secret_store_persistent"], Value::Bool(true));

        let session_health = dispatcher
            .invoke("get_session_health", json!({}))
            .await
            .expect("get_session_health 应成功");
        assert!(session_health.is_object());

        // 2. 只读学期目录
        let catalog = dispatcher
            .invoke("get_semester_catalog", json!({}))
            .await
            .expect("get_semester_catalog 应成功");
        assert!(catalog["current"].as_str().is_some_and(|s| !s.is_empty()));
        assert!(catalog["semesters"]
            .as_array()
            .is_some_and(|items| !items.is_empty()));

        // 3. 本地 SQLite 缓存读写（使用显式隔离路径）
        let write_res = dispatcher
            .invoke(
                "set_local_cache",
                json!({
                    "table": "grades_cache",
                    "key": "2024001484",
                    "data": { "items": [{ "course": "数据结构", "score": "95" }] }
                }),
            )
            .await
            .expect("写入缓存应成功");
        assert_eq!(write_res["saved"], Value::Bool(true));

        let read_res = dispatcher
            .invoke(
                "get_local_cache",
                json!({ "table": "grades_cache", "key": "2024001484" }),
            )
            .await
            .expect("读取缓存应成功");
        assert_eq!(read_res["found"], Value::Bool(true));
        assert_eq!(read_res["data"]["items"][0]["course"], "数据结构");

        // 4. 非白名单缓存表必须被拦截（防 SQL 注入）
        let bad_table = dispatcher
            .invoke(
                "get_local_cache",
                json!({ "table": "sqlite_master; DROP TABLE grades_cache", "key": "x" }),
            )
            .await
            .expect_err("非法缓存表必须被拒绝");
        assert_eq!(bad_table.code(), "INVALID_PARAMS");

        // 5. 安全凭据经注入 SecretStore 往返（不触碰宿主机 OS keyring；使用真实 hbut: 账户键契约）
        let bad_key = dispatcher
            .invoke(
                "save_saved_credential",
                json!({ "account_key": "2024001484", "password": "smoke-secret-value" }),
            )
            .await
            .expect_err("缺少合法前缀的账户键应被 credential_store 拒绝");
        assert_eq!(bad_key.code(), "RUNTIME_ERROR");

        dispatcher
            .invoke(
                "save_saved_credential",
                json!({ "account_key": "hbut:2024001484", "password": "smoke-secret-value" }),
            )
            .await
            .expect("保存凭据应成功");
        let loaded = dispatcher
            .invoke(
                "load_saved_credential",
                json!({ "account_key": "hbut:2024001484" }),
            )
            .await
            .expect("读取凭据应成功");
        assert_eq!(loaded["found"], Value::Bool(true));
        assert_eq!(loaded["password"], "smoke-secret-value");

        dispatcher
            .invoke(
                "clear_saved_credential",
                json!({ "account_key": "hbut:2024001484" }),
            )
            .await
            .expect("清理凭据应成功");
        let after_clear = dispatcher
            .invoke(
                "load_saved_credential",
                json!({ "account_key": "hbut:2024001484" }),
            )
            .await
            .expect("清理后读取应成功");
        assert_eq!(after_clear["found"], Value::Bool(false));
    }

    #[tokio::test]
    async fn invoke_json_returns_structured_envelopes_for_errors_and_fail_closed_secrets() {
        let temp = tempfile::tempdir().expect("创建临时目录失败");
        let ports = Arc::new(CorePorts::new(
            Arc::new(TempDirRuntimePaths::new(temp.path())),
            Arc::new(FailingSecretStore::new("模拟 HUKS 未就绪")),
            Arc::new(NoopHostBridge::new()),
            Arc::new(StaticModuleHost::new(temp.path().join("modules"))),
        ));
        let dispatcher = CoreDispatcher::new(ports).expect("初始化分发器失败");

        // 非法 JSON 参数
        let bad_json: Value =
            serde_json::from_str(&dispatcher.invoke_json("core_health", "{not-json").await)
                .expect("信封必为合法 JSON");
        assert_eq!(bad_json["ok"], Value::Bool(false));
        assert_eq!(bad_json["code"], "INVALID_JSON_ARGS");

        // 未知命令
        let unknown: Value =
            serde_json::from_str(&dispatcher.invoke_json("no_such_command", "{}").await)
                .expect("信封必为合法 JSON");
        assert_eq!(unknown["ok"], Value::Bool(false));
        assert_eq!(unknown["code"], "UNKNOWN_COMMAND");

        // fail-closed SecretStore
        let failed_save: Value = serde_json::from_str(
            &dispatcher
                .invoke_json(
                    "save_saved_credential",
                    r#"{"account_key":"hbut:2024001484","password":"pw"}"#,
                )
                .await,
        )
        .expect("信封必为合法 JSON");
        assert_eq!(failed_save["ok"], Value::Bool(false));
        assert_eq!(failed_save["code"], "RUNTIME_ERROR");
    }
}
