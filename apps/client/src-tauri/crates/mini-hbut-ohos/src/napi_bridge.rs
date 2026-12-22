//! HarmonyOS NEXT（OpenHarmony API 12+）原生异步 Node-API 绑定层（#1499）。
//!
//! 仅在 `#[cfg(target_env = "ohos")]` 目标下编译，直接链接系统 `libace_napi.z.so`，零额外宏依赖：
//! - 通过 `.init_array` 构造器自动调用 `napi_module_register` 注册 `mini_hbut_ohos` 原生模块，
//!   同时显式导出标准 `napi_register_module_v1` 符号供 ArkTS `import native from 'libmini_hbut_ohos.so'` 消费；
//! - `invokeCommand` 与 `dispatchSchemeRequest` 返回真正的非阻塞 JS `Promise`：
//!   创建 `napi_deferred` + `napi_threadsafe_function` 后立即将异步任务投递至 Rust Tokio 多线程运行时，
//!   绝不阻塞 ArkUI 主线程，完成后经主线程事件循环 resolve Promise；
//! - `registerSecretStoreBridge` / `registerHostBridge` 经 `napi_threadsafe_function` 将 Rust 后台线程对
//!   HarmonyOS `Asset Store Kit` / `HUKS` / 通知 / 外链 / 桌面卡片的回调安全派发回 ArkTS 主线程。

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::raw::{c_char, c_int, c_uint};
use std::ptr::{null, null_mut};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::Duration;

use crate::arkweb_native;
use crate::bridge_protocol::{CallbackHostBridge, CallbackSecretStore};
use crate::runtime::{
    get_bridge_session_token, init_core, register_host_bridge, register_secret_store, reset_core,
    spawn_dispatch_scheme_request, spawn_invoke_command, try_invoke_command_fast, OhosInitConfig,
};

type NapiEnv = *mut c_void;
type NapiValue = *mut c_void;
type NapiCallbackInfo = *mut c_void;
type NapiDeferred = *mut c_void;
type NapiThreadsafeFunction = *mut c_void;
type NapiStatus = c_int;
type NapiValueType = c_int;
type NapiPropertyAttributes = c_int;

type NapiCallback = Option<unsafe extern "C" fn(NapiEnv, NapiCallbackInfo) -> NapiValue>;
type NapiAddonRegisterFunc = Option<unsafe extern "C" fn(NapiEnv, NapiValue) -> NapiValue>;
type NapiFinalize = Option<unsafe extern "C" fn(NapiEnv, *mut c_void, *mut c_void)>;
type NapiThreadsafeFunctionCallJs =
    Option<unsafe extern "C" fn(NapiEnv, NapiValue, *mut c_void, *mut c_void)>;
type NapiEnvCleanupHook = Option<unsafe extern "C" fn(*mut c_void)>;

const NAPI_OK: NapiStatus = 0;
const NAPI_DEFAULT: NapiPropertyAttributes = 0;
const NAPI_BOOLEAN: NapiValueType = 2;
const NAPI_STRING: NapiValueType = 4;
const NAPI_FUNCTION: NapiValueType = 7;
const NAPI_TSFN_NONBLOCKING: c_int = 0;
const NAPI_TSFN_BLOCKING: c_int = 1;
const NAPI_TSFN_RELEASE: c_int = 0;

/// 宿主回调跨线程等待超时上限（防止极端场景下 ArkUI 暂停导致后台线程无限挂起）。
const HOST_CALLBACK_TIMEOUT: Duration = Duration::from_secs(5);

#[repr(C)]
struct NapiPropertyDescriptor {
    utf8name: *const c_char,
    name: NapiValue,
    method: NapiCallback,
    getter: NapiCallback,
    setter: NapiCallback,
    value: NapiValue,
    attributes: NapiPropertyAttributes,
    data: *mut c_void,
}

