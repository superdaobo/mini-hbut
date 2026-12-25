//! Android 游乐场原生容器 JNI 桥接（#1547）。
//!
//! 容器直接挂在主 Activity 的 DecorView 上，不创建独立 Android Activity。
//! 采用纯浏览器 HTTPS Cookie 模式：容器网页直接用自己的 `fetch('/auth/...')`
//! 与原生 `CookieManager` 通信，不暴露 Tauri IPC 或自定义认证 JS 桥。
//! `bridge_script` 仅用于注入容器标记（`data-miniapp-container`）等无害 UI 提示。

#[cfg(target_os = "android")]
mod imp {
    use std::sync::mpsc;
    use std::time::Duration;

    use ::tauri::WebviewWindow;

    const CLASS_NAME: &str = "com.hbut.mini.appcenter.PlaygroundNativeContainer";
    const JNI_TIMEOUT: Duration = Duration::from_secs(5);

    fn find_container_class<'local>(
        env: &mut jni::JNIEnv<'local>,
        activity: &jni::objects::JObject<'_>,
    ) -> Result<jni::objects::JClass<'local>, String> {
        let name = env
            .new_string(CLASS_NAME)
            .map_err(|err| format!("构造类名失败: {err}"))?;
        let class_obj = env
            .call_method(
                activity,
                "getAppClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[jni::objects::JValue::Object(&name)],
            )
            .map_err(|err| format!("加载原生容器类失败: {err}"))?
            .l()
            .map_err(|err| format!("读取原生容器 Class 失败: {err}"))?;
        Ok(jni::objects::JClass::from(class_obj))
    }

    fn call_static_bool(
        window: &WebviewWindow,
        method: &'static str,
        sig: &'static str,
        strings: Vec<String>,
        include_activity: bool,
    ) -> Result<bool, String> {
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |view| {
                view.jni_handle().exec(move |env, activity, _webview| {
                    let outcome = (|| -> jni::errors::Result<bool> {
                        env.with_local_frame(32, |env| {
                            let class = find_container_class(env, activity)
                                .map_err(|_| jni::errors::Error::NullPtr("Class"))?;
                            let mut args: Vec<jni::objects::JValue<'_, '_>> = Vec::new();
                            if include_activity {
                                args.push(jni::objects::JValue::Object(activity));
                            }
                            let mut jstrings = Vec::new();
                            for text in &strings {
                                jstrings.push(env.new_string(text)?);
                            }
                            for js in &jstrings {
                                args.push(jni::objects::JValue::Object(js));
                            }
                            env.call_static_method(class, method, sig, &args)?.z()
                        })
                    })();
                    if env.exception_check().unwrap_or(true) {
                        let _ = env.exception_clear();
                    }
                    let _ = tx.send(outcome);
                });
            })
            .map_err(|err| format!("调度 Android 主窗口 WebView 失败: {err}"))?;
        match rx.recv_timeout(JNI_TIMEOUT) {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(err)) => Err(format!("JNI 调用失败: {err}")),
            Err(_) => Err("Android 原生容器操作超时".to_string()),
        }
    }

    pub fn open(window: &WebviewWindow, url: &str, bridge_script: &str) -> Result<(), String> {
        validate_bridge_script(bridge_script)?;
        let ok = call_static_bool(
            window,
            "open",
            "(Landroid/app/Activity;Ljava/lang/String;Ljava/lang/String;)Z",
            vec![url.to_string(), bridge_script.to_string()],
            true,
        )?;
        if ok {
            Ok(())
        } else {
            Err("创建 Android 原生游乐场容器失败".to_string())
        }
    }

    pub fn close(window: &WebviewWindow) -> Result<(), String> {
        let ok = call_static_bool(
            window,
            "close",
            "(Landroid/app/Activity;)Z",
            Vec::new(),
            true,
        )?;
        if ok {
            Ok(())
        } else {
            Err("关闭 Android 原生游乐场容器失败".to_string())
        }
    }

    pub fn is_open(window: &WebviewWindow) -> bool {
        call_static_bool(window, "isOpen", "()Z", Vec::new(), false).unwrap_or(false)
    }

    pub fn navigate(window: &WebviewWindow, url: &str) -> Result<(), String> {
        let ok = call_static_bool(
            window,
            "navigate",
            "(Landroid/app/Activity;Ljava/lang/String;)Z",
            vec![url.to_string()],
            true,
        )?;
        if ok {
            Ok(())
        } else {
            Err("Android 原生容器导航被拒绝".to_string())
        }
    }

    pub fn reload(window: &WebviewWindow) -> Result<(), String> {
        let ok = call_static_bool(
            window,
            "reload",
            "(Landroid/app/Activity;)Z",
            Vec::new(),
            true,
        )?;
        if ok {
            Ok(())
        } else {
            Err("Android 原生容器刷新失败".to_string())
        }
    }

    pub fn eval_js(window: &WebviewWindow, script: &str) -> Result<(), String> {
        if script.len() > 64 * 1024 {
            return Err("原生容器回传脚本过大".to_string());
        }
        let ok = call_static_bool(
            window,
            "evalJs",
            "(Landroid/app/Activity;Ljava/lang/String;)Z",
            vec![script.to_string()],
            true,
        )?;
        if ok {
            Ok(())
        } else {
            Err("Android 原生容器执行脚本失败（容器可能已关闭）".to_string())
        }
    }

    pub fn current_url(window: &WebviewWindow) -> Option<String> {
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |view| {
                view.jni_handle().exec(move |env, activity, _webview| {
                    let outcome = (|| -> jni::errors::Result<Option<String>> {
                        env.with_local_frame(16, |env| {
                            let class = find_container_class(env, activity)
                                .map_err(|_| jni::errors::Error::NullPtr("Class"))?;
                            let obj = env
                                .call_static_method(
                                    class,
                                    "currentUrl",
                                    "()Ljava/lang/String;",
                                    &[],
                                )?
                                .l()?;
                            if obj.is_null() {
                                return Ok(None);
                            }
                            let js = jni::objects::JString::from(obj);
                            let text: String = env.get_string(&js)?.into();
                            Ok(Some(text))
                        })
                    })();
                    if env.exception_check().unwrap_or(true) {
                        let _ = env.exception_clear();
                    }
                    let _ = tx.send(outcome.ok().flatten());
                });
            })
            .ok()?;
        rx.recv_timeout(Duration::from_secs(2)).ok().flatten()
    }

    pub fn set_visible(window: &WebviewWindow, visible: bool) -> Result<(), String> {
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |view| {
                view.jni_handle().exec(move |env, activity, _webview| {
                    let outcome = (|| -> jni::errors::Result<bool> {
                        env.with_local_frame(16, |env| {
                            let class = find_container_class(env, activity)
                                .map_err(|_| jni::errors::Error::NullPtr("Class"))?;
                            env.call_static_method(
                                class,
                                "setVisible",
                                "(Landroid/app/Activity;Z)Z",
                                &[
                                    jni::objects::JValue::Object(activity),
                                    jni::objects::JValue::Bool(visible as u8),
                                ],
                            )?
                            .z()
                        })
                    })();
                    if env.exception_check().unwrap_or(true) {
                        let _ = env.exception_clear();
                    }
                    let _ = tx.send(outcome);
                });
            })
            .map_err(|err| format!("调度 Android 主窗口 WebView 失败: {err}"))?;
        match rx.recv_timeout(JNI_TIMEOUT) {
            Ok(Ok(true)) => Ok(()),
            _ => Err("设置 Android 原生容器可见性失败".to_string()),
        }
    }

    pub(crate) fn validate_bridge_script(script: &str) -> Result<(), String> {
        if script.trim().is_empty() {
            return Err("容器标记注入脚本不能为空".to_string());
        }
        if script.len() > 256 * 1024 {
            return Err("容器标记注入脚本过大".to_string());
        }
        Ok(())
    }

    pub fn clear_cookies(window: &WebviewWindow) -> Result<(), String> {
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |view| {
                view.jni_handle().exec(move |env, activity, _webview| {
                    let outcome = (|| -> jni::errors::Result<bool> {
                        env.with_local_frame(16, |env| {
                            let class = find_container_class(env, activity)
                                .map_err(|_| jni::errors::Error::NullPtr("Class"))?;
                            let _ = activity;
                            env.call_static_method(class, "clearCookies", "()Z", &[])?
                                .z()
                        })
                    })();
                    if env.exception_check().unwrap_or(true) {
                        let _ = env.exception_clear();
                    }
                    let _ = tx.send(outcome);
                });
            })
            .map_err(|err| format!("调度 Android 主窗口 WebView 失败: {err}"))?;
        match rx.recv_timeout(JNI_TIMEOUT) {
            Ok(Ok(true)) => Ok(()),
            _ => Err("清理游乐场 Cookie 失败".to_string()),
        }
    }

    fn jstring_to_rust(env: &mut jni::JNIEnv<'_>, value: &jni::objects::JString<'_>) -> String {
        if value.is_null() {
            return String::new();
        }
        let result = env.get_string(value);
        if env.exception_check().unwrap_or(true) {
            let _ = env.exception_clear();
        }
        result.map(|s| s.into()).unwrap_or_default()
    }

    #[no_mangle]
    pub extern "system" fn Java_com_hbut_mini_appcenter_PlaygroundNativeContainer_nativeOnEvent(
        mut env: jni::JNIEnv<'_>,
        _this: jni::objects::JObject<'_>,
        action: jni::objects::JString<'_>,
        detail: jni::objects::JString<'_>,
    ) {
        let action_str = jstring_to_rust(&mut env, &action);
        let detail_str = jstring_to_rust(&mut env, &detail);
        super::mini_app_container::on_mobile_container_event(&action_str, &detail_str);
    }

    #[cfg(test)]
    mod tests {
        use super::validate_bridge_script;

        #[test]
        fn validates_bridge_script_shape() {
            assert!(validate_bridge_script(
                "document.documentElement.dataset.miniappContainer = '1'"
            )
            .is_ok());
            assert!(validate_bridge_script("").is_err());
            let huge = "document.body".to_string() + &"x".repeat(256 * 1024);
            assert!(validate_bridge_script(&huge).is_err());
        }
    }
}

