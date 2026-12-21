//! 学校官网内嵌子 WebView：全高度展示 + 站外链接外部打开。

use tauri::{AppHandle, Manager};

#[cfg(desktop)]
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    LogicalPosition, LogicalSize, WebviewUrl,
};
use url::Url;

const EMBED_LABEL: &str = "school-website-embed";
const START_URL: &str = "https://www.hbut.edu.cn/";

pub use mini_hbut_core::modules::school_website_proxy::{
    build_school_website_remote_url, host_to_proxy_prefix, is_hbut_official_host,
    parse_school_website_proxy_path, rewrite_school_website_html, SchoolWebsiteProxyTarget,
    DEFAULT_SCHOOL_WEBSITE_HOST,
};

#[derive(Debug, serde::Deserialize)]
pub struct EmbedBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

fn is_embeddable_url(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => url.host_str().map(is_hbut_official_host).unwrap_or(false),
        _ => false,
    }
}

fn open_external(app: &AppHandle, target: &str) {
    let _ = crate::open_external_url_impl(app, target);
}

#[cfg(desktop)]
fn close_embed_if_exists(app: &AppHandle) {
    // #373：子 WebView 关闭必须足够狠——仅 get_webview+close 在部分桌面端会静默失败，
    // 导致返回「我的」后官网仍盖住下方内容。
    let mut closed_any = false;

    // 1) 按 label 直接取
    if let Some(webview) = app.get_webview(EMBED_LABEL) {
        // 先藏到屏外，避免 close 异步期间仍遮挡
        let _ = webview.set_position(LogicalPosition::new(-10_000.0, -10_000.0));
        let _ = webview.set_size(LogicalSize::new(1.0, 1.0));
        if webview.close().is_ok() {
            closed_any = true;
        }
    }

    // 2) 遍历 App 全部 webview（防止 label 查找不一致）
    for (label, webview) in app.webviews() {
        if label.as_str() != EMBED_LABEL {
            continue;
        }
        let _ = webview.set_position(LogicalPosition::new(-10_000.0, -10_000.0));
        let _ = webview.set_size(LogicalSize::new(1.0, 1.0));
        if webview.close().is_ok() {
            closed_any = true;
        }
    }

    // 3) 主窗口子 webview 兜底
    if let Some(window) = app.get_window("main") {
        for webview in window.webviews() {
            if webview.label() != EMBED_LABEL {
                continue;
            }
            let _ = webview.set_position(LogicalPosition::new(-10_000.0, -10_000.0));
            let _ = webview.set_size(LogicalSize::new(1.0, 1.0));
            if webview.close().is_ok() {
                closed_any = true;
            }
        }
    }

    if closed_any {
        println!("[SchoolWebsite] embed closed label={}", EMBED_LABEL);
    } else {
        println!(
            "[SchoolWebsite] embed close: no webview found for {}",
            EMBED_LABEL
        );
    }
}

