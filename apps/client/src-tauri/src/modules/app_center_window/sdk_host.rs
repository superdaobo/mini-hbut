//! 每次点击新建宿主。原生编号仅在宿主和主窗口之间流转，网页无法获取或提供编号。
use super::sdk_navigation::Policy;
use super::{extract_school_login_deeplink, APP_CENTER_SCHOOL_LOGIN_EVENT};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};
use url::Url;

struct Session {
    app: AppHandle,
    id: String,
    app_id: String,
    account: String,
    policy: Policy,
    issuer_checked: bool,
    pending: Option<String>,
    finished: bool,
}

static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);
static GENERATION: AtomicU64 = AtomicU64::new(0);

async fn same_student(window: &WebviewWindow, account: &str) -> bool {
    let state = window.state::<crate::AppState>();
    let client = state.client.read().await;
    !account.is_empty()
        && client.is_logged_in
        && client
            .user_info
            .as_ref()
            .is_some_and(|user| !user.role.is_teacher() && user.student_id == account)
}

pub(super) async fn launch(
    window: &WebviewWindow,
    app_id: &str,
    account: &str,
    url: &Url,
) -> Result<String, String> {
    if !same_student(window, account).await {
        return Err("account_required".into());
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let catalog = crate::school_verify::app_catalog::app_center_fetch_catalog().await?;
    let policy = Policy::reviewed(&catalog, app_id, url).ok_or("app_unavailable")?;
    if !same_student(window, account).await {
        return Err("account_changed".into());
    }
    let id = format!("{:032x}", rand::random::<u128>());
    {
        let mut active = ACTIVE.lock().map_err(|_| "unavailable")?;
        if active.is_some() || generation != GENERATION.load(Ordering::SeqCst) {
            return Err("stale_launch".into());
        }
        *active = Some(Session {
            app: window.app_handle().clone(),
            id: id.clone(),
            app_id: app_id.to_owned(),
            account: account.to_owned(),
            policy,
            issuer_checked: false,
            pending: None,
            finished: false,
        });
    }
    if !ui(window, &id, "open", url.as_str()).await || !same_student(window, account).await {
        close(window, &id).await;
        return Err("container_unavailable".into());
    }
    Ok(id)
}

// 两端原生导航代理的同步回调。没有 JS 接口；只向主窗转交一次合法请求。
fn event(id: &str, action: &str, raw: &str) -> bool {
    let Ok(mut active) = ACTIVE.lock() else {
        return false;
    };
    let Some(s) = active.as_mut().filter(|s| s.id == id) else {
        return false;
    };
    match action {
        "close" => {
            *active = None;
            true
        }
        // 授权页可能先于主窗收到决定的响应；允许原 WebView 在隐藏期间完成回调。
        "page" => s.policy.allows(raw, false),
        "resource" => s.policy.allows(raw, true),
        "issuer" => {
            s.issuer_checked = !s.finished && s.pending.is_none() && s.policy.issuer(raw);
            s.issuer_checked
        }
        "login" if s.issuer_checked && s.pending.is_none() && !s.finished => {
            s.issuer_checked = false;
            let Some(link) = extract_school_login_deeplink(raw) else {
                return false;
            };
            s.pending = Some(link.request_id);
            let payload = json!({
                "appId": s.app_id, "url": link.canonical_url,
                "launchId": s.id, "catalogNavigation": true,
            });
            let app = s.app.clone();
            let ticket = s.id.clone();
            drop(active);
            if app
                .emit_to("main", APP_CENTER_SCHOOL_LOGIN_EVENT, payload)
                .is_err()
            {
                return false;
            }
            // 主窗重载或事件丢失时清理隐藏的临时视图。旧计时器不能触及下一次启动。
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(330)).await;
                let expired = ACTIVE.lock().is_ok_and(|mut slot| {
                    slot.take_if(|s| s.id == ticket && s.pending.is_some())
                        .is_some()
                });
                if expired {
                    if let Some(main) = app.get_webview_window("main") {
                        ui(&main, &ticket, "close", "").await;
                    }
                }
            });
            true
        }
        _ => false,
    }
}

async fn close(window: &WebviewWindow, id: &str) {
    event(id, "close", "");
    ui(window, id, "close", "").await;
}

pub(super) async fn clear(window: &WebviewWindow) -> usize {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    let old = ACTIVE.lock().ok().and_then(|mut slot| slot.take());
    if let Some(s) = old {
        ui(window, &s.id, "close", "").await;
        return 1;
    }
    0
}

