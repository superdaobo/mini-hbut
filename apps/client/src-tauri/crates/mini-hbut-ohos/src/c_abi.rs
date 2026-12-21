//! C ABI 导出层（保留 Phase 1 全部符号兼容并补充进程内 Scheme 分发入口）。

use std::ffi::{CStr, CString};
use std::os::raw::c_char;

use crate::runtime::{dispatch_scheme_request, init_core, invoke_command, OhosInitConfig};

fn to_c_string(text: String) -> *mut c_char {
    let sanitized = text.replace('\0', "");
    match CString::new(sanitized) {
        Ok(cstr) => cstr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// C ABI 导出：使用 JSON 配置初始化 OHOS 核心，返回须由 [`mini_hbut_ohos_free_string`] 释放的 JSON 字符串。
///
/// # Safety
/// `config_json` 必须为有效 NUL 结尾 UTF-8 字符串指针或空指针。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_init_core(config_json: *const c_char) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if config_json.is_null() {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "config_json 不能为空指针"
            })
            .to_string();
        }
        // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
        let raw = match unsafe { CStr::from_ptr(config_json) }.to_str() {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("config_json 不是有效 UTF-8: {err}")
                })
                .to_string();
            }
        };
        let config: OhosInitConfig = match serde_json::from_str(raw) {
            Ok(cfg) => cfg,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("解析初始化配置失败: {err}")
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
    });

    match result {
        Ok(json) => to_c_string(json),
        Err(_) => to_c_string(
            r#"{"ok":false,"code":"PANIC","error":"mini_hbut_ohos_init_core 发生未捕获异常"}"#
                .to_string(),
        ),
    }
}

/// C ABI 导出：分发核心命令并返回须由 [`mini_hbut_ohos_free_string`] 释放的标准 JSON 信封。
///
/// # Safety
/// `command` 与 `args_json` 必须为有效 NUL 结尾 UTF-8 字符串指针（`args_json` 允许为空指针视为 `{}`）。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_invoke_command(
    command: *const c_char,
    args_json: *const c_char,
) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if command.is_null() {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "command 不能为空指针"
            })
            .to_string();
        }
        // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
        let cmd = match unsafe { CStr::from_ptr(command) }.to_str() {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_PARAMS",
                    "error": format!("command 不是有效 UTF-8: {err}")
                })
                .to_string();
            }
        };
        let args = if args_json.is_null() {
            "{}"
        } else {
            // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
            match unsafe { CStr::from_ptr(args_json) }.to_str() {
                Ok(text) => text,
                Err(err) => {
                    return serde_json::json!({
                        "ok": false,
                        "code": "INVALID_JSON_ARGS",
                        "error": format!("args_json 不是有效 UTF-8: {err}")
                    })
                    .to_string();
                }
            }
        };
        invoke_command(cmd, args)
    });

    match result {
        Ok(json) => to_c_string(json),
        Err(_) => to_c_string(
            r#"{"ok":false,"code":"PANIC","error":"mini_hbut_ohos_invoke_command 发生未捕获异常"}"#
                .to_string(),
        ),
    }
}

/// C ABI 导出：进程内内存态执行一次 Scheme/Bridge 路由转发（零明文 TCP 端口）。
///
/// # Safety
/// `request_json` 必须为有效 NUL 结尾 UTF-8 字符串指针或空指针。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_dispatch_scheme_request(
    request_json: *const c_char,
) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if request_json.is_null() {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "request_json 不能为空指针"
            })
            .to_string();
        }
        // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
        let raw = match unsafe { CStr::from_ptr(request_json) }.to_str() {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("request_json 不是有效 UTF-8: {err}")
                })
                .to_string();
            }
        };
        dispatch_scheme_request(raw)
    });

    match result {
        Ok(json) => to_c_string(json),
        Err(_) => to_c_string(
            r#"{"ok":false,"code":"PANIC","error":"mini_hbut_ohos_dispatch_scheme_request 发生未捕获异常"}"#
                .to_string(),
        ),
    }
}

/// C ABI 导出：释放由本 crate 返回的 C 字符串指针（空指针安全忽略）。
///
/// # Safety
/// `ptr` 必须为空指针，或由本 crate 的 `mini_hbut_ohos_*` 函数返回且尚未释放过的指针。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_free_string(ptr: *mut c_char) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: 指针由 `CString::into_raw` 分配且仅释放一次。
    let _ = unsafe { CString::from_raw(ptr) };
}