#[cfg(desktop)]
#[tauri::command]
pub async fn school_website_embed_open(app: AppHandle, bounds: EmbedBounds) -> Result<(), String> {
    close_embed_if_exists(&app);

    let window = app
        .get_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    let start_url: Url = START_URL
        .parse()
        .map_err(|e| format!("官网地址无效: {}", e))?;

    let app_for_nav = app.clone();
    let builder = WebviewBuilder::new(EMBED_LABEL, WebviewUrl::External(start_url))
        .on_navigation({
            let app_for_nav = app_for_nav.clone();
            move |url| {
                if is_embeddable_url(url) {
                    true
                } else {
                    open_external(&app_for_nav, url.as_str());
                    false
                }
            }
        })
        .on_new_window({
            let app_for_nav = app_for_nav.clone();
            move |url, _features| {
                if is_embeddable_url(&url) {
                    if let Some(webview) = app_for_nav.get_webview(EMBED_LABEL) {
                        let _ = webview.navigate(url);
                    }
                    NewWindowResponse::Deny
                } else {
                    open_external(&app_for_nav, url.as_str());
                    NewWindowResponse::Deny
                }
            }
        });

    window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| format!("创建学校官网内嵌失败: {}", e))?;

    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub async fn school_website_embed_resize(
    app: AppHandle,
    bounds: EmbedBounds,
) -> Result<(), String> {
    // 宽高过小视为无效（返回卸载期容器已塌缩），拒绝放大遮挡
    if bounds.width < 8.0 || bounds.height < 8.0 {
        return Err("invalid embed bounds".to_string());
    }
    // 位置异常（屏外）不 resize 回来
    if bounds.x < -100.0 || bounds.y < -100.0 {
        return Err("invalid embed position".to_string());
    }
    let webview = app
        .get_webview(EMBED_LABEL)
        .ok_or_else(|| "学校官网内嵌未打开".to_string())?;
    webview
        .set_position(LogicalPosition::new(bounds.x, bounds.y))
        .map_err(|e| e.to_string())?;
    webview
        .set_size(LogicalSize::new(
            bounds.width.max(1.0),
            bounds.height.max(1.0),
        ))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub async fn school_website_embed_close(app: AppHandle) -> Result<(), String> {
    close_embed_if_exists(&app);
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn school_website_embed_open(
    _app: AppHandle,
    _bounds: EmbedBounds,
) -> Result<(), String> {
    Err("当前平台不支持学校官网内嵌".to_string())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn school_website_embed_resize(
    _app: AppHandle,
    _bounds: EmbedBounds,
) -> Result<(), String> {
    Err("当前平台不支持学校官网内嵌".to_string())
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn school_website_embed_close(_app: AppHandle) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_hbut_official_hosts() {
        assert!(is_hbut_official_host("www.hbut.edu.cn"));
        assert!(is_hbut_official_host("hbut.edu.cn"));
        assert!(is_hbut_official_host("news.hbut.edu.cn"));
        assert!(is_hbut_official_host("e.hbut.edu.cn"));
    }

    #[test]
    fn rejects_external_hosts() {
        assert!(!is_hbut_official_host("baidu.com"));
        assert!(!is_hbut_official_host("github.com"));
        assert!(!is_hbut_official_host("chaoxing.com"));
    }

    #[test]
    fn classifies_embeddable_urls() {
        let official: Url = "https://www.hbut.edu.cn/xxgk/index.htm".parse().unwrap();
        let portal: Url = "https://e.hbut.edu.cn/login".parse().unwrap();
        let news: Url = "https://news.hbut.edu.cn/info/123".parse().unwrap();
        let external: Url = "https://www.baidu.com/".parse().unwrap();

        assert!(is_embeddable_url(&official));
        assert!(is_embeddable_url(&portal));
        assert!(is_embeddable_url(&news));
        assert!(!is_embeddable_url(&external));
    }

    #[test]
    fn parses_news_proxy_path() {
        let target = parse_school_website_proxy_path("@news/info/123", None).unwrap();
        assert_eq!(target.host, "news.hbut.edu.cn");
        assert_eq!(target.path, "info/123");
    }

    #[test]
    fn rewrites_news_links_to_proxy_paths() {
        let html = r#"<a href="https://news.hbut.edu.cn/info/1">news</a>"#;
        let rewritten = rewrite_school_website_html(html);
        assert!(rewritten.contains("/school-website/@news/info/1"));
    }

    #[test]
    fn rewrites_root_relative_links_to_proxy_paths() {
        let html = r#"<a href="/xxgk/index.htm">about</a><img src="/images/logo.png">"#;
        let rewritten = rewrite_school_website_html(html);
        assert!(rewritten.contains(r#"href="/school-website/xxgk/index.htm""#));
        assert!(rewritten.contains(r#"src="/school-website/images/logo.png""#));
    }

    #[test]
    fn rewrites_base_tag_to_proxy_origin() {
        let html = r#"<head><base href="https://www.hbut.edu.cn/"></head>"#;
        let rewritten = rewrite_school_website_html(html);
        assert!(rewritten.contains(r#"<base href="/school-website/""#));
    }
}