#[cfg(not(target_os = "android"))]
mod imp {
    use ::tauri::WebviewWindow;

    const UNSUPPORTED: &str = "游乐场原生容器仅支持 Android";

    pub fn open(_window: &WebviewWindow, _url: &str, _bridge_script: &str) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn close(_window: &WebviewWindow) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn is_open(_window: &WebviewWindow) -> bool {
        false
    }

    pub fn navigate(_window: &WebviewWindow, _url: &str) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn reload(_window: &WebviewWindow) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn eval_js(_window: &WebviewWindow, _script: &str) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn current_url(_window: &WebviewWindow) -> Option<String> {
        None
    }

    pub fn set_visible(_window: &WebviewWindow, _visible: bool) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub fn clear_cookies(_window: &WebviewWindow) -> Result<(), String> {
        Ok(())
    }

    pub(crate) fn validate_bridge_script(script: &str) -> Result<(), String> {
        if script.trim().is_empty() || script.len() > 256 * 1024 {
            return Err("容器标记注入脚本不合法".to_string());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::validate_bridge_script;

        #[test]
        fn non_android_stub_validates_bridge_script() {
            assert!(validate_bridge_script(
                "document.documentElement.dataset.miniappContainer = '1'"
            )
            .is_ok());
            assert!(validate_bridge_script("").is_err());
        }
    }
}

#[allow(unused_imports)]
pub(crate) use imp::validate_bridge_script;
pub use imp::{
    clear_cookies, close, current_url, eval_js, is_open, navigate, open, reload, set_visible,
};
