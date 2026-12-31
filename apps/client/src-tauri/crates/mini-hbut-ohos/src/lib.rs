//! Mini-HBUT HarmonyOS NEXT（OHOS）异步 NAPI 与内存态 Scheme 桥接原生模块（#1484 / #1499）。
//!
//! ## 架构职责边界
//! - 严格零 `tauri` / `tauri-plugin-*` 依赖，仅复用 `mini-hbut-core`（含分域 `CoreDispatcher` 与内存态
//!   `InMemorySchemeBridge`）；
//! - 提供非阻塞异步命令派发（Tokio 多线程后台池 + `catch_unwind` panic 边界），避免阻塞 ArkUI 主线程；
//! - 提供进程内内存态协议路由转发（`tower::ServiceExt::oneshot`，零明文 TCP 回环端口），
//!   直接承接 ArkWeb `WebSchemeHandler` 的 `minihbut-app://localhost` 请求；
//! - 支持动态热注册 ArkTS 宿主回调（`SecretStore` 与 `HostBridge`），并保留 Phase 1 C ABI 符号向后兼容。

#[cfg(target_env = "ohos")]
pub mod arkweb_native;
pub mod bridge_protocol;
pub mod c_abi;
pub mod host;
#[cfg(target_env = "ohos")]
pub mod napi_bridge;
pub mod runtime;
pub mod telemetry_queue;

