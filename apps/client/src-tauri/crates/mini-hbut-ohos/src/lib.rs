//! Mini-HBUT HarmonyOS NEXT（OHOS）异步 NAPI 与内存态 Scheme 桥接原生模块（#1484 / #1499）。
//!
//! ## 架构职责边界
//! - 严格零 `tauri` / `tauri-plugin-*` 依赖，仅复用 `mini-hbut-core`（含分域 `CoreDispatcher` 与内存态
//!   `InMemorySchemeBridge`）；
//! - 提供非阻塞异步命令派发（Tokio 多线程后台池 + `catch_unwind` panic 边界），避免阻塞 ArkUI 主线程；
//! - 提供进程内内存态协议路由转发（`tower::ServiceExt::oneshot`，零明文 TCP 回环端口），
//!   直接承接 ArkWeb `WebSchemeHandler` 的 `minihbut-app://localhost` 请求；
//! - 支持动态热注册 ArkTS 宿主回调（`SecretStore` 与 `HostBridge`），并保留 Phase 1 C ABI 符号向后兼容。

pub mod bridge_protocol;
pub mod c_abi;
pub mod host;
#[cfg(target_env = "ohos")]
pub mod napi_bridge;
pub mod runtime;

pub use bridge_protocol::{
    CallbackHostBridge, CallbackSecretStore, HostBridgeOpRequest, HostBridgeOpResponse,
    JsonFireAndForgetCallback, JsonHostCallback, SecretStoreOpRequest, SecretStoreOpResponse,
};
pub use c_abi::{
    mini_hbut_ohos_dispatch_scheme_request, mini_hbut_ohos_free_string, mini_hbut_ohos_init_core,
    mini_hbut_ohos_invoke_command,
};
pub use host::{
    DynamicOhosHostBridge, DynamicOhosSecretStore, OhosHostBridgePlaceholder,
    OhosMemorySecretStore, OhosModuleHost, OhosRuntimePaths,
};
pub use runtime::{
    clear_registered_host_bridge, clear_registered_secret_store, dispatch_scheme_request,
    dispatch_scheme_request_async, get_bridge_session_token, init_core, init_core_with_ports,
    init_core_with_secret_store, invoke_command, invoke_command_async, register_host_bridge,
    register_secret_store, reset_all, reset_core, spawn_dispatch_scheme_request,
    spawn_invoke_command, OhosInitConfig, OhosInitStatus,
};

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::ffi::{CStr, CString};
    use std::path::PathBuf;
    use std::sync::{mpsc, Arc, Mutex, OnceLock};
    use std::time::Duration;

    use mini_hbut_core::ports::{HostBridge, SecretStore};
    use mini_hbut_core::scheme_bridge::SchemeResponse;
    use serde_json::Value;

    use super::*;

    /// 串行保护全局 `ACTIVE_CORE` 与动态宿主桥的测试锁，防止并发单测互相干扰。
    static TEST_GUARD: OnceLock<Mutex<()>> = OnceLock::new();

    fn lock_test() -> std::sync::MutexGuard<'static, ()> {
        TEST_GUARD
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn init_isolated(temp: &tempfile::TempDir) -> OhosInitStatus {
        init_core(OhosInitConfig {
            data_dir: temp
                .path()
                .join("sandbox_data")
                .to_string_lossy()
                .to_string(),
            cache_dir: temp
                .path()
                .join("sandbox_cache")
                .to_string_lossy()
                .to_string(),
            extra_trusted_origins: vec![],
        })
        .expect("init_core 应成功")
    }

    #[test]
    fn host_smoke_covers_uninitialized_init_dispatch_cache_credentials_and_errors() {
        let _guard = lock_test();
        reset_all();

        let uninit: Value =
            serde_json::from_str(&invoke_command("core_health", "{}")).expect("合法 JSON");
        assert_eq!(uninit["ok"], Value::Bool(false));
        assert_eq!(uninit["code"], "NOT_INITIALIZED");

        let temp = tempfile::tempdir().expect("tempdir");
        let status = init_isolated(&temp);
        assert!(status.ready);
        assert!(status.scheme_bridge_ready);
        assert!(
            !status.secret_store_persistent,
            "未注册硬件密钥回调时应诚实报告非持久化"
        );
        assert!(PathBuf::from(&status.db_path).is_file());

        let health: Value =
            serde_json::from_str(&invoke_command("core_health", "{}")).expect("health json");
        assert_eq!(health["ok"], Value::Bool(true));
        assert_eq!(health["data"]["ready"], Value::Bool(true));

        let catalog: Value = serde_json::from_str(&invoke_command("get_semester_catalog", ""))
            .expect("catalog json");
        assert_eq!(catalog["ok"], Value::Bool(true));
        assert!(catalog["data"]["semesters"]
            .as_array()
            .is_some_and(|arr| !arr.is_empty()));

        let set_resp: Value = serde_json::from_str(&invoke_command(
            "set_local_cache",
            r#"{"table":"schedule_cache","key":"2024001484","data":{"courses":["高数"]}}"#,
        ))
        .expect("set json");
        assert_eq!(set_resp["ok"], Value::Bool(true));

        let get_resp: Value = serde_json::from_str(&invoke_command(
            "get_local_cache",
            r#"{"table":"schedule_cache","key":"2024001484"}"#,
        ))
        .expect("get json");
        assert_eq!(get_resp["ok"], Value::Bool(true));
        assert_eq!(get_resp["data"]["found"], Value::Bool(true));
        assert_eq!(get_resp["data"]["data"]["courses"][0], "高数");

        let bad_table: Value = serde_json::from_str(&invoke_command(
            "get_local_cache",
            r#"{"table":"users","key":"2024001484"}"#,
        ))
        .expect("bad table json");
        assert_eq!(bad_table["ok"], Value::Bool(false));
        assert_eq!(bad_table["code"], "INVALID_PARAMS");

        let unknown: Value =
            serde_json::from_str(&invoke_command("unknown_cmd", "{}")).expect("unknown json");
        assert_eq!(unknown["ok"], Value::Bool(false));
        assert_eq!(unknown["code"], "UNKNOWN_COMMAND");

        let bad_json: Value =
            serde_json::from_str(&invoke_command("core_health", "{broken")).expect("bad json");
        assert_eq!(bad_json["ok"], Value::Bool(false));
        assert_eq!(bad_json["code"], "INVALID_JSON_ARGS");

        reset_all();
    }

    #[test]
    fn async_spawn_handles_high_concurrency_without_blocking_caller_thread() {
        let _guard = lock_test();
        reset_all();

        let temp = tempfile::tempdir().expect("tempdir");
        let _ = init_isolated(&temp);

        let total = 24usize;
        let (tx, rx) = mpsc::channel::<(usize, String)>();
        for idx in 0..total {
            let sender = tx.clone();
            let args = serde_json::json!({
                "table": "schedule_cache",
                "key": format!("concurrent_{idx}"),
                "data": { "slot": idx }
            })
            .to_string();
            spawn_invoke_command("set_local_cache".to_string(), args, move |resp| {
                let _ = sender.send((idx, resp));
            });
        }
        drop(tx);

        let mut completed = 0usize;
        for (_, resp_str) in rx {
            let resp: Value = serde_json::from_str(&resp_str).expect("valid json");
            assert_eq!(resp["ok"], Value::Bool(true), "并发写入应成功: {resp_str}");
            completed += 1;
        }
        assert_eq!(completed, total);

        // 同时并发通过异步 Scheme Bridge 派发 /health 与 /semesters
        let token = get_bridge_session_token().expect("bridge token");
        let (stx, srx) = mpsc::channel::<Value>();
        for idx in 0..12usize {
            let sender = stx.clone();
            let req_json = if idx % 2 == 0 {
                serde_json::json!({
                    "method": "GET",
                    "path": "minihbut-app://localhost/bridge/health"
                })
                .to_string()
            } else {
                serde_json::json!({
                    "method": "GET",
                    "path": "/semesters",
                    "headers": {
                        "Origin": "minihbut-app://localhost",
                        "Authorization": format!("Bearer {token}")
                    }
                })
                .to_string()
            };
            spawn_dispatch_scheme_request(req_json, move |raw| {
                let val: Value = serde_json::from_str(&raw).expect("scheme json");
                let _ = sender.send(val);
            });
        }
        drop(stx);

        let mut scheme_ok = 0usize;
        while let Ok(val) = srx.recv_timeout(Duration::from_secs(5)) {
            assert_eq!(val["ok"], Value::Bool(true));
            assert_eq!(val["data"]["status"], 200);
            scheme_ok += 1;
        }
        assert_eq!(scheme_ok, 12);

        reset_all();
    }

    #[test]
    fn host_callbacks_hot_register_secret_store_host_bridge_and_catch_panics() {
        let _guard = lock_test();
        reset_all();

        let temp = tempfile::tempdir().expect("tempdir");
        let _ = init_isolated(&temp);

        // 1. 通过 CallbackSecretStore 模拟 ArkTS Asset Store Kit 硬件持久化存储热注入
        let backing = Arc::new(Mutex::new(BTreeMap::<(String, String), String>::new()));
        let backing_clone = Arc::clone(&backing);
        let secret_cb: JsonHostCallback = Arc::new(move |raw_req: &str| {
            let req: SecretStoreOpRequest =
                serde_json::from_str(raw_req).map_err(|e| format!("bad req: {e}"))?;
            let mut map = backing_clone.lock().map_err(|e| format!("lock err: {e}"))?;
            let key = (req.service, req.account);
            match req.op.as_str() {
                "get" => match map.get(&key) {
                    Some(v) => Ok(
                        serde_json::json!({ "ok": true, "found": true, "value": v }).to_string()
                    ),
                    None => Ok(serde_json::json!({ "ok": true, "found": false }).to_string()),
                },
                "set" => {
                    map.insert(key, req.value.unwrap_or_default());
                    Ok(serde_json::json!({ "ok": true }).to_string())
                }
                "delete" => {
                    map.remove(&key);
                    Ok(serde_json::json!({ "ok": true }).to_string())
                }
                other => Ok(
                    serde_json::json!({ "ok": false, "error": format!("unknown op {other}") })
                        .to_string(),
                ),
            }
        });
        register_secret_store(Arc::new(CallbackSecretStore::new(secret_cb, true)));

        let saved: Value = serde_json::from_str(&invoke_command(
            "save_saved_credential",
            r#"{"account_key":"hbut:2024999999","password":"hardware-backed-secret"}"#,
        ))
        .expect("save cred");
        assert_eq!(saved["ok"], Value::Bool(true));

        let loaded: Value = serde_json::from_str(&invoke_command(
            "load_saved_credential",
            r#"{"account_key":"hbut:2024999999"}"#,
        ))
        .expect("load cred");
        assert_eq!(loaded["ok"], Value::Bool(true));
        assert_eq!(loaded["data"]["password"], "hardware-backed-secret");

        // 2. 通过 CallbackHostBridge 模拟 ArkTS 原生外链/通知/小组件回调热注入
        let captured_ops = Arc::new(Mutex::new(Vec::<HostBridgeOpRequest>::new()));
        let ops_clone = Arc::clone(&captured_ops);
        let host_cb: JsonHostCallback = Arc::new(move |raw_req: &str| {
            let req: HostBridgeOpRequest =
                serde_json::from_str(raw_req).map_err(|e| format!("bad host req: {e}"))?;
            if let Ok(mut list) = ops_clone.lock() {
                list.push(req);
            }
            Ok(serde_json::json!({ "ok": true }).to_string())
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(host_cb, None)));

        let open_resp: Value = serde_json::from_str(&invoke_command(
            "open_external_url",
            r#"{"url":"https://hbut.6661111.xyz/privacy"}"#,
        ))
        .expect("open url");
        assert_eq!(open_resp["ok"], Value::Bool(true));

        let widget_resp: Value = serde_json::from_str(&invoke_command(
            "write_widget_snapshot",
            r#"{"snapshotJson":"{\"courses\":[]}"}"#,
        ))
        .expect("widget");
        assert_eq!(widget_resp["ok"], Value::Bool(true));

        let ops = captured_ops.lock().expect("ops lock");
        assert_eq!(ops.len(), 2);
        assert_eq!(ops[0].op, "open_external_url");
        assert_eq!(
            ops[0].url.as_deref(),
            Some("https://hbut.6661111.xyz/privacy")
        );
        assert_eq!(ops[1].op, "write_widget_snapshot");
        drop(ops);

        // 3. Panic 安全边界验证：注入会 panic 的 SecretStore 回调，必须返回结构化 PANIC 信封而非崩溃
        struct PanickingSecretStore;
        impl SecretStore for PanickingSecretStore {
            fn get_secret(&self, _: &str, _: &str) -> Result<Option<String>, String> {
                panic!("simulated native keystore panic")
            }
            fn set_secret(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
                panic!("simulated native keystore panic")
            }
            fn delete_secret(&self, _: &str, _: &str) -> Result<(), String> {
                panic!("simulated native keystore panic")
            }
            fn is_persistent_backend(&self) -> bool {
                false
            }
        }
        register_secret_store(Arc::new(PanickingSecretStore));
        let panic_resp: Value = serde_json::from_str(&invoke_command(
            "load_saved_credential",
            r#"{"account_key":"hbut:2024999999"}"#,
        ))
        .expect("panic envelope");
        assert_eq!(panic_resp["ok"], Value::Bool(false));
        assert_eq!(panic_resp["code"], "PANIC");

        // 4. Fail-closed 验证：回调返回 ok=false 时必须明确透传错误
        let failing_cb: JsonHostCallback = Arc::new(|_| {
            Ok(serde_json::json!({ "ok": false, "error": "HUKS 硬件密钥库未解锁" }).to_string())
        });
        let failing_bridge = CallbackHostBridge::new(failing_cb, None);
        let err = failing_bridge
            .open_external_url("https://hbut.6661111.xyz")
            .expect_err("应 fail closed");
        assert!(err.contains("HUKS 硬件密钥库未解锁"));

        reset_all();
    }

    #[test]
    fn in_memory_scheme_bridge_dispatches_exports_auth_and_c_abi_end_to_end() {
        let _guard = lock_test();
        reset_all();

        let temp = tempfile::tempdir().expect("tempdir");
        let cfg = serde_json::json!({
            "dataDir": temp.path().join("c_data").to_string_lossy().to_string(),
            "cacheDir": temp.path().join("c_cache").to_string_lossy().to_string(),
        })
        .to_string();
        let c_cfg = CString::new(cfg).expect("cstring");
        // SAFETY: 有效 NUL 结尾 CString。
        let init_ptr = unsafe { mini_hbut_ohos_init_core(c_cfg.as_ptr()) };
        assert!(!init_ptr.is_null());
        let init_str = unsafe { CStr::from_ptr(init_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        unsafe { mini_hbut_ohos_free_string(init_ptr) };
        let init_json: Value = serde_json::from_str(&init_str).expect("init json");
        assert_eq!(init_json["ok"], Value::Bool(true));
        assert_eq!(init_json["data"]["scheme_bridge_ready"], Value::Bool(true));

        // 写入导出的 ICS 文件，经 C ABI 内存态 Scheme Bridge 读取（全程零 TCP 端口）
        let export_dir = temp.path().join("c_cache").join("exports");
        std::fs::create_dir_all(&export_dir).expect("mkdir exports");
        std::fs::write(
            export_dir.join("ohos_test.ics"),
            "BEGIN:VCALENDAR\r\nSUMMARY:OHOS\r\nEND:VCALENDAR\r\n",
        )
        .expect("write ics");

        let scheme_req = serde_json::json!({
            "method": "GET",
            "path": "minihbut-app://localhost/bridge/exports/ohos_test.ics"
        })
        .to_string();
        let c_req = CString::new(scheme_req).expect("req cstring");
        // SAFETY: 有效 NUL 结尾 CString。
        let scheme_ptr = unsafe { mini_hbut_ohos_dispatch_scheme_request(c_req.as_ptr()) };
        assert!(!scheme_ptr.is_null());
        let scheme_str = unsafe { CStr::from_ptr(scheme_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        unsafe { mini_hbut_ohos_free_string(scheme_ptr) };

        let scheme_json: Value = serde_json::from_str(&scheme_str).expect("scheme json");
        assert_eq!(scheme_json["ok"], Value::Bool(true));
        let scheme_resp: SchemeResponse =
            serde_json::from_value(scheme_json["data"].clone()).expect("scheme response");
        assert_eq!(scheme_resp.status, 200);
        let decoded = scheme_resp.decode_body().expect("decode b64");
        assert!(String::from_utf8(decoded)
            .expect("utf8")
            .contains("SUMMARY:OHOS"));

        // 未携带令牌访问受保护路由必须 401
        let unauth_resp: Value = serde_json::from_str(&dispatch_scheme_request(
            r#"{"method":"GET","path":"/semesters","headers":{"Origin":"minihbut-app://localhost"}}"#,
        ))
        .expect("unauth json");
        assert_eq!(unauth_resp["ok"], Value::Bool(true));
        assert_eq!(unauth_resp["data"]["status"], 401);

        // 空指针防御
        // SAFETY: 刻意传入空指针验证防御逻辑。
        let null_scheme_ptr = unsafe { mini_hbut_ohos_dispatch_scheme_request(std::ptr::null()) };
        let null_scheme_str = unsafe { CStr::from_ptr(null_scheme_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        unsafe { mini_hbut_ohos_free_string(null_scheme_ptr) };
        let null_json: Value = serde_json::from_str(&null_scheme_str).expect("null json");
        assert_eq!(null_json["ok"], Value::Bool(false));
        assert_eq!(null_json["code"], "INVALID_PARAMS");

        reset_all();
    }
}
