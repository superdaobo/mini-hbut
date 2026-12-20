//! 学习通邀请码入班：preview（解析课程/班级预览）+ accept（提交入班）。

use regex::Regex;
use reqwest::cookie::CookieStore;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::http_client::HbutClient;

use super::parse::{
    clip_for_log, err_box, extract_from_url, extract_hidden, extract_js_or_attr,
    extract_text_class, looks_like_antispider_html, looks_like_antispider_url,
    looks_like_html_document, looks_like_login_html, looks_like_login_url, normalize_url, now_ms,
    DynError,
};
use super::session::probe_class_accessible;

fn is_invite_antispider_error_message(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    m.contains("antispider")
        || msg.contains("反爬校验")
        || msg.contains("反爬人机校验")
        || msg.contains("人机校验")
}

fn is_invite_session_error_message(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    // #1381：反爬风控绝不是会话失效，严禁触发 invalidate_sso_cache + 强制重桥接二次打击风控
    if is_invite_antispider_error_message(msg) {
        return false;
    }
    let has_session_signal = m.contains("非 json")
        || m.contains("未登录")
        || m.contains("请先登录")
        || m.contains("请登录")
        || m.contains("会话未就绪")
        || m.contains("登录页")
        || m.contains("跳转到学习通登录")
        || m.contains("无 web 会话")
        || m.contains("无有效会话")
        || m.contains("门户 sso 未完成")
        || m.contains("已入班跳转或会话无效")
        || m.contains("<!doctype")
        || m.contains("<html");
    if has_session_signal {
        return true;
    }
    if m.contains("业务 status=false") || msg.contains("邀请码无效") {
        return false;
    }
    false
}

/// 会话诊断（不输出 cookie 明文，只输出是否有关键字段）
fn invite_session_diag(client: &HbutClient) -> String {
    let i = chaoxing_i_cookie_header(client);
    let mooc = chaoxing_mooc_cookie_header(client);
    let blob = format!("{};{}", i, mooc);
    let has_uid = blob.contains("UID=") || blob.contains("_uid=");
    let has_token = blob.contains("cx_p_token=")
        || blob.contains("p_auth_token=")
        || blob.contains("xxtenc=")
        || blob.contains("uf=");
    let has_jw = blob.contains("jw_uf=");
    format!(
        "has_uid={} has_token={} has_jw={} i_cookie_len={} mooc_cookie_len={} is_logged_in={}",
        has_uid,
        has_token,
        has_jw,
        i.len(),
        mooc.len(),
        client.is_logged_in
    )
}

/// 统一邀请码错误：路径 + 原因 + 诊断 + 用户指引（#376 详细日志）
fn invite_err(path: &str, reason: &str, client: &HbutClient, extra: Option<&str>) -> DynError {
    let diag = invite_session_diag(client);
    let extra = extra.unwrap_or("").trim();
    let msg = if extra.is_empty() {
        format!(
            "[{path}] {reason} | 诊断: {diag} | 说明: 融合门户/教务已登录 ≠ 学习通 i 站 Web 会话；App 会优先走 mooc1 入班中间页。请重登融合门户或核对邀请码。不是断网。"
        )
    } else {
        format!(
            "[{path}] {reason} | {extra} | 诊断: {diag} | 说明: 融合门户/教务已登录 ≠ 学习通 i 站 Web 会话；App 会优先走 mooc1 入班中间页。请重登融合门户或核对邀请码。不是断网。"
        )
    };
    println!("[chaoxing][invite-error] {}", msg);
    err_box(msg)
}

