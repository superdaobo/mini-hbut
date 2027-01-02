//! 主应用本人操作。无网页桥、任意 URL、创建密钥或自动重试入口。
use crate::{
    db,
    diagnostics::{local_shell, same_account},
    AppState, DB_FILENAME,
};
use mini_hbut_core::{
    identity::{device_key::DeviceKeyStore, v2_signature::generate_nonce},
    school_verify::{
        account::AccountRequest,
        flow::{platform_supports_device_signing, resolve_school_verify_base},
        transport::SchoolVerifyTransport,
    },
};
use serde_json::Value;
use std::time::Duration;
use tauri::{Manager, State, Webview};

pub(crate) struct FrameGuard(String);

/// Tauri 的 Webview 标签无法区分其内的 iframe。仅向本地顶层文档注入进程内随机值，
/// 另由命令核对实际 webview、宿主窗口和 URL，不信任前端声明的来源。
pub(crate) fn frame_guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let token = generate_nonce();
    // iOS/macOS 正式包以 tauri://localhost 加载首页，自定义协议的路径可为空。
    // 只兼容首页的等价写法，仍同时核验主窗口、主 WebView 和精确来源。
    let script = format!(
        r#"
        if (window === window.top &&
            window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'main' &&
            window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label === 'main' &&
            !location.username && !location.password &&
            ['', '/', '/index.html'].includes(location.pathname) &&
            (['tauri://localhost','http://tauri.localhost','https://tauri.localhost'].includes(location.protocol+'//'+location.host)
             || ({} && ['http://localhost:5173','http://127.0.0.1:5173'].includes(location.origin)))) {{
            Object.defineProperty(window, '__HBUT_ACCOUNT_FRAME__', {{ value: '{}' }})
        }}"#,
        cfg!(debug_assertions),
        token
    );
    tauri::plugin::Builder::new("hbut-account-frame")
        .js_init_script(script)
        .setup(move |app, _| {
            app.manage(FrameGuard(token));
            Ok(())
        })
        .build()
}

fn allowed(view: &Webview) -> bool {
    view.window().label() == "main"
        && view
            .url()
            .is_ok_and(|url| allowed_home(view.label(), &url, cfg!(debug_assertions)))
}

fn allowed_home(label: &str, url: &url::Url, debug: bool) -> bool {
    local_shell(label, url, debug) && matches!(url.path(), "" | "/" | "/index.html")
}

#[test]
fn account_home_requires_a_local_main_document() {
    for address in [
        "tauri://localhost",
        "tauri://localhost#me",
        "tauri://localhost/",
        "tauri://localhost/index.html",
        "https://tauri.localhost/",
    ] {
        let url = url::Url::parse(address).unwrap();
        assert!(allowed_home("main", &url, false));
        assert!(!allowed_home("child", &url, true));
    }
    for address in [
        "tauri://localhost/other.html",
        "tauri://localhost.invalid",
        "tauri://user@localhost",
        "tauri://localhost:8000",
        "http://localhost:5173/",
        "https://example.invalid/",
    ] {
        let url = url::Url::parse(address).unwrap();
        assert!(!allowed_home("main", &url, false));
    }
}

async fn current(state: &AppState, expected: &str) -> Option<String> {
    let sid =
        tokio::task::spawn_blocking(|| db::repositories::latest_student_identity(DB_FILENAME))
            .await
            .ok()?
            .ok()??;
    let client = state.client.read().await;
    let user = client.user_info.as_ref()?;
    // expected 仅用于拒绝换号期间的迟到请求，永不作为签名身份。
    (sid == expected
        && !user.role.is_teacher()
        && same_account(client.is_logged_in, Some(&user.student_id), &sid))
    .then_some(sid)
}

#[tauri::command]
pub(crate) async fn identity_account_action(
    webview: Webview,
    state: State<'_, AppState>,
    guard: State<'_, FrameGuard>,
    frame: String,
    expected_account: String,
    action: String,
    payload: Value,
) -> Result<Value, &'static str> {
    if !allowed(&webview)
        || frame != guard.0
        || !platform_supports_device_signing(std::env::consts::OS)
    {
        return Err("account_required");
    }
    let request = AccountRequest::new(&action, payload)?;
    tokio::time::timeout(Duration::from_secs(25), async {
        let sid = current(&state, &expected_account)
            .await
            .ok_or("account_required")?;
        let key = tokio::task::spawn_blocking(|| DeviceKeyStore::real().load())
            .await
            .ok()
            .and_then(Result::ok)
            .flatten()
            .ok_or("device_key_unavailable")?;
        let transport = SchoolVerifyTransport::new(&resolve_school_verify_base())
            .map_err(|_| "network_error")?;
        request
            .execute(&transport, &key, &sid, || async {
                allowed(&webview) && current(&state, &sid).await.is_some()
            })
            .await
    })
    .await
    .map_err(|_| "client_timeout")?
}