#[repr(C)]
struct NapiModule {
    nm_version: c_int,
    nm_flags: c_uint,
    nm_filename: *const c_char,
    nm_register_func: NapiAddonRegisterFunc,
    nm_modname: *const c_char,
    nm_priv: *mut c_void,
    reserved: [*mut c_void; 4],
}

extern "C" {
    fn napi_module_register(mod_: *mut NapiModule);
    fn napi_define_properties(
        env: NapiEnv,
        object: NapiValue,
        property_count: usize,
        properties: *const NapiPropertyDescriptor,
    ) -> NapiStatus;
    fn napi_get_cb_info(
        env: NapiEnv,
        cbinfo: NapiCallbackInfo,
        argc: *mut usize,
        argv: *mut NapiValue,
        this_arg: *mut NapiValue,
        data: *mut *mut c_void,
    ) -> NapiStatus;
    fn napi_typeof(env: NapiEnv, value: NapiValue, result: *mut NapiValueType) -> NapiStatus;
    fn napi_get_undefined(env: NapiEnv, result: *mut NapiValue) -> NapiStatus;
    fn napi_get_boolean(env: NapiEnv, value: bool, result: *mut NapiValue) -> NapiStatus;
    fn napi_get_value_bool(env: NapiEnv, value: NapiValue, result: *mut bool) -> NapiStatus;
    fn napi_create_string_utf8(
        env: NapiEnv,
        str_: *const c_char,
        length: usize,
        result: *mut NapiValue,
    ) -> NapiStatus;
    fn napi_get_value_string_utf8(
        env: NapiEnv,
        value: NapiValue,
        buf: *mut c_char,
        bufsize: usize,
        result: *mut usize,
    ) -> NapiStatus;
    fn napi_create_promise(
        env: NapiEnv,
        deferred: *mut NapiDeferred,
        promise: *mut NapiValue,
    ) -> NapiStatus;
    fn napi_resolve_deferred(
        env: NapiEnv,
        deferred: NapiDeferred,
        resolution: NapiValue,
    ) -> NapiStatus;
    fn napi_create_threadsafe_function(
        env: NapiEnv,
        func: NapiValue,
        async_resource: NapiValue,
        async_resource_name: NapiValue,
        max_queue_size: usize,
        initial_thread_count: usize,
        thread_finalize_data: *mut c_void,
        thread_finalize_cb: NapiFinalize,
        context: *mut c_void,
        call_js_cb: NapiThreadsafeFunctionCallJs,
        result: *mut NapiThreadsafeFunction,
    ) -> NapiStatus;
    fn napi_call_threadsafe_function(
        func: NapiThreadsafeFunction,
        data: *mut c_void,
        is_blocking: c_int,
    ) -> NapiStatus;
    fn napi_release_threadsafe_function(func: NapiThreadsafeFunction, mode: c_int) -> NapiStatus;
    fn napi_unref_threadsafe_function(env: NapiEnv, func: NapiThreadsafeFunction) -> NapiStatus;
    fn napi_add_env_cleanup_hook(
        env: NapiEnv,
        fun: NapiEnvCleanupHook,
        arg: *mut c_void,
    ) -> NapiStatus;
    fn napi_call_function(
        env: NapiEnv,
        recv: NapiValue,
        func: NapiValue,
        argc: usize,
        argv: *const NapiValue,
        result: *mut NapiValue,
    ) -> NapiStatus;
    fn napi_is_exception_pending(env: NapiEnv, result: *mut bool) -> NapiStatus;
    fn napi_get_and_clear_last_exception(env: NapiEnv, result: *mut NapiValue) -> NapiStatus;
}

/// 可安全跨线程传递的不透明 NAPI 句柄包装（仅用于已被 NAPI 规范保证线程安全的 `tsfn`）。
struct SendTsfn(NapiThreadsafeFunction);
// SAFETY: `napi_threadsafe_function` 按 Node-API 规范可从任意后台线程调用 `call` / `release`。
unsafe impl Send for SendTsfn {}
// SAFETY: `napi_threadsafe_function` 的调用入口为线程安全队列操作。
unsafe impl Sync for SendTsfn {}