/// 超星反爬人机校验专用错误：不归类为会话失效，引导切换网络或稍后再试（#1381）
fn invite_antispider_err(path: &str, client: &HbutClient, extra: Option<&str>) -> DynError {
    let diag = invite_session_diag(client);
    let extra = extra.unwrap_or("").trim();
    let msg = if extra.is_empty() {
        format!(
            "[{path}][邀请码/反爬校验] 超星学习通触发反爬人机校验，当前网络/出口 IP 需验证。请切换网络（如 Wi-Fi/蜂窝流量互换）或稍后再试，无需反复重登融合门户。 | 诊断: {diag}"
        )
    } else {
        format!(
            "[{path}][邀请码/反爬校验] 超星学习通触发反爬人机校验，当前网络/出口 IP 需验证。请切换网络（如 Wi-Fi/蜂窝流量互换）或稍后再试，无需反复重登融合门户。 | {extra} | 诊断: {diag}"
        )
    };
    println!("[chaoxing][invite-antispider] {}", msg);
    err_box(msg)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvitePreview {
    pub invite_code: String,
    pub course_id: String,
    pub clazz_id: String,
    pub course_name: String,
    pub teacher_name: String,
    pub cover_url: String,
    pub addclz_enc: String,
    pub addclz_timestamp: String,
    pub middle_url: String,
}

/// 解析邀请码 → 课程/班级预览（不入班）
/// `portal_password`：#375 会话假复用后静默重桥接
pub async fn preview_invite(
    client: &mut HbutClient,
    invite_code: &str,
    portal_password: Option<&str>,
) -> Result<InvitePreview, DynError> {
    let code = invite_code.trim();
    if code.is_empty() {
        return Err(err_box("请输入邀请码"));
    }

    let pwd = portal_password
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    // 统一会话层：必须真有学习通会话，不可仅凭教务 jw 假复用
    let _ = crate::modules::chaoxing_sso::ensure_chaoxing_sso(
        client,
        None,
        crate::modules::chaoxing_sso::EnsureSsoOptions {
            force: false,
            allow_silent_relogin: true,
            preheated: false,
            portal_password: pwd.clone(),
        },
    )
    .await;

    // 在线解析 getInviteCode（课程元数据不内置，均来自学习通）
    let online = fetch_invite_preview_online(client, code).await;
    match online {
        Ok(p) if !p.course_id.is_empty() && !p.clazz_id.is_empty() => Ok(p),
        Ok(p) => Err(err_box(format!(
            "邀请码 {} 已识别但未返回完整课程/班级 ID（course={} clazz={}）",
            code, p.course_id, p.clazz_id
        ))),
        Err(e) => {
            let msg = e.to_string();
            if !is_invite_session_error_message(&msg) {
                return Err(e);
            }
            // #375：假「会话已复用」后接口回 HTML → 作废缓存、强制重桥接再试一次
            println!("[chaoxing] 邀请码会话失效，强制 SSO 后重试: {}", msg);
            crate::modules::chaoxing_sso::invalidate_sso_cache();
            let _ = crate::modules::chaoxing_sso::ensure_chaoxing_sso(
                client,
                None,
                crate::modules::chaoxing_sso::EnsureSsoOptions {
                    force: true,
                    allow_silent_relogin: true,
                    preheated: false,
                    portal_password: pwd,
                },
            )
            .await;
            match fetch_invite_preview_online(client, code).await {
                Ok(p) if !p.course_id.is_empty() && !p.clazz_id.is_empty() => Ok(p),
                Ok(p) => Err(err_box(format!(
                    "邀请码 {} 重试后仍未返回完整课程/班级 ID（course={} clazz={}）",
                    code, p.course_id, p.clazz_id
                ))),
                Err(e2) => {
                    let msg2 = e2.to_string();
                    // #1381：重试后命中超星反爬校验时，直接透传反爬指引，不外包“请重登融合门户”矛盾文案
                    if is_invite_antispider_error_message(&msg2) {
                        return Err(e2);
                    }
                    Err(err_box(format!(
                        "学习通会话失效且重试仍失败：{}（请重新登录融合门户后重试，不是断网）",
                        msg2
                    )))
                }
            }
        }
    }
}

/// 合并多个来源的 Cookie 串并按名称去重（靠前优先），避免同名重复导致请求头膨胀（#1381）。
fn dedupe_cookie_header(headers: &[&str]) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut pairs = Vec::new();
    for raw in headers {
        for part in raw.split(';') {
            let trimmed = part.trim();
            let Some((name, value)) = trimmed.split_once('=') else {
                continue;
            };
            let name = name.trim();
            let value = value.trim();
            if name.is_empty() || value.is_empty() {
                continue;
            }
            if seen.insert(name.to_ascii_lowercase()) {
                pairs.push(format!("{name}={value}"));
            }
        }
    }
    pairs.join("; ")
}

