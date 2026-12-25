//! iOS 湖工游乐场原生全屏容器 FFI 封装层（#1546）。
//!
//! 原生层 `mobile/ios/PlaygroundContainer.m` 在主 App 窗口上叠加全屏 WKWebView 与
//! 液态玻璃胶囊（更多/关闭）。本模块只提供 C ABI 安全封装与非 iOS 平台同名空实现，
//! 不在容器内注入任何 Tauri IPC。
//!
//! 说明：由主模块通过 `#[path = "mini_app_container_ios.rs"] pub mod ios;` 引入，
//! 无需修改 `modules/mod.rs` 的公共导出表。
//!
//! 反向回调（由 `mini_app_container.rs` 导出符号）：
//! - `hbut_playground_ios_on_event(action: *const c_char, detail: *const c_char)`
//!   action ∈ `"close"` / `"back"` / `"logout"` / `"school_login_deeplink"`（此时 detail 为深链 URL）
//! - `hbut_playground_ios_on_bridge_message(json_body: *const c_char)`
//!   桥消息 JSON 字符串，格式由 `build_ios_container_bridge_script()` 生成。

#![allow(dead_code)]

use std::ffi::CString;

pub const PLAYGROUND_ORIGIN: &str = "https://playground.xn--vhq74jc2fzpchter27a.com";

/// 校验 URL 是否为游乐场精确 HTTPS origin（容器冷启动与返回首页只接受这个地址）。
pub fn is_exact_playground_https_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Ok(parsed) = url::Url::parse(trimmed) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return false;
    }
    parsed.origin().ascii_serialization() == PLAYGROUND_ORIGIN
}

fn into_cstring(label: &str, value: &str) -> Result<CString, String> {
    if value.is_empty() {
        return Err(format!("{label} 不能为空"));
    }
    CString::new(value.as_bytes()).map_err(|_| format!("{label} 包含非法 NUL 字符"))
}

/// 构造 iOS 原生容器的桥脚本（注入主框架 documentStart）。
/// 通过 `window.webkit.messageHandlers.miniHbutContainer.postMessage` 发送请求，
/// 结果由 Rust 调用 `eval_js` 执行 `__miniHbutResolve(requestId, response)` 回传 Promise。
pub fn build_ios_container_bridge_script() -> String {
    r#"(() => {
  if (window.miniHbutNative) return;
  const pending = new Map();
  window.__miniHbutPending = pending;
  window.__miniHbutResolve = function(id, payload) {
    const fn = pending.get(String(id));
    if (fn) {
      pending.delete(String(id));
      try { fn(payload); } catch (_) {}
    }
  };
  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    const arr = new Uint32Array(2);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(arr);
    }
    return 'ios_' + Date.now().toString(36) + '_' + arr[0] + '_' + arr[1] + '_' + Math.floor(Math.random() * 1e9);
  }
  function send(req) {
    return new Promise((resolve, reject) => {
      if (!req || typeof req !== 'object') {
        reject(new Error('invalid_request'));
        return;
      }
      const action = String(req.action || '');
      if (!['login', 'session', 'heartbeat', 'logout', 'openExternal'].includes(action)) {
        reject(new Error('unsupported_action'));
        return;
      }
      const requestId = typeof req.request_id === 'string' && req.request_id ? req.request_id : makeId();
      if (requestId.length > 128 || pending.has(requestId)) {
        reject(new Error('duplicate_or_invalid_request_id'));
        return;
      }
      const pageOrigin = location.origin;
      if (pageOrigin !== 'https://playground.xn--vhq74jc2fzpchter27a.com') {
        reject(new Error('bridge_origin_not_allowed'));
        return;
      }
      const timer = setTimeout(() => {
        if (pending.delete(requestId)) reject(new Error('bridge_timeout'));
      }, 180000);
      pending.set(requestId, (value) => { clearTimeout(timer); resolve(value); });
      try {
        window.webkit.messageHandlers.miniHbutContainer.postMessage(JSON.stringify({
          protocol_version: 1,
          type: 'mini-hbut:container:auth',
          action,
          request_id: requestId,
          page_origin: pageOrigin
        }));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(err);
      }
    });
  }
  window.miniHbutNative = Object.freeze({ protocolVersion: 1, send });
})();"#
        .to_string()
}

#[cfg(target_os = "ios")]
mod native {
    use super::into_cstring;
    use std::ffi::{c_char, c_void, CStr};

    extern "C" {
        fn hbut_playground_ios_open(start_url: *const c_char, bridge_script: *const c_char);
        fn hbut_playground_ios_close();
        fn hbut_playground_ios_is_open() -> bool;
        fn hbut_playground_ios_navigate(url: *const c_char);
        fn hbut_playground_ios_eval_js(script: *const c_char);
        fn hbut_playground_ios_get_current_url() -> *mut c_char;
        fn hbut_playground_ios_set_visible(visible: bool);
        fn hbut_playground_ios_clear_playground_cookies();
        fn free(ptr: *mut c_void);
    }

