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
    #[cfg(target_os = "ios")]
    NotFound,
    Unavailable,
}

#[tauri::command]
pub async fn scan_qr_code(window: WebviewWindow) -> ScanResult {
    if window.label() != "main" {
        return ScanResult::Unavailable;
    }
    #[cfg(target_os = "ios")]
    {
        ios::request(window, false).await
    }
    #[cfg(not(target_os = "ios"))]
    ScanResult::Unavailable
}

#[tauri::command]
pub async fn pick_qr_from_album(window: WebviewWindow) -> ScanResult {
    if window.label() != "main" {
        return ScanResult::Unavailable;
    }
    #[cfg(target_os = "ios")]
    {
        ios::request(window, true).await
    }
    #[cfg(not(target_os = "ios"))]
    ScanResult::Unavailable
}

#[cfg(target_os = "ios")]
mod ios {
    use super::{ScanResult, WebviewWindow};
    use std::ffi::c_void;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    };
    use std::time::Duration;
    use tokio::sync::oneshot;

    struct Pending {
        sender: Mutex<Option<oneshot::Sender<ScanResult>>>,
        completed: AtomicBool,
    }

    unsafe extern "C" {
        fn hbut_scan_qr(
            controller: *mut c_void,
            album_only: bool,
            context: *mut c_void,
            callback: extern "C" fn(*mut c_void, i32, *const u8, usize),
        );
        fn hbut_cancel_qr(controller: *mut c_void);
    }

    extern "C" fn finish(context: *mut c_void, status: i32, bytes: *const u8, len: usize) {
        // SAFETY: 上下文是 hbut_scan_qr 接收的 Arc 强引用，原生侧在回调时交还所有权。
        let pending = unsafe { Arc::from_raw(context.cast::<Pending>()) };
        if pending.completed.swap(true, Ordering::SeqCst) {
            return;
        }
        let result = match status {
            0 => ScanResult::Cancel,
            1 if !bytes.is_null() && (1..=32768).contains(&len) => {
                // SAFETY: NSData 在同步回调期间保持有效，立即复制而不保存借用。
                let data = unsafe { std::slice::from_raw_parts(bytes, len) };
                match String::from_utf8(data.to_vec()) {
                    Ok(text) => ScanResult::Ok { text },
                    Err(_) => ScanResult::Unavailable,
                }
            }
            2 => ScanResult::Denied,
            3 => ScanResult::More,
            4 => ScanResult::NotFound,
            _ => ScanResult::Unavailable,
        };
        // 立即结束锁守卫生命周期，避免与函数末尾 pending 的释放顺序产生借用冲突。
        let sender = pending.sender.lock().ok().and_then(|mut slot| slot.take());
        if let Some(sender) = sender {
            let _ = sender.send(result);
        }
    }

    pub async fn request(window: WebviewWindow, album_only: bool) -> ScanResult {
        let (tx, rx) = oneshot::channel();
        let pending = Arc::new(Pending {
            sender: Mutex::new(Some(tx)),
            completed: AtomicBool::new(false),
        });
        let context_owner = Arc::clone(&pending);
        let scheduled = window.with_webview(move |view| {
            if context_owner.completed.load(Ordering::SeqCst) {
                return;
            }
            let context = Arc::into_raw(context_owner) as *mut c_void;
            // SAFETY: Tauri 在主线程提供当前窗口的 UIViewController，原生持有上下文直到回调。
            unsafe { hbut_scan_qr(view.view_controller(), album_only, context, finish) };
        });
        if scheduled.is_err() {
            pending.completed.store(true, Ordering::SeqCst);
            return ScanResult::Unavailable;
        }
        // 兜底超时：原生侧异常未回调时关闭取景页并释放接收端，防止按钮永久卡在识别中。
        match tokio::time::timeout(Duration::from_secs(180), rx).await {
            Ok(Ok(result)) => result,
            _ => {
                pending.completed.store(true, Ordering::SeqCst);
                let cancel_window = window.clone();
                let _ = cancel_window.with_webview(move |view| unsafe {
                    hbut_cancel_qr(view.view_controller());
                });
                ScanResult::Unavailable
            }
        }
    }
}