/// 合并 passport2 + i.chaoxing.com 的 Cookie（已去重，供诊断与补缺）
fn chaoxing_i_cookie_header(client: &HbutClient) -> String {
    let passport = client
        .cookie_jar
        .cookies(
            &Url::parse("https://passport2.chaoxing.com")
                .unwrap_or_else(|_| Url::parse("https://i.chaoxing.com").unwrap()),
        )
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    let i = client
        .cookie_jar
        .cookies(&Url::parse("https://i.chaoxing.com").unwrap())
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    dedupe_cookie_header(&[&i, &passport])
}

fn chaoxing_mooc_cookie_header(client: &HbutClient) -> String {
    let passport = client
        .cookie_jar
        .cookies(&Url::parse("https://passport2.chaoxing.com").unwrap())
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    let mooc = client
        .cookie_jar
        .cookies(&Url::parse("https://mooc1.chaoxing.com").unwrap())
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    dedupe_cookie_header(&[&mooc, &passport])
}

/// 允许跨子域同步到 `.chaoxing.com` 的学习通关键会话 Cookie 白名单（排除 `JSESSIONID`/`route` 等子域粘性 Cookie）。
const CHAOXING_SHARED_COOKIE_ALLOWLIST: &[&str] = &[
    "UID",
    "_uid",
    "fid",
    "cx_p_token",
    "p_auth_token",
    "xxtenc",
    "_d",
    "uf",
    "spaceFid",
    "spaceRoleId",
];

/// 将 passport2 上存在且目标域缺失或值已过期的关键会话 Cookie 同步入共享 jar，
/// 请求本身交由 `reqwest` 的 `cookie_provider(jar)` 自动携带单一去重 Cookie 头（#1381）。
fn sync_missing_chaoxing_cookies_for_url(client: &HbutClient, target_url: &str) {
    let Ok(target) = Url::parse(target_url) else {
        return;
    };
    let Ok(passport_url) = Url::parse("https://passport2.chaoxing.com") else {
        return;
    };
    let passport_raw = client
        .cookie_jar
        .cookies(&passport_url)
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    if passport_raw.trim().is_empty() {
        return;
    }
    let existing = client
        .cookie_jar
        .cookies(&target)
        .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
        .unwrap_or_default();
    let mut existing_map: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    for p in existing.split(';') {
        if let Some((k, v)) = p.trim().split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            if !key.is_empty() {
                existing_map
                    .entry(key)
                    .or_insert_with(|| v.trim().to_string());
            }
        }
    }
    // passport2 的 Cookie 头中可能同时包含继承自 .chaoxing.com 的旧值和 passport2 新种的 host-only 值；
    // 按白名单遍历全部项，若存在与目标域当前值不同的新值则优先同步它，避免旧值遮蔽新 token（#1381）。
    let mut to_sync: std::collections::HashMap<String, (String, String)> =
        std::collections::HashMap::new();
    for part in passport_raw.split(';') {
        let trimmed = part.trim();
        let Some((name, value)) = trimmed.split_once('=') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || value.is_empty() {
            continue;
        }
        if !CHAOXING_SHARED_COOKIE_ALLOWLIST
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(name))
        {
            continue;
        }
        let key = name.to_ascii_lowercase();
        let old_val = existing_map.get(&key).map(String::as_str);
        match to_sync.get(&key) {
            None => {
                to_sync.insert(key, (name.to_string(), value.to_string()));
            }
            Some((_, chosen)) if old_val == Some(chosen.as_str()) && old_val != Some(value) => {
                to_sync.insert(key, (name.to_string(), value.to_string()));
            }
            _ => {}
        }
    }
    for (key, (name, value)) in to_sync {
        if existing_map.get(&key).map(String::as_str) != Some(value.as_str()) {
            client.cookie_jar.add_cookie_str(
                &format!("{name}={value}; Domain=.chaoxing.com; Path=/"),
                &target,
            );
        }
    }
}