impl SendTsfn {
    fn raw(&self) -> NapiThreadsafeFunction {
        self.0
    }
}

impl Drop for SendTsfn {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: 句柄由 `napi_create_threadsafe_function` 创建且仅释放一次。
            let _ = unsafe { napi_release_threadsafe_function(self.0, NAPI_TSFN_RELEASE) };
        }
    }
}

/// 经共享常驻 TSFN 派发回 ArkTS 主线程结算单次 Promise 的最小载荷（零逐次 TSFN 建毁）。
struct PromiseResolution {
    deferred: NapiDeferred,
    payload: String,
}

/// 每个 ArkTS `NapiEnv` 复用唯一一条常驻 `napi_threadsafe_function`，随 env cleanup hook 自动回收。
static SHARED_PROMISE_TSFNS: OnceLock<Mutex<HashMap<usize, Arc<SendTsfn>>>> = OnceLock::new();

fn shared_promise_tsfns() -> &'static Mutex<HashMap<usize, Arc<SendTsfn>>> {
    SHARED_PROMISE_TSFNS.get_or_init(|| Mutex::new(HashMap::new()))
}

struct HostCallbackJob {
    op_json: String,
    responder: Option<mpsc::SyncSender<Result<String, String>>>,
}

unsafe fn create_js_string(env: NapiEnv, text: &str) -> NapiValue {
    let mut out: NapiValue = null_mut();
    let status = napi_create_string_utf8(env, text.as_ptr() as *const c_char, text.len(), &mut out);
    if status == NAPI_OK {
        out
    } else {
        null_mut()
    }
}

unsafe fn read_js_string(env: NapiEnv, value: NapiValue) -> Result<String, String> {
    let mut value_type: NapiValueType = 0;
    if napi_typeof(env, value, &mut value_type) != NAPI_OK || value_type != NAPI_STRING {
        return Err("参数必须为字符串".to_string());
    }
    let mut len: usize = 0;
    if napi_get_value_string_utf8(env, value, null_mut(), 0, &mut len) != NAPI_OK {
        return Err("读取 JS 字符串长度失败".to_string());
    }
    let mut buf = vec![0u8; len.saturating_add(1)];
    let mut written: usize = 0;
    if napi_get_value_string_utf8(
        env,
        value,
        buf.as_mut_ptr() as *mut c_char,
        buf.len(),
        &mut written,
    ) != NAPI_OK
    {
        return Err("读取 JS 字符串内容失败".to_string());
    }
    buf.truncate(written);
    String::from_utf8(buf).map_err(|e| format!("JS 字符串不是有效 UTF-8: {e}"))
}

unsafe extern "C" fn resolve_shared_promise_call_js(
    env: NapiEnv,
    _js_cb: NapiValue,
    _context: *mut c_void,
    data: *mut c_void,
) {
    if data.is_null() {
        return;
    }
    let resolution = Box::from_raw(data as *mut PromiseResolution);
    if env.is_null() || resolution.deferred.is_null() {
        return;
    }
    let js_str = create_js_string(env, &resolution.payload);
    let _ = napi_resolve_deferred(env, resolution.deferred, js_str);
}

unsafe extern "C" fn cleanup_env_shared_promise_tsfn(arg: *mut c_void) {
    let env_key = arg as usize;
    let mut map = shared_promise_tsfns()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // 移除后，若无在途任务持有 Arc，SendTsfn::drop 自动释放底层 TSFN 句柄
    let _ = map.remove(&env_key);
}

