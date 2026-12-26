//! 扫码只返回本次交互结果。相机帧、二维码和登录凭证均不写日志或磁盘。
use serde::Serialize;
use tauri::WebviewWindow;

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum ScanResult {
    #[cfg(target_os = "ios")]
    Ok {
        text: String,
    },
    #[cfg(target_os = "ios")]
    Cancel,
    #[cfg(target_os = "ios")]
    Denied,
    #[cfg(target_os = "ios")]
    More,
    Unavailable,
}

#[tauri::command]
pub async fn scan_qr_code(window: WebviewWindow) -> ScanResult {
    if window.label() != "main" {
        return ScanResult::Unavailable;
    }
    #[cfg(target_os = "ios")]
    {
        ios::scan(window).await
    }
    #[cfg(not(target_os = "ios"))]
    ScanResult::Unavailable
}

#[cfg(target_os = "ios")]
mod ios {
    use super::{ScanResult, WebviewWindow};
    use std::ffi::c_void;
    use tokio::sync::oneshot;

    type Sender = oneshot::Sender<ScanResult>;
    unsafe extern "C" {
        fn hbut_scan_qr(
            controller: *mut c_void,
            context: *mut c_void,
            callback: extern "C" fn(*mut c_void, i32, *const u8, usize),
        );
    }

    extern "C" fn finish(context: *mut c_void, status: i32, bytes: *const u8, len: usize) {
        // SAFETY: 原生侧在关闭、拒绝、失败或销毁时只回调一次，归还本次请求的所有权。
        let sender = unsafe { Box::from_raw(context.cast::<Sender>()) };
        let result = match status {
            0 => ScanResult::Cancel,
            1 if !bytes.is_null() && (1..=8192).contains(&len) => {
                // SAFETY: NSData 在同步回调期间保持有效，立即复制而不保存借用。
                let data = unsafe { std::slice::from_raw_parts(bytes, len) };
                match String::from_utf8(data.to_vec()) {
                    Ok(text) => ScanResult::Ok { text },
                    Err(_) => ScanResult::Unavailable,
                }
            }
            2 => ScanResult::Denied,
            3 => ScanResult::More,
            _ => ScanResult::Unavailable,
        };
        let _ = sender.send(result);
    }

    pub async fn scan(window: WebviewWindow) -> ScanResult {
        let (tx, rx) = oneshot::channel();
        let scheduled = window.with_webview(move |view| {
            if tx.is_closed() {
                return;
            }
            let context = Box::into_raw(Box::new(tx)).cast();
            // SAFETY: Tauri 在主线程提供当前窗口的 UIViewController，原生持有回调上下文。
            unsafe { hbut_scan_qr(view.view_controller(), context, finish) }
        });
        if scheduled.is_err() {
            return ScanResult::Unavailable;
        }
        rx.await.unwrap_or(ScanResult::Unavailable)
    }
}
