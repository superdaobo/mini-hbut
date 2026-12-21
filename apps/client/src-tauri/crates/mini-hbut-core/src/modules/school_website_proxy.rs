//! 学校官网内嵌代理纯逻辑（主机白名单 / 路径解析 / HTML 相对路径重写，零 Tauri 依赖）。
//!
//! 同时供五端 Tauri `http_server` 与鸿蒙内存态 `scheme_bridge` 复用，保持完全同源。

use std::sync::OnceLock;

pub const DEFAULT_SCHOOL_WEBSITE_HOST: &str = "www.hbut.edu.cn";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SchoolWebsiteProxyTarget {
    pub host: String,
    pub path: String,
}

pub fn is_hbut_official_host(host: &str) -> bool {
    host == "hbut.edu.cn" || host == "www.hbut.edu.cn" || host.ends_with(".hbut.edu.cn")
}

pub fn host_to_proxy_prefix(host: &str) -> Option<String> {
    if !is_hbut_official_host(host) {
        return None;
    }
    if host == "www.hbut.edu.cn" || host == "hbut.edu.cn" {
        return Some("/school-website/".to_string());
    }
    let label = host.strip_suffix(".hbut.edu.cn")?;
    if label.is_empty() || label.contains('.') {
        return None;
    }
    Some(format!("/school-website/@{label}/"))
}

pub fn parse_school_website_proxy_path(
    path: &str,
    query: Option<&str>,
) -> Result<SchoolWebsiteProxyTarget, String> {
    let clean_path = path.trim_start_matches('/').trim();
    if clean_path.contains("..") {
        return Err("学校官网代理路径非法".to_string());
    }

    let mut host = DEFAULT_SCHOOL_WEBSITE_HOST.to_string();
    let mut remainder = clean_path.to_string();

    if let Some(stripped) = clean_path.strip_prefix('@') {
        let (label, rest) = stripped.split_once('/').unwrap_or((stripped, ""));
        if label.is_empty() {
            return Err("学校官网代理子域非法".to_string());
        }
        host = if label == "www" || label == "hbut" {
            DEFAULT_SCHOOL_WEBSITE_HOST.to_string()
        } else {
            format!("{label}.hbut.edu.cn")
        };
        remainder = rest.trim_start_matches('/').to_string();
    }

    if let Some(q) = query {
        for pair in q.split('&') {
            let Some((key, value)) = pair.split_once('=') else {
                continue;
            };
            if key == "host" && !value.trim().is_empty() {
                host = value.trim().to_string();
            }
        }
    }

    if !is_hbut_official_host(&host) {
        return Err("学校官网代理主机未授权".to_string());
    }

    Ok(SchoolWebsiteProxyTarget {
        host,
        path: remainder,
    })
}

pub fn build_school_website_remote_url(
    target: &SchoolWebsiteProxyTarget,
    query: Option<&str>,
) -> String {
    let base = format!("https://{}", target.host);
    let path = target.path.trim_start_matches('/');
    let mut url = if path.is_empty() {
        format!("{base}/")
    } else {
        format!("{base}/{path}")
    };
    if let Some(q) = query {
        let q = q.trim();
        if !q.is_empty() {
            if q.contains("host=") {
                let filtered = q
                    .split('&')
                    .filter(|part| !part.starts_with("host="))
                    .collect::<Vec<_>>()
                    .join("&");
                if !filtered.is_empty() {
                    url.push('?');
                    url.push_str(&filtered);
                }
            } else {
                url.push('?');
                url.push_str(q);
            }
        }
    }
    url
}

pub fn rewrite_school_website_html(html: &str) -> String {
    static SUBDOMAIN_RE: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static BASE_RE: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static ROOT_REL_RE: OnceLock<Option<regex::Regex>> = OnceLock::new();

    let mut out = html.to_string();
    for host in [
        "www.hbut.edu.cn",
        "hbut.edu.cn",
        "news.hbut.edu.cn",
        "e.hbut.edu.cn",
    ] {
        if let Some(prefix) = host_to_proxy_prefix(host) {
            for scheme in ["https", "http"] {
                let needle = format!("{scheme}://{host}");
                out = out.replace(&format!("{needle}/"), &prefix);
                out = out.replace(&needle, prefix.trim_end_matches('/'));
            }
            let needle = format!("//{host}");
            out = out.replace(&format!("{needle}/"), &prefix);
            out = out.replace(&needle, prefix.trim_end_matches('/'));
        }
    }

    if let Some(re) = SUBDOMAIN_RE
        .get_or_init(|| regex::Regex::new(r#"https?://([a-z0-9-]+)\.hbut\.edu\.cn"#).ok())
    {
        out = re
            .replace_all(&out, |caps: &regex::Captures| {
                let label = &caps[1];
                if label == "www" {
                    "/school-website".to_string()
                } else {
                    format!("/school-website/@{label}")
                }
            })
            .to_string();
    }

    if let Some(base_re) = BASE_RE.get_or_init(|| {
        regex::Regex::new(
            r#"(?i)(<base\s+[^>]*href\s*=\s*["'])(?:https?:)?//(?:www\.)?hbut\.edu\.cn/?(["'])"#,
        )
        .ok()
    }) {
        out = base_re
            .replace_all(&out, r#"$1/school-website/$2"#)
            .to_string();
    }

    if let Some(root_rel) = ROOT_REL_RE
        .get_or_init(|| regex::Regex::new(r#"(?i)(href|src|action)\s*=\s*(["'])/([^"']*)"#).ok())
    {
        out = root_rel
            .replace_all(&out, |caps: &regex::Captures| {
                let attr = &caps[1];
                let quote = &caps[2];
                let path = &caps[3];
                if path.starts_with("school-website/") {
                    caps[0].to_string()
                } else {
                    format!("{attr}={quote}/school-website/{path}{quote}")
                }
            })
            .to_string();
    }

    out
}