unsafe fn get_or_create_shared_promise_tsfn(env: NapiEnv) -> Option<Arc<SendTsfn>> {
    let env_key = env as usize;
    {
        let map = shared_promise_tsfns()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(existing) = map.get(&env_key) {
            return Some(Arc::clone(existing));
        }
    }

    let resource_name = create_js_string(env, "mini_hbut_shared_promise_resolver");
    let mut tsfn: NapiThreadsafeFunction = null_mut();
    let status = napi_create_threadsafe_function(
        env,
        null_mut(),
        null_mut(),
        resource_name,
        0,
        1,
        null_mut(),
        None,
        null_mut(),
        Some(resolve_shared_promise_call_js),
        &mut tsfn,
    );
    if status != NAPI_OK || tsfn.is_null() {
        return None;
    }
    // 解除强引用，避免 WorkSchedulerExtensionAbility 等短生命周期容器被持久 TSFN 阻塞退出
    let _ = napi_unref_threadsafe_function(env, tsfn);
    let shared = Arc::new(SendTsfn(tsfn));
    let _ = napi_add_env_cleanup_hook(env, Some(cleanup_env_shared_promise_tsfn), env);

    let mut map = shared_promise_tsfns()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let entry = map.entry(env_key).or_insert_with(|| Arc::clone(&shared));
    Some(Arc::clone(entry))
}

/// 同步就地返回已完成的 JS Promise（零 Tokio 排队、零 TSFN 跨线程切换，用于极速快路径与参数错误）。
unsafe fn create_resolved_promise(env: NapiEnv, payload_json: &str) -> NapiValue {
    let mut deferred: NapiDeferred = null_mut();
    let mut promise: NapiValue = null_mut();
    if napi_create_promise(env, &mut deferred, &mut promise) != NAPI_OK {
        return create_js_string(env, payload_json);
    }
    let js_str = create_js_string(env, payload_json);
    let _ = napi_resolve_deferred(env, deferred, js_str);
    promise
}

unsafe extern "C" fn invoke_host_callback_call_js(
    env: NapiEnv,
    js_cb: NapiValue,
    _context: *mut c_void,
    data: *mut c_void,
) {
    if data.is_null() {
        return;
    }
    let job = Box::from_raw(data as *mut HostCallbackJob);
    if env.is_null() || js_cb.is_null() {
        if let Some(tx) = job.responder {
            let _ = tx.send(Err("NAPI 宿主回调环境已释放".to_string()));
        }
        return;
    }

    let mut undefined: NapiValue = null_mut();
    let _ = napi_get_undefined(env, &mut undefined);
    let arg = create_js_string(env, &job.op_json);
    let mut ret: NapiValue = null_mut();
    let call_status = napi_call_function(env, undefined, js_cb, 1, &arg, &mut ret);

    let mut has_exc = false;
    let _ = napi_is_exception_pending(env, &mut has_exc);
    if has_exc {
        let mut exc: NapiValue = null_mut();
        let _ = napi_get_and_clear_last_exception(env, &mut exc);
        if let Some(tx) = job.responder {
            let _ = tx.send(Err("ArkTS 宿主回调抛出未捕获异常".to_string()));
        }
        return;
    }

    if call_status != NAPI_OK {
        if let Some(tx) = job.responder {
            let _ = tx.send(Err(format!(
                "调用 ArkTS 宿主回调失败 (napi_status={call_status})"
            )));
        }
        return;
    }

    if let Some(tx) = job.responder {
        // 严格 fail-closed：宿主回调必须同步返回合法 JSON 字符串，绝不静默伪造 {"ok":true}
        let reply = match read_js_string(env, ret) {
            Ok(text) if !text.trim().is_empty() => Ok(text),
            Ok(_) => Err("ArkTS 宿主回调返回空字符串，拒绝静默放行".to_string()),
            Err(_) => Err("ArkTS 宿主回调必须同步返回合法 JSON 字符串".to_string()),
        };
        let _ = tx.send(reply);
    }
}