pub(super) async fn feedback(
    window: &WebviewWindow,
    app_id: &str,
    id: &str,
    request_id: Option<String>,
    outcome: &str,
) -> bool {
    let account = ACTIVE.lock().ok().and_then(|slot| {
        slot.as_ref()
            .filter(|s| s.app_id == app_id && s.id == id && s.pending.is_some())
            .map(|s| s.account.clone())
    });
    let Some(account) = account else { return false };
    if !same_student(window, &account).await || !matches!(outcome, "check" | "approved") {
        close(window, id).await;
        return false;
    }
    {
        let Ok(mut slot) = ACTIVE.lock() else {
            return false;
        };
        let Some(s) = slot.as_mut().filter(|s| s.id == id && s.pending.is_some()) else {
            return false;
        };
        if outcome == "check" {
            return s.pending == request_id;
        }
        s.pending = None;
        s.finished = true;
    }
    if !ui(window, id, "show", "").await {
        close(window, id).await;
        return false;
    }
    true
}

async fn ui(window: &WebviewWindow, id: &str, action: &'static str, url: &str) -> bool {
    let (tx, rx) = oneshot::channel();
    let id = id.to_owned();
    let url = url.to_owned();
    let scheduled = window.with_webview(move |view| {
        #[cfg(target_os = "android")]
        view.jni_handle().exec(move |env, activity, _| {
            if tx.is_closed() && action != "close" {
                return;
            }
            let result = android::dispatch(env, activity, &id, action, &url);
            let _ = tx.send(result);
        });
        #[cfg(target_os = "ios")]
        if !tx.is_closed() || action == "close" {
            let rules = if action == "open" {
                ACTIVE
                    .lock()
                    .ok()
                    .and_then(|slot| {
                        slot.as_ref()
                            .filter(|s| s.id == id)
                            .map(|s| s.policy.content_rules())
                    })
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let _ = tx.send(ios::dispatch(
                view.view_controller(),
                &id,
                action,
                &url,
                &rules,
            ));
        }
    });
    scheduled.is_ok() && matches!(timeout(Duration::from_secs(5), rx).await, Ok(Ok(true)))
}

#[cfg(target_os = "android")]
mod android {
    use jni::objects::{JObject, JString, JValue};
    use jni::JNIEnv;

    pub(super) fn dispatch(
        env: &mut JNIEnv<'_>,
        activity: &JObject<'_>,
        id: &str,
        action: &str,
        url: &str,
    ) -> bool {
        let result = env.with_local_frame(12, |env| -> jni::errors::Result<bool> {
            let class = hbut_android_runtime::load_class(
                env,
                activity,
                "com.hbut.mini.appcenter.SdkContainer",
            )?;
            let id = env.new_string(id)?;
            let action = env.new_string(action)?;
            let url = env.new_string(url)?;
            env.call_static_method(
                class,
                "dispatch",
                "(Landroid/app/Activity;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z",
                &[
                    JValue::Object(activity),
                    JValue::Object(&id),
                    JValue::Object(&action),
                    JValue::Object(&url),
                ],
            )?
            .z()
        });
        if env.exception_check().unwrap_or(true) {
            let _ = env.exception_clear();
            return false;
        }
        result.unwrap_or(false)
    }

    #[no_mangle]
    pub extern "system" fn Java_com_hbut_mini_appcenter_SdkContainer_nativeEvent(
        mut env: JNIEnv<'_>,
        _class: JObject<'_>,
        id: JString<'_>,
        action: JString<'_>,
        url: JString<'_>,
    ) -> jni::sys::jboolean {
        let read = |env: &mut JNIEnv<'_>, s: &JString<'_>| -> String {
            env.get_string(s).map(Into::into).unwrap_or_default()
        };
        super::event(
            &read(&mut env, &id),
            &read(&mut env, &action),
            &read(&mut env, &url),
        )
        .into()
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::{c_char, c_void, CStr, CString};

    unsafe extern "C" {
        fn hbut_sdk_view(
            host: *mut c_void,
            id: *const c_char,
            action: *const c_char,
            url: *const c_char,
            rules: *const c_char,
        ) -> bool;
    }

    pub(super) fn dispatch(
        host: *mut c_void,
        id: &str,
        action: &str,
        url: &str,
        rules: &str,
    ) -> bool {
        let Ok(rules) = CString::new(rules) else {
            return false;
        };
        let (Ok(id), Ok(action), Ok(url)) =
            (CString::new(id), CString::new(action), CString::new(url))
        else {
            return false;
        };
        // with_webview 提供当前 UI 线程的控制器，所有字符串在同步调用期间存活。
        unsafe {
            hbut_sdk_view(
                host,
                id.as_ptr(),
                action.as_ptr(),
                url.as_ptr(),
                rules.as_ptr(),
            )
        }
    }

    #[no_mangle]
    pub unsafe extern "C" fn hbut_sdk_event(
        id: *const c_char,
        action: *const c_char,
        url: *const c_char,
    ) -> bool {
        if id.is_null() || action.is_null() || url.is_null() {
            return false;
        }
        // 原生代理只在同步回调内借用 NSString.UTF8String。
        unsafe {
            super::event(
                CStr::from_ptr(id).to_str().unwrap_or_default(),
                CStr::from_ptr(action).to_str().unwrap_or_default(),
                CStr::from_ptr(url).to_str().unwrap_or_default(),
            )
        }
    }
}