    pub fn open(url: &str, script: &str) -> Result<(), String> {
        let c_url = into_cstring("启动地址", url)?;
        let c_script = into_cstring("桥脚本", script)?;
        unsafe { hbut_playground_ios_open(c_url.as_ptr(), c_script.as_ptr()) };
        if is_open() {
            Ok(())
        } else {
            Err("iOS 原生容器创建失败（主窗口未就绪或参数被拒）".to_string())
        }
    }

    pub fn close() -> Result<(), String> {
        unsafe { hbut_playground_ios_close() };
        Ok(())
    }

    pub fn is_open() -> bool {
        unsafe { hbut_playground_ios_is_open() }
    }

    pub fn navigate(url: &str) -> Result<(), String> {
        let c_url = into_cstring("导航地址", url)?;
        unsafe { hbut_playground_ios_navigate(c_url.as_ptr()) };
        Ok(())
    }

    pub fn eval_js(script: &str) -> Result<(), String> {
        let c_script = into_cstring("脚本", script)?;
        unsafe { hbut_playground_ios_eval_js(c_script.as_ptr()) };
        Ok(())
    }

    pub fn current_url() -> Option<String> {
        unsafe {
            let ptr = hbut_playground_ios_get_current_url();
            if ptr.is_null() {
                return None;
            }
            let value = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            free(ptr as *mut c_void);
            if value.is_empty() {
                None
            } else {
                Some(value)
            }
        }
    }

    pub fn set_visible(visible: bool) -> Result<(), String> {
        unsafe { hbut_playground_ios_set_visible(visible) };
        Ok(())
    }

    pub fn clear_cookies() -> Result<(), String> {
        unsafe { hbut_playground_ios_clear_playground_cookies() };
        Ok(())
    }
}

#[cfg(not(target_os = "ios"))]
mod native {
    pub fn open(_url: &str, _bridge_script: &str) -> Result<(), String> {
        Err("游乐场 iOS 原生容器仅支持 iOS 平台".to_string())
    }

    pub fn close() -> Result<(), String> {
        Ok(())
    }

    pub fn is_open() -> bool {
        false
    }

    pub fn navigate(_url: &str) -> Result<(), String> {
        Err("游乐场 iOS 原生容器仅支持 iOS 平台".to_string())
    }

    pub fn eval_js(_script: &str) -> Result<(), String> {
        Err("游乐场 iOS 原生容器仅支持 iOS 平台".to_string())
    }

    pub fn current_url() -> Option<String> {
        None
    }

    pub fn set_visible(_visible: bool) -> Result<(), String> {
        Ok(())
    }

    pub fn clear_cookies() -> Result<(), String> {
        Ok(())
    }
}

pub use native::{
    clear_cookies, close, current_url, eval_js, is_open, navigate, open, set_visible,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_playground_url_accepts_only_https_origin() {
        assert!(is_exact_playground_https_url(
            "https://playground.xn--vhq74jc2fzpchter27a.com/"
        ));
        assert!(is_exact_playground_https_url(
            "https://playground.xn--vhq74jc2fzpchter27a.com"
        ));
        for bad in [
            "http://playground.xn--vhq74jc2fzpchter27a.com/",
            "https://playground.xn--vhq74jc2fzpchter27a.com.evil/",
            "https://playground.xn--vhq74jc2fzpchter27a.com:8443/",
            "https://user:pw@playground.xn--vhq74jc2fzpchter27a.com/",
            "https://mini.hbut.site/",
            "minihbut://school-login?request_id=x&code=y",
        ] {
            assert!(!is_exact_playground_https_url(bad), "应拒绝 {bad}");
        }
    }

    #[test]
    fn bridge_script_uses_native_message_handler_without_tauri_ipc() {
        let script = build_ios_container_bridge_script();
        assert!(script.contains("window.webkit.messageHandlers.miniHbutContainer.postMessage"));
        assert!(script.contains("window.__miniHbutResolve"));
        assert!(script.contains("window.miniHbutNative"));
        assert!(!script.contains("__TAURI__"));
        assert!(!script.contains("__mini_app_bridge"));
    }

    #[test]
    fn non_ios_stubs_are_safe() {
        if cfg!(target_os = "ios") {
            return;
        }
        assert!(!is_open());
        assert!(current_url().is_none());
        assert!(close().is_ok());
        assert!(open("https://playground.xn--vhq74jc2fzpchter27a.com/", "x").is_err());
        assert!(navigate("https://playground.xn--vhq74jc2fzpchter27a.com/").is_err());
        assert!(eval_js("1").is_err());
        assert!(set_visible(true).is_ok());
    }
}