unsafe fn create_async_promise_dispatch<F>(env: NapiEnv, spawn_fn: F) -> NapiValue
where
    F: FnOnce(Box<dyn FnOnce(String) + Send + 'static>),
{
    let mut deferred: NapiDeferred = null_mut();
    let mut promise: NapiValue = null_mut();
    if napi_create_promise(env, &mut deferred, &mut promise) != NAPI_OK {
        return create_js_string(
            env,
            r#"{"ok":false,"code":"NAPI_ERROR","error":"创建 Promise 失败"}"#,
        );
    }

    let Some(shared_tsfn) = get_or_create_shared_promise_tsfn(env) else {
        let fallback = create_js_string(
            env,
            r#"{"ok":false,"code":"NAPI_ERROR","error":"创建共享异步 ThreadsafeFunction 失败"}"#,
        );
        let _ = napi_resolve_deferred(env, deferred, fallback);
        return promise;
    };

    let deferred_addr = deferred as usize;
    let env_key = env as usize;
    spawn_fn(Box::new(move |result_json: String| {
        let payload_ptr = Box::into_raw(Box::new(PromiseResolution {
            deferred: deferred_addr as NapiDeferred,
            payload: result_json,
        })) as *mut c_void;
        let call_rc = unsafe {
            napi_call_threadsafe_function(shared_tsfn.raw(), payload_ptr, NAPI_TSFN_NONBLOCKING)
        };
        if call_rc != NAPI_OK {
            // 若主线程引擎已销毁或关闭，立即回收载荷内存并从全局表剔除失效 TSFN 防止后续误用
            let _ = unsafe { Box::from_raw(payload_ptr as *mut PromiseResolution) };
            let mut map = shared_promise_tsfns()
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if map
                .get(&env_key)
                .is_some_and(|cur| Arc::ptr_eq(cur, &shared_tsfn))
            {
                map.remove(&env_key);
            }
        }
    }));

    promise
}

fn dispatch_host_tsfn_sync(tsfn: &Arc<SendTsfn>, op_json: &str) -> Result<String, String> {
    let (tx, rx) = mpsc::sync_channel::<Result<String, String>>(1);
    let job_ptr = Box::into_raw(Box::new(HostCallbackJob {
        op_json: op_json.to_string(),
        responder: Some(tx),
    })) as *mut c_void;
    let status = unsafe { napi_call_threadsafe_function(tsfn.raw(), job_ptr, NAPI_TSFN_BLOCKING) };
    if status != NAPI_OK {
        let _ = unsafe { Box::from_raw(job_ptr as *mut HostCallbackJob) };
        return Err(format!("派发 ArkTS 宿主回调失败 (napi_status={status})"));
    }
    rx.recv_timeout(HOST_CALLBACK_TIMEOUT)
        .map_err(|_| "等待 ArkTS 宿主回调超时（5s）".to_string())?
}

fn dispatch_host_tsfn_fire_and_forget(tsfn: &Arc<SendTsfn>, op_json: &str) -> Result<(), String> {
    let job_ptr = Box::into_raw(Box::new(HostCallbackJob {
        op_json: op_json.to_string(),
        responder: None,
    })) as *mut c_void;
    let status =
        unsafe { napi_call_threadsafe_function(tsfn.raw(), job_ptr, NAPI_TSFN_NONBLOCKING) };
    if status != NAPI_OK {
        let _ = unsafe { Box::from_raw(job_ptr as *mut HostCallbackJob) };
        return Err(format!("投递 ArkTS 异步事件失败 (napi_status={status})"));
    }
    Ok(())
}

// ─────────────────────── ArkTS 导出函数 ───────────────────────

unsafe extern "C" fn napi_init_core(env: NapiEnv, info: NapiCallbackInfo) -> NapiValue {
    let json = std::panic::catch_unwind(|| {
        let mut argc: usize = 1;
        let mut argv: [NapiValue; 1] = [null_mut()];
        if napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        ) != NAPI_OK
            || argc < 1
        {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "initCore 需要传入 configJson 字符串参数"
            })
            .to_string();
        }
        let raw = match read_js_string(env, argv[0]) {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_PARAMS",
                    "error": err
                })
                .to_string();
            }
        };
        let config: OhosInitConfig = match serde_json::from_str(&raw) {
            Ok(cfg) => cfg,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("解析 initCore 配置失败: {err}")
                })
                .to_string();
            }
        };
        match init_core(config) {
            Ok(status) => serde_json::json!({ "ok": true, "data": status }).to_string(),
            Err(err) => serde_json::json!({
                "ok": false,
                "code": "INIT_FAILED",
                "error": err
            })
            .to_string(),
        }
    })
    .unwrap_or_else(|_| {
        r#"{"ok":false,"code":"PANIC","error":"initCore 发生未捕获异常"}"#.to_string()
    });
    create_js_string(env, &json)
}

