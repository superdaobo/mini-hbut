//! Rust ↔ HarmonyOS ArkTS 宿主回调统一 JSON 协议与适配器（#1499）。
//!
//! 全平台纯 Rust 实现，可在 Windows/macOS/Linux 宿主机上 100% 单元测试协议编解码、
//! fail-closed 错误透传与并发安全，并在 `target_env = "ohos"` 上由 NAPI `ThreadsafeFunction` 驱动。

use std::sync::Arc;

use mini_hbut_core::ports::{HostBridge, SecretStore};
use serde::{Deserialize, Serialize};

/// 通用宿主同步 JSON 回调句柄（输入操作 JSON，返回响应 JSON）。
pub type JsonHostCallback = Arc<dyn Fn(&str) -> Result<String, String> + Send + Sync>;

/// 通用宿主单向异步通知回调句柄（用于 `emit_event` 等无需阻塞等待返回值的事件）。
pub type JsonFireAndForgetCallback = Arc<dyn Fn(&str) -> Result<(), String> + Send + Sync>;

/// 发送至 ArkTS 侧 `SecretStore` 回调的请求契约。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreOpRequest {
    pub op: String,
    pub service: String,
    pub account: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

/// ArkTS 侧 `SecretStore` 回调返回的标准响应契约。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreOpResponse {
    pub ok: bool,
    #[serde(default)]
    pub found: bool,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

/// 发送至 ArkTS 侧 `HostBridge` 回调的请求契约。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostBridgeOpRequest {
    pub op: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload_json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,
}

/// ArkTS 侧 `HostBridge` 回调返回的标准响应契约。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostBridgeOpResponse {
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
}

/// 基于 JSON 回调实现的 `SecretStore`（对接 ArkTS `Asset Store Kit` / `HUKS` 或宿主机测试替身）。
///
/// 严格执行 fail-closed 契约：
/// - 空 `service` / `account` 直接返回错误；
/// - 宿主回调异常、非 JSON 响应、`ok: false` 或 `found: true` 但缺少 `value` 均严格返回 `Err`，
///   绝不静默吞错或将后端故障伪装为凭据不存在。
pub struct CallbackSecretStore {
    callback: JsonHostCallback,
    persistent: bool,
}

/// 语义别名：由鸿蒙宿主（`HardwareSecretStore.ets` / `Asset Store Kit`）注入的持久化硬件凭据存储。
pub type OhosHostSecretStore = CallbackSecretStore;

impl CallbackSecretStore {
    pub fn new(callback: JsonHostCallback, persistent: bool) -> Self {
        Self {
            callback,
            persistent,
        }
    }

    fn validate_slot(service: &str, account: &str) -> Result<(String, String), String> {
        let s = service.trim();
        let a = account.trim();
        if s.is_empty() || a.is_empty() {
            return Err("SecretStore service 和 account 不能为空".to_string());
        }
        Ok((s.to_string(), a.to_string()))
    }

    fn execute(&self, req: &SecretStoreOpRequest) -> Result<SecretStoreOpResponse, String> {
        let req_json =
            serde_json::to_string(req).map_err(|e| format!("序列化 SecretStore 请求失败: {e}"))?;
        let raw_resp = (self.callback)(&req_json)?;
        let resp: SecretStoreOpResponse = serde_json::from_str(&raw_resp)
            .map_err(|e| format!("解析宿主 SecretStore 响应 JSON 失败: {e}"))?;
        if !resp.ok {
            return Err(resp
                .error
                .unwrap_or_else(|| format!("宿主 SecretStore 操作 '{}' 返回失败", req.op)));
        }
        Ok(resp)
    }

    /// 通知宿主清空当前应用命名空间下的全部硬件凭据（用于注销或一键清除全部本地数据）。
    pub fn clear_all_secrets(&self) -> Result<(), String> {
        let _ = self.execute(&SecretStoreOpRequest {
            op: "clear_all".to_string(),
            service: "*".to_string(),
            account: "*".to_string(),
            value: None,
        })?;
        Ok(())
    }
}