pub use bridge_protocol::{
    CallbackHostBridge, CallbackSecretStore, HostBridgeOpRequest, HostBridgeOpResponse,
    JsonFireAndForgetCallback, JsonHostCallback, OhosHostSecretStore, SecretStoreOpRequest,
    SecretStoreOpResponse,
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
    dispatch_scheme_request_async, dispatch_scheme_request_raw_async, get_bridge_session_token,
    init_core, init_core_with_ports, init_core_with_secret_store, invoke_command,
    invoke_command_async, is_secret_store_persistent, register_host_bridge, register_secret_store,
    reset_all, reset_core, run_background_silent_check, run_background_silent_check_async,
    spawn_dispatch_scheme_request, spawn_invoke_command, try_invoke_command_fast, OhosInitConfig,
    OhosInitStatus,
};
pub use telemetry_queue::telemetry_queue_metrics;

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

    /// 构造模拟 HarmonyOS Asset Store Kit 跨进程持久化文件 Vault 的回调，
    /// 验证实例 A 写入 -> 销毁内存 -> 实例 B 冷启动回读的真实持久化链路（#1501）。
    fn make_persistent_file_vault_callback(vault_file: PathBuf) -> JsonHostCallback {
        let lock = Arc::new(Mutex::new(()));
        Arc::new(move |raw_req: &str| {
            let _guard = lock.lock().map_err(|e| format!("vault lock: {e}"))?;
            let req: SecretStoreOpRequest =
                serde_json::from_str(raw_req).map_err(|e| format!("bad req: {e}"))?;
            let mut entries: BTreeMap<String, String> = if vault_file.is_file() {
                let text =
                    std::fs::read_to_string(&vault_file).map_err(|e| format!("read vault: {e}"))?;
                serde_json::from_str(&text).unwrap_or_default()
            } else {
                BTreeMap::new()
            };
            let composite_key = format!("{}:{}", req.service, req.account);
            match req.op.as_str() {
                "get" => match entries.get(&composite_key) {
                    Some(v) => Ok(
                        serde_json::json!({ "ok": true, "found": true, "value": v }).to_string()
                    ),
                    None => Ok(serde_json::json!({ "ok": true, "found": false }).to_string()),
                },
                "set" => {
                    entries.insert(composite_key, req.value.unwrap_or_default());
                    let serialized = serde_json::to_string(&entries)
                        .map_err(|e| format!("encode vault: {e}"))?;
                    std::fs::write(&vault_file, serialized)
                        .map_err(|e| format!("write vault: {e}"))?;
                    Ok(serde_json::json!({ "ok": true }).to_string())
                }
                "delete" => {
                    entries.remove(&composite_key);
                    let serialized = serde_json::to_string(&entries)
                        .map_err(|e| format!("encode vault: {e}"))?;
                    std::fs::write(&vault_file, serialized)
                        .map_err(|e| format!("write vault: {e}"))?;
                    Ok(serde_json::json!({ "ok": true }).to_string())
                }
                "clear_all" => {
                    entries.clear();
                    let _ = std::fs::remove_file(&vault_file);
                    Ok(serde_json::json!({ "ok": true }).to_string())
                }
                other => Ok(serde_json::json!({
                    "ok": false,
                    "error": format!("unknown op: {other}")
                })
                .to_string()),
            }
        })
    }

    #[test]
    fn persistent_asset_store_survives_cold_restart_overwrite_multi_account_and_logout() {
        let _guard = lock_test();
        reset_all();
        assert!(
            !is_secret_store_persistent(),
            "默认内存占位必须诚实报告非持久化"
        );

        let temp = tempfile::tempdir().expect("tempdir");
        let vault_path = temp.path().join("simulated_asset_store_vault.json");

        // ── 实例 A：模拟首次冷启动（先注册 Asset Store 硬件凭据桥再 init_core）──
        let store_a = Arc::new(OhosHostSecretStore::new(
            make_persistent_file_vault_callback(vault_path.clone()),
            true,
        ));
        register_secret_store(Arc::clone(&store_a) as Arc<dyn SecretStore>);
        assert!(is_secret_store_persistent());

        let status_a = init_isolated(&temp);
        assert!(
            status_a.secret_store_persistent,
            "注册真实持久化宿主后 init_core 必须报告 secret_store_persistent=true"
        );
        let health_a: Value =
            serde_json::from_str(&invoke_command("core_health", "{}")).expect("health json");
        assert_eq!(
            health_a["data"]["secret_store_persistent"],
            Value::Bool(true)
        );

        // 写入记住密码并验证重复写覆盖与多账号隔离
        let _ = invoke_command(
            "save_remembered_credential",
            r#"{"account_key":"hbut:2024001501","password":"initial-password-v1"}"#,
        );
        let _ = invoke_command(
            "save_remembered_credential",
            r#"{"account_key":"hbut:2024001501","password":"rotated-password-v2"}"#,
        );
        let _ = invoke_command(
            "save_remembered_credential",
            r#"{"account_key":"hbut:2024001502","password":"second-account-secret"}"#,
        );

        // 生成 32B 会话加密主密钥与 > 2KB 超大 OIDC 会话载荷（验证大于单条 1024B 上限场景）
        let master_key_a = mini_hbut_core::credential_store::load_or_create_secret_key_with_store(
            store_a.as_ref(),
            "2024001501",
        )
        .expect("创建 32B 主密钥");
        let large_oidc_payload = format!("{{\"token\":\"{}\"}}", "X".repeat(2500));
        store_a
            .set_secret("mini-hbut-identity", "oidc:2024001501", &large_oidc_payload)
            .expect("写入超大载荷");

        // ── 模拟应用彻底退出：销毁所有 Rust 内存态核心与全局回调 ──
        reset_all();
        assert!(
            !is_secret_store_persistent(),
            "reset_all 后应恢复非持久化默认态"
        );

        // ── 实例 B：模拟冷启动重启，挂载同一持久化 Vault ──
        let store_b = Arc::new(OhosHostSecretStore::new(
            make_persistent_file_vault_callback(vault_path),
            true,
        ));
        register_secret_store(Arc::clone(&store_b) as Arc<dyn SecretStore>);
        let status_b = init_isolated(&temp);
        assert!(status_b.secret_store_persistent);

        // 验证覆盖后的最新密码、第二账号密码、32B 会话主密钥与 >2KB 载荷全部完整回读
        let loaded_1: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:2024001501"}"#,
        ))
        .expect("load 1");
        assert_eq!(loaded_1["ok"], Value::Bool(true));
        assert_eq!(loaded_1["data"], "rotated-password-v2");

        let loaded_2: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:2024001502"}"#,
        ))
        .expect("load 2");
        assert_eq!(loaded_2["ok"], Value::Bool(true));
        assert_eq!(loaded_2["data"], "second-account-secret");

        let missing: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:9999999999"}"#,
        ))
        .expect("load missing");
        assert_eq!(missing["ok"], Value::Bool(true));
        assert_eq!(missing["data"], Value::Null);

        let master_key_b = mini_hbut_core::credential_store::load_secret_key_with_store(
            store_b.as_ref(),
            "2024001501",
        )
        .expect("冷启动重启后应回读同一 32B 会话主密钥");
        assert_eq!(master_key_a, master_key_b);

        let large_loaded = store_b
            .get_secret("mini-hbut-identity", "oidc:2024001501")
            .expect("读取超大载荷")
            .expect("超大载荷应存在");
        assert_eq!(large_loaded, large_oidc_payload);

        // 退登删除账号 1，不影响账号 2；且重复删除幂等成功
        let deleted: Value = serde_json::from_str(&invoke_command(
            "delete_remembered_credential",
            r#"{"account_key":"hbut:2024001501"}"#,
        ))
        .expect("delete 1");
        assert_eq!(deleted["ok"], Value::Bool(true));
        let deleted_again: Value = serde_json::from_str(&invoke_command(
            "delete_remembered_credential",
            r#"{"account_key":"hbut:2024001501"}"#,
        ))
        .expect("delete 1 again");
        assert_eq!(deleted_again["ok"], Value::Bool(true));

        let after_del_1: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:2024001501"}"#,
        ))
        .expect("after del 1");
        assert_eq!(after_del_1["data"], Value::Null);

        let still_2: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:2024001502"}"#,
        ))
        .expect("still 2");
        assert_eq!(still_2["data"], "second-account-secret");

        // 全量注销清空所有硬件资产
        store_b.clear_all_secrets().expect("clear_all 应成功");
        let after_clear_all: Value = serde_json::from_str(&invoke_command(
            "load_remembered_credential",
            r#"{"account_key":"hbut:2024001502"}"#,
        ))
        .expect("after clear_all");
        assert_eq!(after_clear_all["data"], Value::Null);

        reset_all();
    }

    #[test]
    fn host_secret_store_enforces_strict_fail_closed_boundaries() {
        let _guard = lock_test();
        reset_all();

        // 1. 内存占位诚实返回 false，绝不伪造持久化
        let mem = OhosMemorySecretStore::new();
        assert!(!mem.is_persistent_backend());

        // 2. 空 service / account 直接拒绝，不发无效请求
        let noop_cb: JsonHostCallback =
            Arc::new(|_| Ok(r#"{"ok":true,"found":false}"#.to_string()));
        let store = OhosHostSecretStore::new(noop_cb, true);
        assert!(store.get_secret("", "acc").is_err());
        assert!(store.get_secret("svc", "   ").is_err());
        assert!(store.set_secret("", "acc", "v").is_err());
        assert!(store.delete_secret("svc", "").is_err());

        // 3. 宿主声明 found=true 但缺失 value 必须 fail-closed 报错，不能静默转成 Ok(None)
        let broken_found_cb: JsonHostCallback =
            Arc::new(|_| Ok(r#"{"ok":true,"found":true}"#.to_string()));
        let broken_found_store = OhosHostSecretStore::new(broken_found_cb, true);
        let err = broken_found_store
            .get_secret("mini-hbut", "2024001501")
            .expect_err("found=true 缺 value 必须 fail-closed");
        assert!(err.contains("缺少 value"));

        // 4. 宿主返回非 JSON 垃圾串或 ok=false 必须 fail-closed
        let bad_json_store = OhosHostSecretStore::new(Arc::new(|_| Ok("not-json".into())), true);
        assert!(bad_json_store.get_secret("mini-hbut", "u1").is_err());

        let locked_store = OhosHostSecretStore::new(
            Arc::new(|_| Ok(r#"{"ok":false,"error":"Asset Store TEE 未解锁"}"#.into())),
            true,
        );
        let locked_err = locked_store
            .set_secret("mini-hbut", "u1", "pw")
            .expect_err("TEE 锁定时写入必须 fail-closed");
        assert!(locked_err.contains("TEE 未解锁"));

        // 5. 宿主底层回调错误（如超时/NAPI 异常）必须直接透传 Err
        let timeout_store = OhosHostSecretStore::new(
            Arc::new(|_| Err("等待 ArkTS 宿主回调超时（5s）".into())),
            true,
        );
        assert!(timeout_store
            .get_secret("mini-hbut", "u1")
            .expect_err("超时必须报错")
            .contains("超时"));

        reset_all();
    }

    #[test]
    fn widget_snapshot_commands_forward_all_three_cards_and_clear_to_host_bridge() {
        let _guard = lock_test();
        reset_all();

        let temp = tempfile::tempdir().expect("tempdir");
        let _ = init_isolated(&temp);

        let recorded = Arc::new(Mutex::new(Vec::<HostBridgeOpRequest>::new()));
        let recorded_clone = Arc::clone(&recorded);
        let host_cb: JsonHostCallback = Arc::new(move |raw_req: &str| {
            let req: HostBridgeOpRequest =
                serde_json::from_str(raw_req).map_err(|e| format!("bad host req: {e}"))?;
            recorded_clone
                .lock()
                .map_err(|e| format!("lock err: {e}"))?
                .push(req);
            Ok(serde_json::json!({ "ok": true }).to_string())
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(host_cb, None)));

        // 1. 三类桌面服务卡片（今日课程 / 宿舍电费 / 近期考试）快照依次下发
        let schedule_payload = serde_json::json!({
            "version": 1,
            "date": "2026-10-12",
            "week_index": 7,
            "courses": [
                {
                    "name": "操作系统原理",
                    "time_start": "08:20",
                    "time_end": "09:55",
                    "period_start": 1,
                    "location": "教2-301"
                }
            ]
        })
        .to_string();
        let electricity_payload = serde_json::json!({
            "room": "西区 3栋 502",
            "quantity": 12.4,
            "acQuantity": 28.6,
            "isLow": true,
            "updated_at": "2026-10-12T08:00:00Z"
        })
        .to_string();
        let exam_payload = serde_json::json!({
            "days_left": 5,
            "exams": [
                {
                    "course_name": "计算机网络",
                    "exam_date": "2026-10-17",
                    "exam_time": "09:00-11:00",
                    "location": "教1-204",
                    "seat_no": "18"
                }
            ]
        })
        .to_string();

        let r1: Value = serde_json::from_str(&invoke_command(
            "write_widget_snapshot",
            &serde_json::json!({ "snapshotJson": schedule_payload }).to_string(),
        ))
        .expect("schedule resp");
        let r2: Value = serde_json::from_str(&invoke_command(
            "write_electricity_snapshot",
            &serde_json::json!({ "json": electricity_payload }).to_string(),
        ))
        .expect("electricity resp");
        let r3: Value = serde_json::from_str(&invoke_command(
            "write_exam_snapshot",
            &serde_json::json!({ "json": exam_payload }).to_string(),
        ))
        .expect("exam resp");
        let r4: Value = serde_json::from_str(&invoke_command(
            "write_widget_theme_mode",
            r#"{"mode":"dark"}"#,
        ))
        .expect("theme mode resp");
        let r5: Value = serde_json::from_str(&invoke_command("request_widget_refresh", "{}"))
            .expect("refresh resp");
        let r6: Value = serde_json::from_str(&invoke_command("clear_widget_snapshot", "{}"))
            .expect("clear resp");

        for resp in [&r1, &r2, &r3, &r4, &r5, &r6] {
            assert_eq!(
                resp["ok"],
                Value::Bool(true),
                "快照命令应返回 ok=true: {resp}"
            );
        }

        // 2. 校验转发到 ArkTS 宿主桥的精确协议契约（op / kind / payloadJson）
        {
            let ops = recorded.lock().expect("recorded lock");
            assert_eq!(ops.len(), 9, "3卡片 + 主题 + 刷新 + clear(4槽) = 9 次回调");
            assert!(ops.iter().all(|o| o.op == "write_widget_snapshot"));
            assert_eq!(ops[0].kind.as_deref(), Some("schedule"));
            assert!(ops[0]
                .payload_json
                .as_deref()
                .is_some_and(|p| p.contains("操作系统原理")));
            assert_eq!(ops[1].kind.as_deref(), Some("electricity"));
            assert!(ops[1]
                .payload_json
                .as_deref()
                .is_some_and(|p| p.contains("西区 3栋 502")));
            assert_eq!(ops[2].kind.as_deref(), Some("exam"));
            assert!(ops[2]
                .payload_json
                .as_deref()
                .is_some_and(|p| p.contains("计算机网络")));
            assert_eq!(ops[3].kind.as_deref(), Some("theme_mode"));
            assert_eq!(ops[3].payload_json.as_deref(), Some("dark"));
            assert_eq!(ops[4].kind.as_deref(), Some("refresh"));
            assert_eq!(ops[4].payload_json.as_deref(), Some("{}"));
            let cleared_kinds: Vec<Option<&str>> =
                ops[5..9].iter().map(|o| o.kind.as_deref()).collect();
            assert_eq!(
                cleared_kinds,
                vec![
                    Some("schedule"),
                    Some("electricity"),
                    Some("exam"),
                    Some("events")
                ]
            );
            assert!(ops[5..9]
                .iter()
                .all(|o| o.payload_json.as_deref() == Some("")));
        }

        // 3. 超过 512KB 的异常快照必须被前置拒收，不穿透到 ArkTS Preferences
        let oversized = "x".repeat(513 * 1024);
        let oversized_resp: Value = serde_json::from_str(&invoke_command(
            "write_widget_snapshot",
            &serde_json::json!({ "snapshotJson": oversized }).to_string(),
        ))
        .expect("oversized resp");
        assert_eq!(oversized_resp["ok"], Value::Bool(false));
        assert_eq!(oversized_resp["code"], "INVALID_PARAMS");
        assert_eq!(recorded.lock().expect("recorded lock").len(), 9);

        // 4. ArkTS Preferences 写入异常时严格 fail-closed 返回 RUNTIME_ERROR
        let failing_cb: JsonHostCallback = Arc::new(|_| {
            Ok(serde_json::json!({ "ok": false, "error": "Preferences 写入失败" }).to_string())
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(failing_cb, None)));
        let fail_resp: Value = serde_json::from_str(&invoke_command(
            "write_electricity_snapshot",
            &serde_json::json!({ "json": electricity_payload }).to_string(),
        ))
        .expect("fail resp");
        assert_eq!(fail_resp["ok"], Value::Bool(false));
        assert_eq!(fail_resp["code"], "RUNTIME_ERROR");
        assert!(fail_resp["error"]
            .as_str()
            .is_some_and(|e| e.contains("Preferences 写入失败")));

        reset_all();
    }

    #[test]
    fn background_silent_check_and_reminder_callbacks_work_end_to_end_without_tauri() {
        let _guard = lock_test();
        reset_all();

        let temp = tempfile::tempdir().expect("tempdir");
        let _ = init_isolated(&temp);

        let captured = Arc::new(Mutex::new(Vec::<HostBridgeOpRequest>::new()));
        let captured_clone = Arc::clone(&captured);
        let host_cb: JsonHostCallback = Arc::new(move |raw_req: &str| {
            let req: HostBridgeOpRequest =
                serde_json::from_str(raw_req).map_err(|e| format!("bad host req: {e}"))?;
            captured_clone
                .lock()
                .map_err(|e| format!("lock err: {e}"))?
                .push(req);
            Ok(serde_json::json!({ "ok": true }).to_string())
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(host_cb, None)));

        // 1. 未登录且无离线快照时诚实报告 auth-expired，不伪造 unchanged
        let unauth: Value = serde_json::from_str(&run_background_silent_check(
            r#"{"studentId":"2024001503","source":"harmony-workscheduler"}"#,
        ))
        .expect("unauth json");
        assert_eq!(unauth["ok"], Value::Bool(true));
        assert_eq!(unauth["data"]["status"], "auth-expired");
        assert_eq!(unauth["data"]["authStatus"], "expired");

        // 2. 首次建立成绩基线：仅落盘缓存，不误报「新成绩」
        let make_grade = |name: &str| {
            serde_json::json!({
                "term": "2026-2027-1",
                "course_name": name,
                "grade_id": format!("gid-{name}"),
                "course_code": "CS201",
                "course_nature": "必修",
                "course_nature_code": "01",
                "course_credit": "3.0",
                "final_score": "93",
                "earned_credit": "3.0",
                "xfjd": "4.3",
                "sfbk": "0",
                "sfsq": "0",
                "cjbj": "",
                "teacher": "李老师",
                "kcbh": null,
                "course_teacher": "李老师"
            })
        };
        let baseline_req = serde_json::json!({
            "studentId": "2024001503",
            "source": "harmony-workscheduler",
            "todayOverride": "2026-12-20",
            "gradesSnapshot": [make_grade("操作系统")],
            "examsSnapshot": [],
            "electricitySnapshot": { "room": "南区 2栋 301", "quantity": 42.5 }
        })
        .to_string();
        let baseline: Value =
            serde_json::from_str(&run_background_silent_check(&baseline_req)).expect("baseline");
        assert_eq!(baseline["ok"], Value::Bool(true));
        assert_eq!(baseline["data"]["status"], "unchanged");
        assert_eq!(
            baseline["data"]["events"].as_array().map(Vec::len),
            Some(0),
            "首次基线与电量充足不应触发误报"
        );

        // 3. 第二次巡检：新增成绩 + 明日考试 + 电量跌破 15 度阈值，全部经 HostBridge 发通知
        let changed_req = serde_json::json!({
            "studentId": "2024001503",
            "source": "harmony-workscheduler",
            "todayOverride": "2026-12-20",
            "lowElectricityThreshold": 15.0,
            "gradesSnapshot": [make_grade("操作系统"), make_grade("计算机网络")],
            "examsSnapshot": [
                {
                    "course_name": "编译原理",
                    "date": "2026-12-21",
                    "start_time": "09:00",
                    "end_time": "11:00",
                    "location": "教1-305",
                    "seat_number": "16"
                }
            ],
            "electricitySnapshot": { "room": "南区 2栋 301", "quantity": 9.8 }
        })
        .to_string();
        let changed: Value =
            serde_json::from_str(&run_background_silent_check(&changed_req)).expect("changed");
        assert_eq!(changed["ok"], Value::Bool(true));
        assert_eq!(changed["data"]["status"], "changed");
        let events = changed["data"]["events"].as_array().expect("events array");
        assert_eq!(events.len(), 3, "成绩+明日考试+低电应各产出 1 条事件");
        assert_eq!(events[0]["type"], "grades-changed");
        assert_eq!(events[0]["source"], "harmony-workscheduler");
        assert_eq!(events[1]["type"], "exams-changed");
        assert_eq!(events[2]["targetView"], "electricity");

        // 4. 连续再次巡检同一低电读数：低电去重生效，不重复轰炸
        let repeat_low_req = serde_json::json!({
            "studentId": "2024001503",
            "checkGrades": false,
            "checkExams": false,
            "checkElectricity": true,
            "lowElectricityThreshold": 15.0,
            "electricitySnapshot": { "room": "南区 2栋 301", "quantity": 8.5 }
        })
        .to_string();
        let repeat_low: Value = serde_json::from_str(&run_background_silent_check(&repeat_low_req))
            .expect("repeat low");
        assert_eq!(repeat_low["data"]["status"], "unchanged");

        // 5. 定时代理提醒登记 + 取消回调准确透传至 ArkTS HostBridge
        let sched_resp: Value = serde_json::from_str(&invoke_command(
            "schedule_local_notification_native",
            r#"{"id":3001,"title":"课前提醒","body":"15 分钟后 教2-201","targetView":"schedule","atEpochSecs":1900000000}"#,
        ))
        .expect("schedule resp");
        assert_eq!(sched_resp["ok"], Value::Bool(true));

        let cancel_resp: Value = serde_json::from_str(&invoke_command(
            "cancel_local_notifications_native",
            r#"{"ids":[3001,3002]}"#,
        ))
        .expect("cancel resp");
        assert_eq!(cancel_resp["ok"], Value::Bool(true));

        {
            let ops = captured.lock().expect("captured lock");
            let notify_ops: Vec<&HostBridgeOpRequest> = ops
                .iter()
                .filter(|o| o.op == "send_local_notification")
                .collect();
            assert_eq!(notify_ops.len(), 3);
            assert!(ops.iter().any(|o| o.op == "schedule_local_notification"));
            assert!(ops.iter().any(|o| o.op == "cancel_local_notifications"
                && o.payload_json
                    .as_deref()
                    .is_some_and(|p| p.contains("3001") && p.contains("3002"))));
        }

        // 6. 取消代理提醒遇到宿主报错时严格 fail-closed
        let failing_cb: JsonHostCallback = Arc::new(|_| {
            Ok(serde_json::json!({ "ok": false, "error": "代理提醒服务不可用" }).to_string())
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(failing_cb, None)));
        let cancel_fail: Value = serde_json::from_str(&invoke_command(
            "cancel_local_notifications_native",
            r#"{"ids":[3001]}"#,
        ))
        .expect("cancel fail");
        assert_eq!(cancel_fail["ok"], Value::Bool(false));
        assert_eq!(cancel_fail["code"], "RUNTIME_ERROR");

        reset_all();
    }

    #[test]
    fn telemetry_fast_path_preserves_validation_causality_and_foreground_isolation() {
        let _guard = lock_test();
        reset_all();

        // 1. 未初始化时快路径必须返回一致的 NOT_INITIALIZED 信封
        let uninit_log: Value = serde_json::from_str(
            &try_invoke_command_fast("push_runtime_log", r#"{"message":"early"}"#)
                .expect("push_runtime_log 应命中快路径"),
        )
        .expect("valid json");
        assert_eq!(uninit_log["ok"], Value::Bool(false));
        assert_eq!(uninit_log["code"], "NOT_INITIALIZED");

        let temp = tempfile::tempdir().expect("tempdir");
        let _ = init_isolated(&temp);

        // 2. 坏 JSON 与缺必填字段必须与 CoreDispatcher 返回完全相同的错误码
        let bad_json: Value =
            serde_json::from_str(&invoke_command("push_runtime_log", "{broken")).expect("bad json");
        assert_eq!(bad_json["ok"], Value::Bool(false));
        assert_eq!(bad_json["code"], "INVALID_JSON_ARGS");

        let missing_msg: Value =
            serde_json::from_str(&invoke_command("push_runtime_log", r#"{"scope":"Nav"}"#))
                .expect("missing msg");
        assert_eq!(missing_msg["ok"], Value::Bool(false));
        assert_eq!(missing_msg["code"], "INVALID_PARAMS");

        let missing_event_fields: Value = serde_json::from_str(&invoke_command(
            "usage_stats_record_event",
            r#"{"event":{"student_id":"2024001523"}}"#,
        ))
        .expect("missing event fields");
        assert_eq!(missing_event_fields["ok"], Value::Bool(false));
        assert_eq!(missing_event_fields["code"], "INVALID_PARAMS");

        // 3. 高频并发切页场景模拟：30 条 runtime_log + 30 条 usage_stats_record_event +
        //    1 条 usage_stats_end_session + 20 条前景 cache 读写同时派发
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system time")
            .as_millis() as i64;
        let before_enqueued = telemetry_queue_metrics().0;
        let (tx, rx) = mpsc::channel::<(&'static str, String)>();

        for idx in 0..30usize {
            let log_args = serde_json::json!({
                "scope": "OhosPerfTest1523",
                "level": "info",
                "message": format!("switch-tab-{idx}")
            })
            .to_string();
            let log_tx = tx.clone();
            spawn_invoke_command("push_runtime_log".to_string(), log_args, move |resp| {
                let _ = log_tx.send(("log", resp));
            });

            let ev_args = serde_json::json!({
                "event": {
                    "event_id": format!("ev-1523-{idx}"),
                    "student_id": "2024001523",
                    "device_id": "ohos-dev-1523",
                    "event_type": "view_open",
                    "target_kind": "view",
                    "target_id": if idx % 2 == 0 { "schedule" } else { "grades" },
                    "load_mode": "local",
                    "launch_mode": "warm",
                    "duration_ms": 0,
                    "app_version": "1.5.1",
                    "runtime": "harmony",
                    "platform": "harmonyos",
                    "extra_json": "{}",
                    "occurred_at": now_ms + idx as i64
                }
            })
            .to_string();
            let ev_tx = tx.clone();
            spawn_invoke_command(
                "usage_stats_record_event".to_string(),
                ev_args,
                move |resp| {
                    let _ = ev_tx.send(("usage", resp));
                },
            );
        }

        let session_args = serde_json::json!({
            "session": {
                "session_id": "sess-1523-1",
                "student_id": "2024001523",
                "device_id": "ohos-dev-1523",
                "started_at": now_ms - 5000,
                "ended_at": now_ms,
                "duration_ms": 5000,
                "app_version": "1.5.1",
                "runtime": "harmony",
                "platform": "harmonyos"
            }
        })
        .to_string();
        let sess_tx = tx.clone();
        spawn_invoke_command(
            "usage_stats_end_session".to_string(),
            session_args,
            move |resp| {
                let _ = sess_tx.send(("session", resp));
            },
        );

        for idx in 0..20usize {
            let fg_tx = tx.clone();
            let cache_args = serde_json::json!({
                "table": "schedule_cache",
                "key": format!("fg_1523_{idx}"),
                "data": { "idx": idx }
            })
            .to_string();
            spawn_invoke_command("set_local_cache".to_string(), cache_args, move |resp| {
                let _ = fg_tx.send(("fg", resp));
            });
        }
        drop(tx);

        let mut total_done = 0usize;
        while let Ok((kind, raw)) = rx.recv_timeout(Duration::from_secs(5)) {
            let parsed: Value = serde_json::from_str(&raw).expect("valid json");
            assert_eq!(parsed["ok"], Value::Bool(true), "{kind} 应成功: {raw}");
            total_done += 1;
        }
        assert_eq!(total_done, 81);
        assert!(telemetry_queue_metrics().0 >= before_enqueued + 61);

        // 4. 强因果一致性（read-your-own-writes）：紧接调用读取命令必须能看到全部 30 条事件 + 1 条会话 + 30 条日志
        let pending: Value = serde_json::from_str(&invoke_command(
            "usage_stats_list_pending_upload",
            r#"{"studentId":"2024001523","deviceId":"ohos-dev-1523","limit":100}"#,
        ))
        .expect("pending json");
        assert_eq!(pending["ok"], Value::Bool(true));
        assert_eq!(
            pending["data"]["events"].as_array().map(Vec::len),
            Some(30),
            "所有异步入队的 30 条 usage 事件必须在读取前完整落盘"
        );
        assert_eq!(
            pending["data"]["sessions"].as_array().map(Vec::len),
            Some(1),
            "异步入队的会话必须在读取前完整落盘"
        );

        let summary: Value = serde_json::from_str(&invoke_command(
            "usage_stats_get_personal_summary",
            r#"{"studentId":"2024001523"}"#,
        ))
        .expect("summary json");
        assert_eq!(summary["ok"], Value::Bool(true));
        assert_eq!(summary["data"]["today"]["view_open_count"], 30);

        let logs: Value = serde_json::from_str(&invoke_command(
            "get_runtime_logs",
            r#"{"scope":"OhosPerfTest1523","limit":100}"#,
        ))
        .expect("logs json");
        assert_eq!(logs["ok"], Value::Bool(true));
        assert_eq!(
            logs["data"]["logs"].as_array().map(Vec::len),
            Some(30),
            "所有异步入队的 30 条运行时日志必须在读取前完整入缓冲"
        );

        // 5. 纯内存只读快路径命令（bridge_session_token / ensure_http_bridge）
        let tok: Value = serde_json::from_str(
            &try_invoke_command_fast("bridge_session_token", "{}")
                .expect("bridge_session_token 应命中快路径"),
        )
        .expect("tok json");
        assert_eq!(tok["ok"], Value::Bool(true));
        assert!(!tok["data"].as_str().unwrap_or_default().is_empty());

        // 6. reset_core 释放后台单连接后，临时目录可正常重新初始化并切换至新库路径无锁冲突
        reset_core();
        let temp2 = tempfile::tempdir().expect("tempdir2");
        let _ = init_isolated(&temp2);
        let ev2: Value = serde_json::from_str(&invoke_command(
            "usage_stats_record_event",
            &serde_json::json!({
                "event_id": "ev-1523-after-reset",
                "student_id": "2024009999",
                "device_id": "ohos-dev-new",
                "event_type": "view_open",
                "target_kind": "view",
                "target_id": "electricity",
                "occurred_at": now_ms
            })
            .to_string(),
        ))
        .expect("ev2 json");
        assert_eq!(ev2["ok"], Value::Bool(true));
        let pending2: Value = serde_json::from_str(&invoke_command(
            "usage_stats_list_pending_upload",
            r#"{"studentId":"2024009999","deviceId":"ohos-dev-new","limit":10}"#,
        ))
        .expect("pending2 json");
        assert_eq!(pending2["data"]["events"].as_array().map(Vec::len), Some(1));

        reset_all();
    }
}