unsafe extern "C" fn napi_invoke_command(env: NapiEnv, info: NapiCallbackInfo) -> NapiValue {
    let mut argc: usize = 2;
    let mut argv: [NapiValue; 2] = [null_mut(), null_mut()];
    if napi_get_cb_info(
        env,
        info,
        &mut argc,
        argv.as_mut_ptr(),
        null_mut(),
        null_mut(),
    ) != NAPI_OK
        || argc < 1
    {
        return create_resolved_promise(
            env,
            r#"{"ok":false,"code":"INVALID_PARAMS","error":"invokeCommand 缺少 command 参数"}"#,
        );
    }

    let command = match read_js_string(env, argv[0]) {
        Ok(cmd) => cmd,
        Err(err) => {
            let msg = serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": err
            })
            .to_string();
            return create_resolved_promise(env, &msg);
        }
    };

    let args_json = if argc >= 2 && !argv[1].is_null() {
        let mut vt: NapiValueType = 0;
        if napi_typeof(env, argv[1], &mut vt) == NAPI_OK && vt == NAPI_STRING {
            read_js_string(env, argv[1]).unwrap_or_else(|_| "{}".to_string())
        } else {
            "{}".to_string()
        }
    } else {
        "{}".to_string()
    };

    // 高频后台日志/统计写入与纯内存查询走零跨线程同步就地结算快路径（#1523）
    if let Some(fast_json) = try_invoke_command_fast(&command, &args_json) {
        return create_resolved_promise(env, &fast_json);
    }

    create_async_promise_dispatch(env, move |done| {
        spawn_invoke_command(command, args_json, done);
    })
}

unsafe extern "C" fn napi_dispatch_scheme_request(
    env: NapiEnv,
    info: NapiCallbackInfo,
) -> NapiValue {
    let mut argc: usize = 1;
    let mut argv: [NapiValue; 1] = [null_mut()];
    if napi_get_cb_info(
        env,
        info,
        &mut argc,
        argv.as_mut_ptr(),
        null_mut(),
        null_mut(),
    ) != NAPI_OK
        || argc < 1
    {
        return create_resolved_promise(
            env,
            r#"{"ok":false,"code":"INVALID_PARAMS","error":"dispatchSchemeRequest 缺少 requestJson 参数"}"#,
        );
    }

    let req_json = match read_js_string(env, argv[0]) {
        Ok(raw) => raw,
        Err(err) => {
            let msg = serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": err
            })
            .to_string();
            return create_resolved_promise(env, &msg);
        }
    };

    create_async_promise_dispatch(env, move |done| {
        spawn_dispatch_scheme_request(req_json, done);
    })
}

unsafe extern "C" fn napi_get_bridge_session_token(
    env: NapiEnv,
    _info: NapiCallbackInfo,
) -> NapiValue {
    let token = get_bridge_session_token().unwrap_or_default();
    create_js_string(env, &token)
}