impl SecretStore for CallbackSecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let (service, account) = Self::validate_slot(service, account)?;
        let resp = self.execute(&SecretStoreOpRequest {
            op: "get".to_string(),
            service,
            account,
            value: None,
        })?;
        if resp.found {
            match resp.value {
                Some(v) => Ok(Some(v)),
                None => Err("宿主 SecretStore 声明 found=true 但缺少 value 字段".to_string()),
            }
        } else {
            Ok(None)
        }
    }

    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        let (service, account) = Self::validate_slot(service, account)?;
        let _ = self.execute(&SecretStoreOpRequest {
            op: "set".to_string(),
            service,
            account,
            value: Some(value.to_string()),
        })?;
        Ok(())
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        let (service, account) = Self::validate_slot(service, account)?;
        let _ = self.execute(&SecretStoreOpRequest {
            op: "delete".to_string(),
            service,
            account,
            value: None,
        })?;
        Ok(())
    }

    fn is_persistent_backend(&self) -> bool {
        self.persistent
    }
}

/// 基于 JSON 回调实现的 `HostBridge`（对接 ArkTS 外链、通知、提醒、桌面卡片与事件总线）。
pub struct CallbackHostBridge {
    sync_callback: JsonHostCallback,
    event_callback: Option<JsonFireAndForgetCallback>,
}

impl CallbackHostBridge {
    pub fn new(
        sync_callback: JsonHostCallback,
        event_callback: Option<JsonFireAndForgetCallback>,
    ) -> Self {
        Self {
            sync_callback,
            event_callback,
        }
    }

    fn execute_sync(&self, req: &HostBridgeOpRequest) -> Result<(), String> {
        let req_json =
            serde_json::to_string(req).map_err(|e| format!("序列化 HostBridge 请求失败: {e}"))?;
        let raw_resp = (self.sync_callback)(&req_json)?;
        let resp: HostBridgeOpResponse = serde_json::from_str(&raw_resp)
            .map_err(|e| format!("解析宿主 HostBridge 响应 JSON 失败: {e}"))?;
        if !resp.ok {
            return Err(resp
                .error
                .unwrap_or_else(|| format!("宿主 HostBridge 操作 '{}' 返回失败", req.op)));
        }
        Ok(())
    }
}

impl HostBridge for CallbackHostBridge {
    fn open_external_url(&self, url: &str) -> Result<(), String> {
        self.execute_sync(&HostBridgeOpRequest {
            op: "open_external_url".to_string(),
            url: Some(url.to_string()),
            title: None,
            body: None,
            payload_json: None,
            kind: None,
            event: None,
        })
    }

    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String> {
        self.execute_sync(&HostBridgeOpRequest {
            op: "send_local_notification".to_string(),
            url: None,
            title: Some(title.to_string()),
            body: Some(body.to_string()),
            payload_json: payload.map(str::to_string),
            kind: None,
            event: None,
        })
    }

    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String> {
        self.execute_sync(&HostBridgeOpRequest {
            op: "schedule_local_notification".to_string(),
            url: None,
            title: None,
            body: None,
            payload_json: Some(req_json.to_string()),
            kind: None,
            event: None,
        })
    }

    fn cancel_local_notifications(&self, ids_json: &str) -> Result<(), String> {
        self.execute_sync(&HostBridgeOpRequest {
            op: "cancel_local_notifications".to_string(),
            url: None,
            title: None,
            body: None,
            payload_json: Some(ids_json.to_string()),
            kind: None,
            event: None,
        })
    }

    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String> {
        self.execute_sync(&HostBridgeOpRequest {
            op: "write_widget_snapshot".to_string(),
            url: None,
            title: None,
            body: None,
            payload_json: Some(payload_json.to_string()),
            kind: Some(kind.to_string()),
            event: None,
        })
    }

    fn emit_event(&self, event: &str, payload_json: &str) -> Result<(), String> {
        let req = HostBridgeOpRequest {
            op: "emit_event".to_string(),
            url: None,
            title: None,
            body: None,
            payload_json: Some(payload_json.to_string()),
            kind: None,
            event: Some(event.to_string()),
        };
        if let Some(fire) = &self.event_callback {
            let req_json = serde_json::to_string(&req)
                .map_err(|e| format!("序列化 emit_event 请求失败: {e}"))?;
            return fire(&req_json);
        }
        self.execute_sync(&req)
    }
}
