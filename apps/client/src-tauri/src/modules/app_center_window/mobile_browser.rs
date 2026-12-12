//! The system browser owns the browsing surface. No Tauri bridge, profile
//! directory, account identifier or bearer token crosses into the page.
use tauri::WebviewWindow;
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

pub(super) async fn launch(window: &WebviewWindow, address: String) -> bool {
    let (tx, rx) = oneshot::channel();
    let scheduled = window.with_webview(move |view| {
        #[cfg(target_os = "android")]
        view.jni_handle().exec(move |env, activity, _webview| {
            if tx.is_closed() {
                return;
            }
            let opened = open_custom_tab(env, activity, &address);
            let _ = tx.send(opened);
        });

        #[cfg(target_os = "ios")]
        {
            if tx.is_closed() {
                return;
            }
            let opened = std::ffi::CString::new(address).is_ok_and(|url| {
                // SAFETY: with_webview runs on the UI thread. The borrowed
                // UIViewController and UTF-8 string live throughout this call.
                unsafe { hbut_present_approved_browser(view.view_controller(), url.as_ptr()) }
            });
            let _ = tx.send(opened);
        }
    });
    scheduled.is_ok() && matches!(timeout(Duration::from_secs(5), rx).await, Ok(Ok(true)))
}

#[cfg(target_os = "android")]
fn open_custom_tab(
    env: &mut jni::JNIEnv<'_>,
    activity: &jni::objects::JObject<'_>,
    address: &str,
) -> bool {
    use jni::objects::{JClass, JValue};

    let result = env.with_local_frame(12, |env| -> jni::errors::Result<bool> {
        let loader = env
            .call_method(activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let name = env.new_string("com.hbut.mini.appcenter.ApprovedBrowser")?;
        let class = JClass::from(
            env.call_method(
                loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )?
            .l()?,
        );
        let url = env.new_string(address)?;
        env.call_static_method(
            class,
            "launch",
            "(Landroid/app/Activity;Ljava/lang/String;)Z",
            &[JValue::Object(activity), JValue::Object(&url)],
        )?
        .z()
    });
    if env.exception_check().unwrap_or(true) {
        let _ = env.exception_clear();
        return false;
    }
    result.unwrap_or(false)
}

#[cfg(target_os = "ios")]
unsafe extern "C" {
    fn hbut_present_approved_browser(
        controller: *mut std::ffi::c_void,
        address: *const std::ffi::c_char,
    ) -> bool;
}