unsafe extern "C" fn napi_register_secret_store_bridge(
    env: NapiEnv,
    info: NapiCallbackInfo,
) -> NapiValue {
    let json = std::panic::catch_unwind(|| {
        let mut argc: usize = 2;
        let mut argv: [NapiValue; 2] = [null_mut(), null_mut()];
        if napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        ) != NAPI_OK
            || argc < 1
        {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "registerSecretStoreBridge 需要传入回调函数"
            })
            .to_string();
        }
        let mut vt: NapiValueType = 0;
        if napi_typeof(env, argv[0], &mut vt) != NAPI_OK || vt != NAPI_FUNCTION {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "第一个参数必须为 ArkTS 函数"
            })
            .to_string();
        }
        let mut persistent = false;
        if argc >= 2 && !argv[1].is_null() {
            let mut btype: NapiValueType = 0;
            if napi_typeof(env, argv[1], &mut btype) == NAPI_OK && btype == NAPI_BOOLEAN {
                let _ = napi_get_value_bool(env, argv[1], &mut persistent);
            }
        }
        let resource_name = create_js_string(env, "mini_hbut_secret_store_bridge");
        let mut tsfn: NapiThreadsafeFunction = null_mut();
        if napi_create_threadsafe_function(
            env,
            argv[0],
            null_mut(),
            resource_name,
            0,
            1,
            null_mut(),
            None,
            null_mut(),
            Some(invoke_host_callback_call_js),
            &mut tsfn,
        ) != NAPI_OK
            || tsfn.is_null()
        {
            return serde_json::json!({
                "ok": false,
                "code": "NAPI_ERROR",
                "error": "创建 SecretStore ThreadsafeFunction 失败"
            })
            .to_string();
        }

        let shared = Arc::new(SendTsfn(tsfn));
        let callback = Arc::new(move |op_json: &str| dispatch_host_tsfn_sync(&shared, op_json));
        register_secret_store(Arc::new(CallbackSecretStore::new(callback, persistent)));
        serde_json::json!({
            "ok": true,
            "data": { "registered": true, "persistent": persistent }
        })
        .to_string()
    })
    .unwrap_or_else(|_| {
        r#"{"ok":false,"code":"PANIC","error":"registerSecretStoreBridge 发生未捕获异常"}"#
            .to_string()
    });
    create_js_string(env, &json)
}

unsafe extern "C" fn napi_register_host_bridge(env: NapiEnv, info: NapiCallbackInfo) -> NapiValue {
    let json = std::panic::catch_unwind(|| {
        let mut argc: usize = 1;
        let mut argv: [NapiValue; 1] = [null_mut()];
        if napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        ) != NAPI_OK
            || argc < 1
        {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "registerHostBridge 需要传入回调函数"
            })
            .to_string();
        }
        let mut vt: NapiValueType = 0;
        if napi_typeof(env, argv[0], &mut vt) != NAPI_OK || vt != NAPI_FUNCTION {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "第一个参数必须为 ArkTS 函数"
            })
            .to_string();
        }
        let resource_name = create_js_string(env, "mini_hbut_host_bridge");
        let mut tsfn: NapiThreadsafeFunction = null_mut();
        if napi_create_threadsafe_function(
            env,
            argv[0],
            null_mut(),
            resource_name,
            0,
            1,
            null_mut(),
            None,
            null_mut(),
            Some(invoke_host_callback_call_js),
            &mut tsfn,
        ) != NAPI_OK
            || tsfn.is_null()
        {
            return serde_json::json!({
                "ok": false,
                "code": "NAPI_ERROR",
                "error": "创建 HostBridge ThreadsafeFunction 失败"
            })
            .to_string();
        }

        let shared_sync = Arc::new(SendTsfn(tsfn));
        let shared_event = Arc::clone(&shared_sync);
        let sync_cb = Arc::new(move |op_json: &str| dispatch_host_tsfn_sync(&shared_sync, op_json));
        let event_cb = Arc::new(move |op_json: &str| {
            dispatch_host_tsfn_fire_and_forget(&shared_event, op_json)
        });
        register_host_bridge(Arc::new(CallbackHostBridge::new(sync_cb, Some(event_cb))));
        serde_json::json!({
            "ok": true,
            "data": { "registered": true }
        })
        .to_string()
    })
    .unwrap_or_else(|_| {
        r#"{"ok":false,"code":"PANIC","error":"registerHostBridge 发生未捕获异常"}"#.to_string()
    });
    create_js_string(env, &json)
}