/// Path A：i.chaoxing.com getInviteCode（需要 i 站 Web 会话，FYSSO 后常失败）
async fn fetch_invite_via_icode_api(
    client: &mut HbutClient,
    code: &str,
) -> Result<InvitePreview, DynError> {
    let target = "https://i.chaoxing.com/base/getInviteCode";
    sync_missing_chaoxing_cookies_for_url(client, target);
    let req = client
        .client
        .post(target)
        .header("Referer", "https://i.chaoxing.com/")
        .header("Origin", "https://i.chaoxing.com")
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/javascript, */*; q=0.01")
        .header("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        );
    let resp = req
        .body(format!(
            "invitecode={}&_t={}",
            urlencoding::encode(code),
            now_ms()
        ))
        .send()
        .await
        .map_err(|e| {
            invite_err(
                "邀请码/i站getInviteCode",
                "网络请求失败",
                client,
                Some(&format!("err={}", e)),
            )
        })?;

    let status = resp.status();
    let final_url = resp.url().to_string();
    if looks_like_antispider_url(&final_url) {
        return Err(invite_antispider_err(
            "邀请码/i站getInviteCode",
            client,
            Some(&format!(
                "http_status={} final_url={}",
                status,
                clip_for_log(&final_url, 100)
            )),
        ));
    }
    if looks_like_login_url(&final_url) {
        return Err(invite_err(
            "邀请码/i站getInviteCode",
            "接口最终跳转到学习通登录页（i 站无有效会话）",
            client,
            Some(&format!(
                "http_status={} final_url={}",
                status,
                clip_for_log(&final_url, 100)
            )),
        ));
    }

    let body = resp.text().await.map_err(|e| {
        invite_err(
            "邀请码/i站getInviteCode",
            "读取响应正文失败",
            client,
            Some(&format!("err={}", e)),
        )
    })?;

    if looks_like_antispider_html(&body) {
        return Err(invite_antispider_err(
            "邀请码/i站getInviteCode",
            client,
            Some(&format!(
                "http_status={} final_url={} body_len={}",
                status,
                clip_for_log(&final_url, 80),
                body.len()
            )),
        ));
    }

    if looks_like_login_html(&body) || looks_like_html_document(&body) {
        return Err(invite_err(
            "邀请码/i站getInviteCode",
            "接口返回 HTML 而非 JSON（常见：门户 FYSSO 后 i.chaoxing.com 无 Web 会话）",
            client,
            Some(&format!(
                "http_status={} final_url={} body_len={} body_snip={}",
                status,
                clip_for_log(&final_url, 80),
                body.len(),
                clip_for_log(&body, 100)
            )),
        ));
    }

    let payload: Value = serde_json::from_str(body.trim()).map_err(|e| {
        invite_err(
            "邀请码/i站getInviteCode",
            "响应无法解析为 JSON",
            client,
            Some(&format!(
                "parse_err={} http_status={} body_len={} body_snip={}",
                e,
                status,
                body.len(),
                clip_for_log(&body, 100)
            )),
        )
    })?;

    if !payload
        .get("status")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        let msg = payload
            .get("msg")
            .or_else(|| payload.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("邀请码无效或已过期");
        return Err(invite_err(
            "邀请码/i站getInviteCode",
            "业务 status=false",
            client,
            Some(&format!(
                "msg={} payload_keys={:?}",
                msg,
                payload
                    .as_object()
                    .map(|o| o.keys().cloned().collect::<Vec<_>>())
            )),
        ));
    }

    let middle = payload
        .get("url")
        .and_then(|v| v.as_str())
        .map(normalize_url)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            invite_err(
                "邀请码/i站getInviteCode",
                "JSON 成功但缺少中间页 url 字段",
                client,
                Some(&format!(
                    "payload={}",
                    clip_for_log(&payload.to_string(), 160)
                )),
            )
        })?;

    fetch_and_parse_middle_page(client, code, &middle, "https://i.chaoxing.com/").await
}

/// Path B：直接 mooc1 中间页（门户 FYSSO 后 UID 可用，不依赖 i.chaoxing.com）
async fn fetch_invite_via_mooc_middleview(
    client: &mut HbutClient,
    code: &str,
) -> Result<InvitePreview, DynError> {
    // #1381：无 `enc` 签名参数时不得传 `&checkEnc=1`，否则服务端开启 enc 校验会直接拒掉
    let middle = format!(
        "https://mooc1.chaoxing.com/addcourse/pcqrcodemiddleview?inviteCode={}",
        urlencoding::encode(code)
    );
    println!("[chaoxing] 邀请码 mooc1 中间页路径: {}", middle);
    fetch_and_parse_middle_page(client, code, &middle, "https://mooc1.chaoxing.com/").await
}

async fn fetch_and_parse_middle_page(
    client: &mut HbutClient,
    code: &str,
    middle: &str,
    referer: &str,
) -> Result<InvitePreview, DynError> {
    sync_missing_chaoxing_cookies_for_url(client, middle);
    let req = client
        .client
        .get(middle)
        .header("Referer", referer)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        );
    let path_tag = if middle.contains("mooc1.chaoxing.com") {
        "邀请码/mooc1中间页"
    } else {
        "邀请码/入班中间页"
    };
    let page = req.send().await.map_err(|e| {
        invite_err(
            path_tag,
            "打开入班中间页网络失败",
            client,
            Some(&format!("url={} err={}", clip_for_log(middle, 100), e)),
        )
    })?;

    let http_status = page.status();
    let page_url = page.url().to_string();
    if looks_like_antispider_url(&page_url) {
        return Err(invite_antispider_err(
            path_tag,
            client,
            Some(&format!(
                "http_status={} final_url={}",
                http_status,
                clip_for_log(&page_url, 100)
            )),
        ));
    }
    if looks_like_login_url(&page_url) {
        return Err(invite_err(
            path_tag,
            "入班中间页跳转到学习通登录（门户 SSO 未完成到学习通域）",
            client,
            Some(&format!(
                "http_status={} final_url={} request_url={}",
                http_status,
                clip_for_log(&page_url, 100),
                clip_for_log(middle, 100)
            )),
        ));
    }

    let html = page.text().await.map_err(|e| {
        invite_err(
            path_tag,
            "读取入班中间页正文失败",
            client,
            Some(&format!("err={}", e)),
        )
    })?;

    if looks_like_antispider_html(&html) {
        return Err(invite_antispider_err(
            path_tag,
            client,
            Some(&format!(
                "http_status={} final_url={} body_len={}",
                http_status,
                clip_for_log(&page_url, 80),
                html.len()
            )),
        ));
    }

    if looks_like_login_html(&html) {
        return Err(invite_err(
            path_tag,
            "入班中间页 HTML 为登录页",
            client,
            Some(&format!(
                "http_status={} final_url={} body_len={} body_snip={}",
                http_status,
                clip_for_log(&page_url, 80),
                html.len(),
                clip_for_log(&html, 100)
            )),
        ));
    }

    parse_invite_middle_html(code, middle, &page_url, &html).map_err(|e| {
        // 保留 parse 错误并叠加诊断
        let base = e.to_string();
        invite_err(
            path_tag,
            "入班中间页解析失败（未拿到 courseId/clazzId）",
            client,
            Some(&format!(
                "parse={} http_status={} final_url={} body_len={}",
                base,
                http_status,
                clip_for_log(&page_url, 80),
                html.len()
            )),
        )
    })
}

fn parse_invite_middle_html(
    code: &str,
    middle: &str,
    page_url: &str,
    html: &str,
) -> Result<InvitePreview, DynError> {
    // 多策略解析 course / clazz
    let mut course_id = extract_hidden(html, "courseId");
    if course_id.is_empty() {
        course_id = extract_js_or_attr(html, "courseId");
    }
    if course_id.is_empty() {
        course_id = extract_js_or_attr(html, "courseid");
    }
    if course_id.is_empty() {
        course_id = extract_from_url(page_url, "courseId");
    }
    if course_id.is_empty() {
        course_id = extract_from_url(page_url, "courseid");
    }

    let mut clazz_id = extract_hidden(html, "clazzId");
    if clazz_id.is_empty() {
        clazz_id = extract_hidden(html, "classId");
    }
    if clazz_id.is_empty() {
        clazz_id = extract_js_or_attr(html, "clazzId");
    }
    if clazz_id.is_empty() {
        clazz_id = extract_js_or_attr(html, "classId");
    }
    if clazz_id.is_empty() {
        clazz_id = extract_from_url(page_url, "clazzId");
    }
    if clazz_id.is_empty() {
        clazz_id = extract_from_url(page_url, "classId");
    }
    if clazz_id.is_empty() {
        clazz_id = extract_from_url(page_url, "clazzid");
    }

    let mut addclz_enc = extract_hidden(html, "addclzenc");
    if addclz_enc.is_empty() {
        addclz_enc = extract_js_or_attr(html, "addclzenc");
    }
    if addclz_enc.is_empty() {
        addclz_enc = extract_from_url(middle, "enc");
    }
    if addclz_enc.is_empty() {
        addclz_enc = extract_from_url(page_url, "enc");
    }

    let mut addclz_timestamp = extract_hidden(html, "addclztimeStamp");
    if addclz_timestamp.is_empty() {
        addclz_timestamp = extract_js_or_attr(html, "addclztimeStamp");
    }
    if addclz_timestamp.is_empty() {
        addclz_timestamp = extract_js_or_attr(html, "timeStamp");
    }

    if course_id.is_empty() || clazz_id.is_empty() {
        return Err(err_box(format!(
            "入班页未解析到课程/班级信息（page={} html_len={}）。可能已入班跳转或会话无效",
            page_url.chars().take(80).collect::<String>(),
            html.len()
        )));
    }

    let mut course_name = extract_text_class(html, "course-name");
    if course_name.is_empty() {
        course_name = extract_text_class(html, "colorDeep");
    }
    let mut teacher_name = extract_text_class(html, "name");
    if teacher_name.is_empty() {
        teacher_name = extract_text_class(html, "teacher");
    }
    let cover = extract_invite_cover_url(html);

    Ok(InvitePreview {
        invite_code: code.to_string(),
        course_id,
        clazz_id,
        course_name,
        teacher_name,
        cover_url: cover,
        addclz_enc,
        addclz_timestamp,
        middle_url: middle.to_string(),
    })
}

/// 从入班中间页提取有效课程封面图，过滤关闭叉号、按钮图标、占位图等非封面 `<img>`（#1381）。
fn extract_invite_cover_url(html: &str) -> String {
    let Ok(re) = Regex::new(r#"(?i)<img[^>]+src\s*=\s*["']([^"']+)["']"#) else {
        return String::new();
    };
    let is_excluded = |raw: &str| -> bool {
        let lower = raw.to_ascii_lowercase();
        if lower.is_empty()
            || lower.starts_with("data:")
            || !(lower.starts_with("https://") || lower.starts_with("http://"))
            || lower.ends_with(".svg")
            || lower.contains(".svg?")
        {
            return true;
        }
        [
            "close",
            "cancel",
            "delete",
            "/del_",
            "_del.",
            "error",
            "fail",
            "warn",
            "icon",
            "logo",
            "btn",
            "arrow",
            "loading",
            "spinner",
            "qrcode",
            "qr_",
            "default_head",
            "/images/common/",
        ]
        .iter()
        .any(|kw| lower.contains(kw))
    };
    let is_preferred_cover = |raw: &str| -> bool {
        let lower = raw.to_ascii_lowercase();
        lower.contains("ananas.chaoxing.com")
            || lower.contains("photo.chaoxing.com")
            || lower.contains("cover")
            || lower.contains("course")
            || lower.contains("star3/")
    };

    let mut fallback = String::new();
    for cap in re.captures_iter(html) {
        let Some(m) = cap.get(1) else {
            continue;
        };
        let src = normalize_url(m.as_str());
        if is_excluded(&src) {
            continue;
        }
        if is_preferred_cover(&src) {
            return src;
        }
        if fallback.is_empty() {
            fallback = src;
        }
    }
    fallback
}

async fn fetch_invite_preview_online(
    client: &mut HbutClient,
    code: &str,
) -> Result<InvitePreview, DynError> {
    // #376：优先 mooc1 中间页（门户 FYSSO 后可用）；i 站 getInviteCode 作补充
    // FYSSO 故意不碰 i.chaoxing.com/base，故 getInviteCode 常回 HTML
    let mooc_err = match fetch_invite_via_mooc_middleview(client, code).await {
        Ok(p) if !p.course_id.is_empty() && !p.clazz_id.is_empty() => {
            println!("[chaoxing] 邀请码 mooc1 中间页成功 course={}", p.course_id);
            return Ok(p);
        }
        Ok(p) => format!(
            "mooc1 返回不完整 course={} clazz={}",
            p.course_id, p.clazz_id
        ),
        Err(e) => e.to_string(),
    };
    println!(
        "[chaoxing] mooc1 中间页失败，尝试 i.chaoxing.com getInviteCode | {}",
        clip_for_log(&mooc_err, 200)
    );
    match fetch_invite_via_icode_api(client, code).await {
        Ok(p) => Ok(p),
        Err(e_api) => {
            let api_err = e_api.to_string();
            // #1381：任一路径触发超星反爬校验时，按反爬风控返回，不再误导重登门户或重试 SSO
            if is_invite_antispider_error_message(&mooc_err)
                || is_invite_antispider_error_message(&api_err)
            {
                return Err(invite_antispider_err(
                    "邀请码/双路径失败",
                    client,
                    Some(&format!(
                        "invite_code_len={} mooc_path_err={} | icode_path_err={}",
                        code.len(),
                        clip_for_log(&mooc_err, 220),
                        clip_for_log(&api_err, 220)
                    )),
                ));
            }
            // 双路径失败：合并两条路径的详细错误，便于用户反馈 / 调试面板
            Err(invite_err(
                "邀请码/双路径失败",
                "mooc1 中间页与 i 站 getInviteCode 均未成功",
                client,
                Some(&format!(
                    "invite_code_len={} mooc_path_err={} | icode_path_err={}",
                    code.len(),
                    clip_for_log(&mooc_err, 220),
                    clip_for_log(&api_err, 220)
                )),
            ))
        }
    }
}

/// 接受邀请入班
pub async fn accept_invite(
    client: &mut HbutClient,
    invite_code: &str,
    portal_password: Option<&str>,
) -> Result<Value, DynError> {
    let code = invite_code.trim();
    let preview = preview_invite(client, code, portal_password).await?;

    // 学生已入班 或 教师可访问资料 → 无需再走 participate
    if probe_class_accessible(client, &preview.course_id, &preview.clazz_id).await {
        return Ok(json!({
            "success": true,
            "already_joined": true,
            "message": "已可访问该班级资料（学生已入班或教师身份）",
            "preview": preview,
        }));
    }

    if preview.addclz_enc.is_empty() || preview.addclz_timestamp.is_empty() {
        // 再尝试在线拉一次完整凭证
        if let Ok(full) = fetch_invite_preview_online(client, code).await {
            if !full.addclz_enc.is_empty() && !full.addclz_timestamp.is_empty() {
                return submit_participate(client, &full).await;
            }
        }
        return Err(err_box(
            "无法获取入班凭证（enc）。通常是门户登录过期导致学习通 SSO 失败，请重新登录融合门户后再试",
        ));
    }

    submit_participate(client, &preview).await
}

async fn submit_participate(
    client: &mut HbutClient,
    preview: &InvitePreview,
) -> Result<Value, DynError> {
    let url = format!(
        "https://mooc1.chaoxing.com/mooc-ans/teachingClassPhoneManage/phone/participateCls?courseId={}&classId={}&enc={}&timeStamp={}&inviteCode={}",
        urlencoding::encode(&preview.course_id),
        urlencoding::encode(&preview.clazz_id),
        urlencoding::encode(&preview.addclz_enc),
        urlencoding::encode(&preview.addclz_timestamp),
        urlencoding::encode(&preview.invite_code),
    );
    let resp = client
        .client
        .get(&url)
        .header("Referer", &preview.middle_url)
        .send()
        .await
        .map_err(|e| err_box(format!("入班请求失败: {}", e)))?;
    let body = resp
        .text()
        .await
        .map_err(|e| err_box(format!("入班响应读取失败: {}", e)))?;
    let payload: Value = serde_json::from_str(&body).unwrap_or_else(
        |_| json!({ "result": 0, "errorMsg": body.chars().take(200).collect::<String>() }),
    );
    let result = payload
        .get("result")
        .and_then(|v| v.as_i64().or_else(|| v.as_u64().map(|u| u as i64)))
        .unwrap_or(0);
    if result != 1 {
        let msg = payload
            .get("errorMsg")
            .or_else(|| payload.get("msg"))
            .and_then(|v| v.as_str())
            .unwrap_or("加入课程失败");
        if msg.contains("已") && (msg.contains("加入") || msg.contains("在")) {
            return Ok(json!({
                "success": true,
                "already_joined": true,
                "message": msg,
                "preview": preview,
            }));
        }
        // 入班失败但资料页已可访问
        if probe_class_accessible(client, &preview.course_id, &preview.clazz_id).await {
            return Ok(json!({
                "success": true,
                "already_joined": true,
                "message": msg,
                "preview": preview,
            }));
        }
        return Err(err_box(msg));
    }
    Ok(json!({
        "success": true,
        "already_joined": false,
        "message": "加入成功",
        "preview": preview,
        "raw": payload,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antispider_error_is_not_classified_as_session_error() {
        let err = "[邀请码/双路径失败][邀请码/反爬校验] 超星学习通触发反爬人机校验 | final_url=http://i.chaoxing.com/antispiderShowVerify.ac?ip=1.2.3.4";
        assert!(is_invite_antispider_error_message(err));
        assert!(
            !is_invite_session_error_message(err),
            "反爬校验不得误判为会话失效，避免触发强制重登重试"
        );
    }

    #[test]
    fn business_invalid_code_is_not_classified_as_session_error() {
        let err = "[邀请码/i站getInviteCode] 业务 status=false | msg=邀请码无效或已过期";
        assert!(!is_invite_session_error_message(err));
        // 但若业务失败文案明确提示未登录，或双路径中另一条明确跳登录页，仍允许触发会话重试
        assert!(is_invite_session_error_message(
            "[邀请码/i站getInviteCode] 业务 status=false | msg=请先登录"
        ));
        assert!(is_invite_session_error_message(
            "[邀请码/双路径失败] mooc_path_err=入班中间页跳转到学习通登录 | icode_path_err=业务 status=false"
        ));
    }

    #[test]
    fn sync_missing_chaoxing_cookies_filters_allowlist_and_refreshes_value() {
        let client = HbutClient::for_test();
        let passport_url = Url::parse("https://passport2.chaoxing.com").unwrap();
        let mooc_url = Url::parse("https://mooc1.chaoxing.com").unwrap();
        client
            .cookie_jar
            .add_cookie_str("uf=old_token; Domain=.chaoxing.com; Path=/", &mooc_url);
        client
            .cookie_jar
            .add_cookie_str("uf=new_token; Path=/", &passport_url);
        client
            .cookie_jar
            .add_cookie_str("JSESSIONID=passport_only; Path=/", &passport_url);

        sync_missing_chaoxing_cookies_for_url(&client, "https://mooc1.chaoxing.com/addcourse");
        let mooc_header = client
            .cookie_jar
            .cookies(&mooc_url)
            .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default();
        assert!(
            mooc_header.contains("uf=new_token"),
            "过期 token 应被新值覆盖: {mooc_header}"
        );
        assert!(
            !mooc_header.contains("JSESSIONID=passport_only"),
            "子域专有 JSESSIONID 不得扩散到 .chaoxing.com: {mooc_header}"
        );
    }

    #[test]
    fn real_session_error_triggers_retry() {
        assert!(is_invite_session_error_message(
            "[邀请码/i站getInviteCode] 接口返回 HTML 而非 JSON（常见：门户 FYSSO 后 i.chaoxing.com 无 Web 会话）"
        ));
        assert!(is_invite_session_error_message(
            "[邀请码/mooc1中间页] 入班中间页跳转到学习通登录（门户 SSO 未完成到学习通域）"
        ));
    }

    #[test]
    fn dedupe_cookie_header_removes_duplicates_and_prefers_first() {
        let merged = dedupe_cookie_header(&[
            "UID=100; uf=mooc_val; cx_p_token=tok1",
            "UID=100; uf=passport_val; fid=2345; cx_p_token=tok2",
        ]);
        assert_eq!(merged, "UID=100; uf=mooc_val; cx_p_token=tok1; fid=2345");
    }

    #[test]
    fn extract_invite_cover_url_skips_close_icons_and_picks_course_cover() {
        let html = r#"
            <img src="https://mooc1.chaoxing.com/images/close_btn.png" />
            <img src="/static/icon_error.svg" />
            <img src="//p.ananas.chaoxing.com/star3/240_130c/abc123.jpg" />
        "#;
        assert_eq!(
            extract_invite_cover_url(html),
            "https://p.ananas.chaoxing.com/star3/240_130c/abc123.jpg"
        );
    }

    #[test]
    fn extract_invite_cover_url_returns_empty_when_only_icons_present() {
        let html = r#"
            <img src="https://mooc1.chaoxing.com/images/close.png" />
            <img src="https://mooc1.chaoxing.com/images/common/error_x.png" />
        "#;
        assert_eq!(extract_invite_cover_url(html), "");
    }
}