unsafe extern "C" fn napi_reset_core(env: NapiEnv, _info: NapiCallbackInfo) -> NapiValue {
    reset_core();
    create_js_string(env, r#"{"ok":true}"#)
}

unsafe extern "C" fn napi_attach_native_scheme_handler(
    env: NapiEnv,
    info: NapiCallbackInfo,
) -> NapiValue {
    let attached = std::panic::catch_unwind(|| {
        let mut argc: usize = 2;
        let mut argv: [NapiValue; 2] = [null_mut(), null_mut()];
        if napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        ) != NAPI_OK
            || argc < 2
            || argv[1].is_null()
        {
            return false;
        }
        let Ok(web_tag) = read_js_string(env, argv[0]) else {
            return false;
        };
        arkweb_native::attach_native_scheme_handler(env, &web_tag, argv[1]).unwrap_or(false)
    })
    .unwrap_or(false);

    let mut out: NapiValue = null_mut();
    if napi_get_boolean(env, attached, &mut out) == NAPI_OK {
        out
    } else {
        null_mut()
    }
}

fn make_method(name: &'static [u8], method: NapiCallback) -> NapiPropertyDescriptor {
    NapiPropertyDescriptor {
        utf8name: name.as_ptr() as *const c_char,
        name: null_mut(),
        method,
        getter: None,
        setter: None,
        value: null_mut(),
        attributes: NAPI_DEFAULT,
        data: null_mut(),
    }
}

/// 标准 Node-API / OpenHarmony 原生模块初始化入口（`dlopen` 加载并导出给 ArkTS）。
///
/// # Safety
/// 由 OpenHarmony NAPI 引擎以合法的 `env` 与 `exports` 对象调用。
#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(env: NapiEnv, exports: NapiValue) -> NapiValue {
    let props = [
        make_method(b"initCore\0", Some(napi_init_core)),
        make_method(b"invokeCommand\0", Some(napi_invoke_command)),
        make_method(
            b"dispatchSchemeRequest\0",
            Some(napi_dispatch_scheme_request),
        ),
        make_method(
            b"getBridgeSessionToken\0",
            Some(napi_get_bridge_session_token),
        ),
        make_method(
            b"registerSecretStoreBridge\0",
            Some(napi_register_secret_store_bridge),
        ),
        make_method(b"registerHostBridge\0", Some(napi_register_host_bridge)),
        make_method(b"resetCore\0", Some(napi_reset_core)),
        make_method(
            b"attachNativeSchemeHandler\0",
            Some(napi_attach_native_scheme_handler),
        ),
    ];
    let _ = napi_define_properties(env, exports, props.len(), props.as_ptr());
    exports
}

const MODULE_NAME: &[u8] = b"mini_hbut_ohos\0";

static mut OHOS_NAPI_MODULE: NapiModule = NapiModule {
    nm_version: 1,
    nm_flags: 0,
    nm_filename: null(),
    nm_register_func: Some(napi_register_module_v1),
    nm_modname: MODULE_NAME.as_ptr() as *const c_char,
    nm_priv: null_mut(),
    reserved: [null_mut(); 4],
};

extern "C" fn register_ohos_napi_module() {
    // SAFETY: 在动态库加载 `.init_array` 阶段单线程向 OpenHarmony NAPI 模块管理器注册本模块。
    unsafe {
        napi_module_register(std::ptr::addr_of_mut!(OHOS_NAPI_MODULE));
    }
}

#[used]
#[link_section = ".init_array"]
static REGISTER_OHOS_NAPI_MODULE_INIT: extern "C" fn() = register_ohos_napi_module;
