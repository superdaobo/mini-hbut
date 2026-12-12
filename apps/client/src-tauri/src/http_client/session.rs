//! 会话与 Cookie 管理模块。
//!
//! 负责：
//! - 获取/恢复用户信息
//! - Cookie 快照的保存与加载
//! - 会话刷新与清理
//! - 提供统一的 Cookie 输出格式
//!
//! 注意：
//! - 恢复会话需要确保 Cookie 字符串完整
//! - 快照文件位于应用数据目录（不同平台路径不同）

use super::*;
use reqwest::cookie::CookieStore;
use reqwest::Url;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

mod snapshot;

/// 超星教务 jw_uf 实测约 2 小时；在 90 分钟内进程内视为仍新鲜，避免无谓 xxtlogin。
const JW_UF_SOFT_TTL: Duration = Duration::from_secs(90 * 60);
/// 超星教务桥接单请求超时（正常 0.3~2s；服务端异常时会挂满 60s 再返 500，这里严格设界避免阻塞登录与写锁）。
const JW_UF_BRIDGE_REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
/// 超星教务 jw_uf 轻量探针超时。
const JW_UF_PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// 超星教务桥接因超时 / 5xx / 502 维护页失败后的进程内熔断时长（60s 内快速跳过，避免连环卡死）。
const JW_UF_BRIDGE_BACKOFF_TTL: Duration = Duration::from_secs(60);

static JW_UF_READY_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);
static JW_UF_BRIDGE_BACKOFF_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);

fn normalize_cookie_blob(raw: &str) -> String {
    raw.replace('\r', "")
        .replace('\n', "")
        .replace("Code:", "")
        .replace("Auth:", "")
        .replace("Jwxt:", "")
        .replace('|', ";")
}

fn is_valid_cookie_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 128 {
        return false;
    }
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn parse_cookie_pairs(raw: &str) -> Vec<(String, String)> {
    let normalized = normalize_cookie_blob(raw);
    let mut seen: HashSet<String> = HashSet::new();
    let mut pairs = Vec::new();
    for chunk in normalized.split(';') {
        let item = chunk.trim();
        if item.is_empty() {
            continue;
        }
        let Some((name_raw, value_raw)) = item.split_once('=') else {
            continue;
        };
        let name = name_raw.trim();
        if !is_valid_cookie_name(name) {
            continue;
        }
        let value = value_raw.trim();
        if value.is_empty() {
            continue;
        }
        if seen.insert(name.to_string()) {
            pairs.push((name.to_string(), value.to_string()));
        }
    }
    pairs
}

/// 从 cookies 串中提取学习通 `username=` 段值（#755 展示用昵称；无损，无值返回 None）。
fn extract_cookie_username(cookies: &str) -> Option<String> {
    for chunk in cookies.split(';') {
        let item = chunk.trim();
        let Some((name, value)) = item.split_once('=') else {
            continue;
        };
        if !name.trim().eq_ignore_ascii_case("username") {
            continue;
        }
        let value = value.trim();
        if !value.is_empty() {
            return Some(value.to_string());
        }
    }
    None
}

fn extract_scoped_cookie_blob(raw: &str, scope: &str) -> Option<String> {
    let prefix = format!("{}:", scope);
    raw.split('|')
        .map(|item| item.trim())
        .find_map(|item| item.strip_prefix(&prefix))
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

fn regex_chaoxing_xxtlogin_url() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(
            r#"(?i)(?:https?:)?(?:\\\\/\\\\/|//)?[a-z0-9\.-]*(?:\\\\/|/)?admin(?:\\\\/|/)?api(?:\\\\/|/)?xxtlogin\?loginUrl=[^"'<>\s]+"#,
        )
        .expect("regex xxtlogin")
    })
}

fn normalize_chaoxing_bridge_url(raw: &str) -> String {
    raw.trim()
        .trim_matches('"')
        .trim_matches('\'')
        .replace("\\/", "/")
        .replace("\\u0026", "&")
        .replace("\\u003d", "=")
        .replace("\\u003f", "?")
        .replace("\\u002f", "/")
        .replace("&amp;", "&")
        .replace("&#x26;", "&")
        .replace("&quot;", "\"")
}

fn collect_chaoxing_xxtlogin_urls(html: &str) -> Vec<String> {
    let mut urls: Vec<String> = Vec::new();
    for mat in regex_chaoxing_xxtlogin_url().find_iter(html) {
        let mut candidate = normalize_chaoxing_bridge_url(mat.as_str());
        if candidate.is_empty() {
            continue;
        }
        if candidate.starts_with("//") {
            candidate = format!("https:{}", candidate);
        } else if candidate.starts_with("http://") {
            candidate = candidate.replacen("http://", "https://", 1);
        } else if !candidate.starts_with("https://") && !candidate.starts_with("/admin/") {
            candidate = format!("https://{}", candidate.trim_start_matches('/'));
        }

        if candidate.starts_with("/admin/api/xxtlogin") {
            for host in [
                "https://vkb.jw.chaoxing.com",
                "https://hbut.jw.chaoxing.com",
                "https://i.chaoxing.com",
            ] {
                let merged = format!("{}{}", host, candidate);
                if !urls.iter().any(|item| item == &merged) {
                    urls.push(merged);
                }
            }
            continue;
        }
        if !urls.iter().any(|item| item == &candidate) {
            urls.push(candidate);
        }
    }

    let fallback = "https://vkb.jw.chaoxing.com/admin/api/xxtlogin?loginUrl=https%3A%2F%2Fhbut.jw.chaoxing.com%2Fadmin%2Flogin2%3Frole%3Dxs%26url%3Dhttps%253A%252F%252Fmitudz.jw.chaoxing.com%252Fviews%252FhomePage.html%253Frole%253D1%2526domainUrl%253Dhbut.jw.chaoxing.com".to_string();
    if !urls.iter().any(|item| item == &fallback) {
        urls.push(fallback);
    }
    urls
}

impl HbutClient {
    pub fn invalidate_jw_uf_soft_ttl() {
        if let Ok(mut g) = JW_UF_READY_UNTIL.lock() {
            *g = None;
        }
        if let Ok(mut g) = JW_UF_BRIDGE_BACKOFF_UNTIL.lock() {
            *g = None;
        }
    }

    fn mark_jw_uf_soft_fresh() {
        if let Ok(mut g) = JW_UF_READY_UNTIL.lock() {
            *g = Some(Instant::now() + JW_UF_SOFT_TTL);
        }
        if let Ok(mut g) = JW_UF_BRIDGE_BACKOFF_UNTIL.lock() {
            *g = None;
        }
    }

    fn mark_jw_uf_bridge_backoff() {
        if let Ok(mut g) = JW_UF_BRIDGE_BACKOFF_UNTIL.lock() {
            *g = Some(Instant::now() + JW_UF_BRIDGE_BACKOFF_TTL);
        }
    }

    pub fn is_jw_uf_bridge_backed_off() -> bool {
        JW_UF_BRIDGE_BACKOFF_UNTIL
            .lock()
            .ok()
            .and_then(|g| *g)
            .map(|until| Instant::now() < until)
            .unwrap_or(false)
    }

    fn jw_uf_soft_fresh() -> bool {
        JW_UF_READY_UNTIL
            .lock()
            .ok()
            .and_then(|g| *g)
            .map(|until| Instant::now() < until)
            .unwrap_or(false)
    }

    fn chaoxing_cookie_header(&self, origin: &str) -> String {
        Url::parse(origin)
            .ok()
            .and_then(|url| self.cookie_jar.cookies(&url))
            .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default()
    }

    pub(crate) fn has_chaoxing_learning_cookies(&self) -> bool {
        let passport = self.chaoxing_cookie_header("https://passport2.chaoxing.com");
        let i = self.chaoxing_cookie_header("https://i.chaoxing.com");
        let blob = format!("{};{}", passport, i);
        (blob.contains("UID=") || blob.contains("_uid="))
            && (blob.contains("cx_p_token=")
                || blob.contains("p_auth_token=")
                || blob.contains("xxtenc=")
                || blob.contains("uf="))
    }

    pub(crate) fn has_jw_uf_pair(&self) -> bool {
        let jw = self.chaoxing_cookie_header("https://hbut.jw.chaoxing.com");
        jw.contains("jw_uf=") && jw.contains("username=")
    }

    /// 判断当前客户端是否持有融合门户（CAS / 校内教务 / 一码通电费）会话。
    ///
    /// 注意：融合门户学生登录后也会通过 `try_bridge_cas_to_chaoxing` 把 `prefer_chaoxing_jwxt`
    /// 置为 `true`，因此不能用 `prefer_chaoxing_jwxt` 判断是否纯学习通模式；必须通过门户域
    /// 实际认证 Cookie、电费令牌或门户内存密码来区分，确保不误杀融合门户学生的电费保活。
    pub(crate) fn has_portal_auth_session(&self) -> bool {
        if self
            .electricity_token
            .as_deref()
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
            || self
                .last_password
                .as_deref()
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false)
        {
            return true;
        }
        let auth = self.chaoxing_cookie_header("https://auth.hbut.edu.cn");
        if auth.contains("CASTGC=")
            || auth.contains("happyVoyage=")
            || auth.contains("MOD_AUTH_CAS=")
            || auth.contains("JSESSIONID=")
        {
            return true;
        }
        let jwxt = self.chaoxing_cookie_header("https://jwxt.hbut.edu.cn");
        if jwxt.contains("JSESSIONID=")
            || jwxt.contains("route=")
            || jwxt.contains("jw_uf=")
            || jwxt.contains("username=")
        {
            return true;
        }
        let code = self.chaoxing_cookie_header("https://code.hbut.edu.cn");
        code.contains("JSESSIONID=") || code.contains("SESSION=") || code.contains("token=")
    }

    /// 轻量探测 jw_uf 是否仍被服务端接受（比完整 xxtlogin 便宜）
    async fn probe_jw_uf_alive(&self) -> bool {
        let resp = self
            .client
            .post("https://hbut.jw.chaoxing.com/admin/getMenuList")
            .header("X-Requested-With", "XMLHttpRequest")
            .header("Origin", "https://hbut.jw.chaoxing.com")
            .header("Referer", "https://hbut.jw.chaoxing.com/admin/")
            .timeout(JW_UF_PROBE_TIMEOUT)
            .send()
            .await;
        match resp {
            Ok(r) => {
                let status = r.status();
                let final_url = r.url().to_string();
                let _ = r.text().await;
                status.is_success()
                    && !super::looks_like_academic_login_url(&final_url)
                    && !super::looks_like_academic_maintenance_url(&final_url)
            }
            Err(_) => false,
        }
    }

    /// 学习通登录后补齐教务票据链，确保 `hbut.jw.chaoxing.com` 接口可直接访问。
    /// 短票 jw_uf 约 2 小时：90 分钟内进程复用；过期则走 xxtlogin 轻量续期（不重登学习通）。
    /// 当学校教务 `/admin/login2` 异常（超时 / 5xx / 502 维护页）时立即早停并进入 60s 熔断，
    /// 避免阻塞学习通登录、全局写锁以及纯学习通模块（课程/资料/签到/通知/预约）。
    pub async fn ensure_chaoxing_academic_session(&self) -> bool {
        self.ensure_chaoxing_academic_session_with_options(false)
            .await
    }

    /// 支持登录收口时强制重新 `xxtlogin` 换票（跳过旧 `jw_uf` 复用，防止换号串号）。
    pub(crate) async fn ensure_chaoxing_academic_session_with_options(
        &self,
        force_rebridge: bool,
    ) -> bool {
        let has_learning = self.has_chaoxing_learning_cookies();
        if !self.prefer_chaoxing_jwxt && !has_learning {
            return false;
        }
        if has_learning {
            self.propagate_chaoxing_cookies_to_mooc();
        }

        if !force_rebridge && self.has_jw_uf_pair() {
            if Self::jw_uf_soft_fresh() {
                return true;
            }
            if self.probe_jw_uf_alive().await {
                Self::mark_jw_uf_soft_fresh();
                println!("[调试] 教务短票 jw_uf 探针仍有效，跳过 xxtlogin");
                return true;
            }
            println!("[调试] 教务短票 jw_uf 已失效（约 2h），开始 xxtlogin 续期");
        }

        if Self::is_jw_uf_bridge_backed_off() {
            println!("[调试] 超星教务桥接处于 60s 熔断冷却期，快速跳过避免阻塞");
            return false;
        }

        let base_url = format!(
            "https://i.chaoxing.com/base?t={}",
            super::utils::chrono_timestamp()
        );
        let base_resp = match self
            .client
            .get(&base_url)
            .timeout(JW_UF_BRIDGE_REQUEST_TIMEOUT)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(e) => {
                println!("[调试] 学习通补票失败：访问 base 失败: {}", e);
                Self::mark_jw_uf_bridge_backoff();
                return false;
            }
        };

        let base_status = base_resp.status();
        let base_final_url = base_resp.url().to_string();
        let base_html = match base_resp.text().await {
            Ok(text) => text,
            Err(e) => {
                println!("[调试] 学习通补票失败：读取 base 响应失败: {}", e);
                Self::mark_jw_uf_bridge_backoff();
                return false;
            }
        };
        println!(
            "[调试] 学习通补票：base status={}, final_url={}",
            base_status, base_final_url
        );

        // 如果 base 被重定向到 passport2 登录页，说明 i.chaoxing.com 不识别当前会话
        // 直接返回，避免 passport2 登录页通过 Set-Cookie 清除已有的 UID/auth cookie
        if base_final_url.contains("passport2.chaoxing.com/login")
            || base_final_url.contains("passport2.chaoxing.com/mlogin")
        {
            println!("[调试] 学习通补票：base 重定向到登录页，跳过补票避免 cookie 被清除");
            return false;
        }

        let bridge_urls = collect_chaoxing_xxtlogin_urls(&base_html);
        if bridge_urls.len() <= 1 {
            println!("[调试] 学习通补票：未在首页提取到 xxtlogin 链路，使用兜底链路");
        }
        let mut upstream_unhealthy = false;
        for (idx, bridge_url) in bridge_urls.iter().enumerate() {
            let bridge_resp = self
                .client
                .get(bridge_url)
                .header("Referer", "https://i.chaoxing.com/")
                .timeout(JW_UF_BRIDGE_REQUEST_TIMEOUT)
                .send()
                .await;
            match bridge_resp {
                Ok(resp) => {
                    let status = resp.status();
                    let final_url = resp.url().to_string();
                    println!(
                        "[调试] 学习通补票：xxtlogin[{}] status={}, final_url={}",
                        idx + 1,
                        status,
                        final_url
                    );
                    let _ = resp.text().await;
                    if self.has_jw_uf_pair() {
                        break;
                    }
                    if status.is_server_error()
                        || super::looks_like_academic_maintenance_url(&final_url)
                    {
                        println!(
                            "[调试] 学习通补票：xxtlogin[{}] 命中教务维护/5xx（{}），立即早停并进入熔断",
                            idx + 1,
                            final_url
                        );
                        upstream_unhealthy = true;
                        break;
                    }
                }
                Err(e) => {
                    println!("[调试] 学习通补票：xxtlogin[{}] 请求失败: {}", idx + 1, e);
                    // 超时/连接中断表明教务 login2 上游挂起，避免再串行吃满下一条兜底链路的超时
                    if e.is_timeout() || e.is_connect() {
                        upstream_unhealthy = true;
                        break;
                    }
                }
            }
        }

        if upstream_unhealthy && !self.has_jw_uf_pair() {
            Self::mark_jw_uf_bridge_backoff();
            return false;
        }

        if self.has_jw_uf_pair() {
            let _ = self
                .client
                .get("https://hbut.jw.chaoxing.com/admin/")
                .header("Referer", "https://i.chaoxing.com/")
                .timeout(JW_UF_PROBE_TIMEOUT)
                .send()
                .await;
            let _ = self
                .client
                .post("https://hbut.jw.chaoxing.com/admin/getMenuList")
                .header("X-Requested-With", "XMLHttpRequest")
                .header("Origin", "https://hbut.jw.chaoxing.com")
                .header("Referer", "https://hbut.jw.chaoxing.com/admin/")
                .timeout(JW_UF_PROBE_TIMEOUT)
                .send()
                .await;
            let _ = self
                .client
                .post("https://hbut.jw.chaoxing.com/admin/xsd/pkgl/xskb/checkWfwSfpj")
                .header("X-Requested-With", "XMLHttpRequest")
                .header("Origin", "https://hbut.jw.chaoxing.com")
                .header("Referer", "https://hbut.jw.chaoxing.com/admin/")
                .timeout(JW_UF_PROBE_TIMEOUT)
                .send()
                .await;
        }

        let jw_url = match Url::parse("https://hbut.jw.chaoxing.com") {
            Ok(v) => v,
            Err(_) => return false,
        };
        let raw = self
            .cookie_jar
            .cookies(&jw_url)
            .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default();
        let passport_raw = Url::parse("https://passport2.chaoxing.com")
            .ok()
            .and_then(|url| self.cookie_jar.cookies(&url))
            .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default();
        let i_raw = Url::parse("https://i.chaoxing.com")
            .ok()
            .and_then(|url| self.cookie_jar.cookies(&url))
            .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default();
        let ready = raw.contains("jw_uf=") && raw.contains("username=");
        let has_learning_token = [passport_raw.as_str(), i_raw.as_str(), raw.as_str()]
            .iter()
            .any(|cookie| {
                cookie.contains("p_auth_token=")
                    || cookie.contains("cx_p_token=")
                    || cookie.contains("xxtenc=")
            });
        let has_learning_uid = [passport_raw.as_str(), i_raw.as_str(), raw.as_str()]
            .iter()
            .any(|cookie| cookie.contains("UID=") || cookie.contains("_uid="));
        println!(
            "[调试] 学习通补票完成: ready={}, jw_len={}, i_len={}, passport_len={}, has_learning_uid={}, has_learning_token={}",
            ready,
            raw.len(),
            i_raw.len(),
            passport_raw.len(),
            has_learning_uid,
            has_learning_token
        );
        if ready {
            Self::mark_jw_uf_soft_fresh();
        } else {
            Self::mark_jw_uf_bridge_backoff();
        }
        ready
    }

    /// 利用已有的 CAS 会话 SSO 到超星学习通，无需单独登录。
    /// 流程：CAS?service=fysso/cassso/hbutsie → fysso/hbutsie?ticket=ST → logindsso → loginfanya → 建立超星会话
    pub async fn try_bridge_cas_to_chaoxing(&mut self) -> bool {
        if !self.is_logged_in {
            println!("[调试] CAS→超星桥接: CAS 未登录，跳过");
            return false;
        }

        // 直接走 CAS service URL，绕过 tohbutsie 避免 i.chaoxing.com 的 HTTPS→HTTP 降级重定向
        // 链路（共 6 步）：CAS?service=fysso/hbutsie → fysso/hbutsie?ticket=ST
        //     → logindsso → loginfanya（设置 UID cookies）→ login/auth → fanya portal
        let cas_fysso_url = format!(
            "{}/login?service=https://fysso.chaoxing.com/cassso/hbutsie",
            super::AUTH_BASE_URL
        );
        println!("[调试] CAS→超星桥接: 发起 CAS→FYSSO {}", cas_fysso_url);

        let resp = match self.client.get(&cas_fysso_url).send().await {
            Ok(r) => r,
            Err(e) => {
                println!("[调试] CAS→超星桥接: FYSSO 请求失败: {}", e);
                return false;
            }
        };

        let final_url = resp.url().to_string();
        let _body = resp.text().await.unwrap_or_default();
        println!("[调试] CAS→超星桥接: 跳转到 {}", final_url);

        // 检查是否回到了 CAS 登录页（说明 TGT 失效）
        // 注意：此处不立即清 is_logged_in，交由 chaoxing_sso 统一层尝试静默重登后再决定
        if final_url.contains("authserver/login") {
            println!("[调试] CAS→超星桥接: TGT 已失效，跳转回登录页");
            return false;
        }

        // 设置学习通教务域名优先模式
        self.set_chaoxing_login_mode(true);

        // 访问学习通教务首页以激活完整会话
        let _ = self
            .client
            .get("https://hbut.jw.chaoxing.com/admin/")
            .header("Referer", "https://i.chaoxing.com/")
            .send()
            .await;

        // 注意：不再访问 i.chaoxing.com/base，因为 FYSSO 桥接后 i.chaoxing.com 不认识此会话，
        // 会重定向到 passport2.chaoxing.com/login，passport2 登录页可能清除已设置的 UID Cookie。
        // backclazzdata 只需 .chaoxing.com 域的 UID/p_auth_token cookie，FYSSO 链已设置好。

        // 验证超星会话是否可用
        let passport_url = Url::parse("https://passport2.chaoxing.com").ok();
        let i_url = Url::parse("https://i.chaoxing.com").ok();
        let jw_url = Url::parse("https://hbut.jw.chaoxing.com").ok();

        let mut all_cookies = String::new();
        for url in [&passport_url, &i_url, &jw_url]
            .iter()
            .filter_map(|u| u.as_ref())
        {
            if let Some(c) = self.cookie_jar.cookies(url) {
                if let Ok(s) = c.to_str() {
                    if !s.trim().is_empty() {
                        if !all_cookies.is_empty() {
                            all_cookies.push_str("; ");
                        }
                        all_cookies.push_str(s);
                    }
                }
            }
        }

        let has_uid = all_cookies.contains("UID=") || all_cookies.contains("_uid=");
        let has_jw = all_cookies.contains("jw_uf=");
        println!(
            "[调试] CAS→超星桥接完成: has_uid={}, has_jw={}, cookie_len={}",
            has_uid,
            has_jw,
            all_cookies.len()
        );

        // FYSSO 链的 Set-Cookie 可能不带 Domain=.chaoxing.com，
        // 导致 mooc1.chaoxing.com 等子域无法继承关键 cookies（UID, _uid, fid, cx_p_token 等）。
        // 将这些关键 cookies 显式种到 mooc1 域以确保章节页面可正常访问。
        if has_uid {
            self.propagate_chaoxing_cookies_to_mooc();
            // 用 mooc 课程接口激活 jar（不碰 i.chaoxing.com/base，避免清 cookie）
            let _ = self
                .client
                .get("https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1")
                .header("Accept", "application/json, text/plain, */*")
                .header("Referer", "https://mooc1.chaoxing.com/")
                .send()
                .await;
        }

        // #376：仅有 jw_uf 不算学习通会话就绪（邀请码/i 站接口会回 HTML）
        if !has_uid {
            println!("[调试] CAS→超星桥接: 未拿到 UID，视为失败（勿假成功）");
            return false;
        }
        true
    }

    /// 将关键学习通 cookies 从 passport2/i 域传播到学习通各业务子域（mooc/签到/通知/课表/预约）
    pub(crate) fn propagate_chaoxing_cookies_to_mooc(&self) {
        let source_urls = ["https://passport2.chaoxing.com", "https://i.chaoxing.com"];
        let target_urls = [
            "https://mooc1.chaoxing.com",
            "https://mooc1-api.chaoxing.com",
            "https://mooc2-ans.chaoxing.com",
            "https://i.chaoxing.com",
            "https://mobilelearn.chaoxing.com",
            "https://notice.chaoxing.com",
            "https://kb.chaoxing.com",
            "https://v1.chaoxing.com",
            "https://reserve.chaoxing.com",
        ];
        let key_names: &[&str] = &[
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

        // 收集所有源域 cookies（若同源存在共享域旧值与子域新值，优先保留与当前 mooc1 不同的最新值）
        let mooc_existing: std::collections::HashMap<String, String> =
            Url::parse("https://mooc1.chaoxing.com")
                .ok()
                .and_then(|u| self.cookie_jar.cookies(&u))
                .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
                .unwrap_or_default()
                .split(';')
                .filter_map(|pair| {
                    pair.trim()
                        .split_once('=')
                        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
                })
                .collect();
        let mut collected: std::collections::HashMap<String, String> =
            std::collections::HashMap::new();
        for src in &source_urls {
            if let Ok(url) = Url::parse(src) {
                if let Some(header) = self.cookie_jar.cookies(&url) {
                    if let Ok(s) = header.to_str() {
                        for pair in s.split(';') {
                            let pair = pair.trim();
                            if let Some((name, value)) = pair.split_once('=') {
                                let name = name.trim();
                                let value = value.trim();
                                if key_names.iter().any(|k| k.eq_ignore_ascii_case(name)) {
                                    let old_val = mooc_existing
                                        .get(&name.to_ascii_lowercase())
                                        .map(String::as_str);
                                    match collected.get(name) {
                                        None => {
                                            collected.insert(name.to_string(), value.to_string());
                                        }
                                        Some(chosen)
                                            if old_val == Some(chosen.as_str())
                                                && old_val != Some(value) =>
                                        {
                                            collected.insert(name.to_string(), value.to_string());
                                        }
                                        _ => {}
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if collected.is_empty() {
            return;
        }

        // 优先写到 .chaoxing.com 共享域，缺失或值更新时覆盖，避免旧/过期 token
        // 无法被重桥接刷新，同时避免在各子域无条件写入 host-only Cookie 造成膨胀（#1381）。
        let parse_cookie_map = |raw: &str| -> std::collections::HashMap<String, String> {
            let mut map = std::collections::HashMap::new();
            for pair in raw.split(';') {
                if let Some((k, v)) = pair.trim().split_once('=') {
                    let key = k.trim().to_ascii_lowercase();
                    if !key.is_empty() {
                        map.entry(key).or_insert_with(|| v.trim().to_string());
                    }
                }
            }
            map
        };

        let mut propagated = 0usize;
        if let Ok(shared_url) = Url::parse("https://mooc1.chaoxing.com") {
            let existing = self
                .cookie_jar
                .cookies(&shared_url)
                .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
                .unwrap_or_default();
            let existing_map = parse_cookie_map(&existing);
            for (name, value) in &collected {
                let key = name.to_ascii_lowercase();
                if existing_map.get(&key).map(String::as_str) != Some(value.as_str()) {
                    let cookie_str = format!("{}={}; Domain=.chaoxing.com; Path=/", name, value);
                    self.cookie_jar.add_cookie_str(&cookie_str, &shared_url);
                    propagated += 1;
                }
            }
        }
        // 兜底校验各目标域：仅当该子域读到的值依然缺失或与新值不一致（例如既有 host-only 旧值遮蔽）时才更新
        for tgt in &target_urls {
            if let Ok(url) = Url::parse(tgt) {
                let existing = self
                    .cookie_jar
                    .cookies(&url)
                    .and_then(|v| v.to_str().ok().map(|s| s.to_string()))
                    .unwrap_or_default();
                let existing_map = parse_cookie_map(&existing);
                for (name, value) in &collected {
                    let key = name.to_ascii_lowercase();
                    if existing_map.get(&key).map(String::as_str) != Some(value.as_str()) {
                        let cookie_str = format!("{}={}; Path=/", name, value);
                        self.cookie_jar.add_cookie_str(&cookie_str, &url);
                        propagated += 1;
                    }
                }
            }
        }
        println!(
            "[调试] CAS→超星桥接: 已同步关键 cookie collected={} updated={}",
            collected.len(),
            propagated
        );
    }

    /// 拉取当前登录用户信息
    pub async fn fetch_user_info(
        &self,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        let info_url = format!("{}/admin/xsd/xsjbxx/xskp", self.academic_base_url());
        println!("[调试] 获取用户信息： {}", info_url);

        let mut repaired = false;
        let html = loop {
            let response = self
                .client
                .get(&info_url)
                .header(
                    "Referer",
                    format!("{}/admin/indexMain/M1402", self.academic_base_url()),
                )
                .header(
                    "Accept",
                    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                )
                .send()
                .await?;

            let status = response.status();
            let final_url = response.url().to_string();
            // #984 实现要求 E：业务 Session 是否命中登录页，必须能从日志直接读出。
            crate::hbut_auth_log!(
                "[Auth] fetch_user_info status={} final_url={} landed_on_login_page={}",
                status,
                final_url,
                super::looks_like_academic_login_url(&final_url)
            );

            if super::looks_like_academic_maintenance_url(&final_url) {
                crate::hbut_auth_log!(
                    "[Auth] fetch_user_info 命中超星教务维护/502 页 final_url={}",
                    final_url
                );
                return Err(
                    "超星教务入口当前维护或异常（502），请稍后重试或使用融合门户登录".into(),
                );
            }

            if super::looks_like_academic_login_url(&final_url) {
                // v3: 尝试通过 /admin/caslogin 补偿会话
                if !repaired {
                    if self.prefer_chaoxing_jwxt {
                        if self.ensure_chaoxing_academic_session().await {
                            repaired = true;
                            crate::hbut_auth_log!(
                                "[Auth] fetch_user_info 命中登录页，学习通补票成功，重试一次"
                            );
                            continue;
                        }
                        crate::hbut_auth_log!(
                            "[Auth] fetch_user_info 命中登录页，学习通补票失败（prefer_chaoxing_jwxt=true，不尝试教务 caslogin 恢复）"
                        );
                    } else {
                        let caslogin_url = format!("{}/admin/caslogin", super::JWXT_BASE_URL);
                        crate::hbut_auth_log!(
                            "[Auth] fetch_user_info 命中登录页，尝试 /admin/caslogin 恢复"
                        );
                        let caslogin_resp = self.client.get(&caslogin_url).send().await;
                        if let Ok(resp) = caslogin_resp {
                            let cas_final = resp.url().to_string();
                            crate::hbut_auth_log!(
                                "[Auth] fetch_user_info 的 caslogin 恢复 final_url={} 仍为登录页={}",
                                cas_final,
                                super::looks_like_academic_login_url(&cas_final)
                            );
                            if !super::looks_like_academic_login_url(&cas_final) {
                                repaired = true;
                                crate::hbut_auth_log!(
                                    "[Auth] /admin/caslogin 会话恢复成功，重试获取用户信息"
                                );
                                continue;
                            }
                        } else if let Err(err) = caslogin_resp {
                            crate::hbut_auth_log!(
                                "[Auth] fetch_user_info 的 caslogin 恢复传输层失败: {}",
                                err
                            );
                        }
                    }
                }
                // 走到这里说明：命中登录页且（未修复 或 修复后仍命中）
                crate::hbut_auth_log!(
                    "[Auth] fetch_user_info 判定会话已过期（已尝试修复={}）",
                    repaired
                );
                return Err("会话已过期，请重新登录".into());
            }

            if status.as_u16() != 200 {
                crate::hbut_auth_log!(
                    "[Auth] fetch_user_info 非 200（status={}），判定业务会话不可用",
                    status
                );
                return Err(format!("获取个人信息失败: {}", status).into());
            }

            break response.text().await?;
        };
        println!("[调试] 用户信息 HTML 长度: {}", html.len());

        // 教师账号访问学生学籍接口时，教务返回 200 + 错误页
        // （「获取学生基本信息出错或登录用户所属身份类型不是学生」）。
        // 这里给出可读错误，避免退化成「无法解析用户信息，可能会话已过期」。
        if html.contains("身份类型不是学生") {
            return Err("当前账号不是学生账号，请使用教师端入口登录".into());
        }

        match parser::parse_user_info(&html) {
            Ok(info) => {
                println!("[调试] 解析出的用户信息: {:?}", info);
                Ok(info)
            }
            Err(e) => {
                println!("[调试] 用户信息解析失败: {}", e);
                // 打印 HTML 的前 500 字符帮助调试
                println!(
                    "[调试] HTML 预览: {}",
                    &html.chars().take(500).collect::<String>()
                );
                Err(e)
            }
        }
    }

    /// 使用 Cookie 字符串恢复会话并返回用户信息
    pub async fn restore_session(
        &mut self,
        cookies: &str,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        self.restore_session_for_account(cookies, None).await
    }

    pub(crate) async fn restore_session_for_account(
        &mut self,
        cookies: &str,
        expected_id: Option<&str>,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        // 在独立 Cookie Jar 中验证。失败时不污染当前会话，也不携带其他账号的授权。
        let mut candidate = self.clone();
        candidate.reset_account_memory(AccountTransport::fresh()?);
        candidate.restore_session_cookie_blob(cookies);

        // 学习通补票改为按需：仅在 fetch_user_info 命中登录页时由 session 模块触发。
        // 验证会话并按身份取用户信息（教师/学生链路不同）
        let user_info = candidate.resolve_session_user_info().await?;
        self.accept_restored_session(candidate, user_info, expected_id)
    }

    // Only a verified identity may replace the active jar or write an account snapshot.
    fn accept_restored_session(
        &mut self,
        mut candidate: Self,
        user_info: UserInfo,
        expected_id: Option<&str>,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        if user_info.student_id.trim().is_empty() {
            return Err("恢复会话缺少账号标识".into());
        }
        if expected_id.is_some_and(|id| id.trim() != user_info.student_id.trim()) {
            return Err("恢复会话的账号与目标账号不一致".into());
        }
        candidate.is_logged_in = true;
        candidate.user_info = Some(user_info.clone());
        candidate.save_account_snapshot(&user_info.student_id);
        *self = candidate;

        Ok(user_info)
    }

    /// 会话恢复/刷新时解析用户信息。
    ///
    /// 学生链路保持不变（零额外请求）：先走 `/admin/xsd/xsjbxx/xskp`。
    /// 仅当该接口明确回报「身份类型不是学生」时，才转而识别教师身份——
    /// 这样学生端没有回归，教师端只在必要时多一次请求。
    pub async fn resolve_session_user_info(
        &self,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        // 学习通受限会话下，若教务短票缺失且超星教务桥接正处于 60s 熔断冷却期，
        // 直接走学习通主站 accountManage 校验在线态，避免登录后 2.5s 保活再次卡死全局写锁。
        if self.prefer_chaoxing_jwxt
            && !self.has_portal_auth_session()
            && !self.has_jw_uf_pair()
            && Self::is_jw_uf_bridge_backed_off()
        {
            if let Ok(profile) = self.fetch_chaoxing_account_profile().await {
                println!(
                    "[调试] 超星教务熔断中，已直通学习通账号页验证在线会话 student_id={}",
                    profile.student_id
                );
                return Ok(profile);
            }
        }
        match self.fetch_user_info().await {
            Ok(info) => Ok(info),
            Err(err) => {
                if err.to_string().contains("不是学生账号") {
                    let identity = self.fetch_jwxt_identity().await?;
                    return match identity {
                        Some(identity) => Ok(UserInfo {
                            student_id: identity.account_id,
                            student_name: identity.name,
                            role: IdentityRole::Teacher,
                            ..Default::default()
                        }),
                        None => Err(err),
                    };
                }
                // 学习通登录会话下，若超星教务桥接 502/超时不可用，
                // 改用学习通主站 accountManage 校验登录态，避免误判已失效并触发死循环重登。
                if self.prefer_chaoxing_jwxt || self.has_chaoxing_learning_cookies() {
                    if let Ok(profile) = self.fetch_chaoxing_account_profile().await {
                        println!(
                            "[调试] 教务用户信息暂不可用，已通过学习通账号页验证在线会话 student_id={}",
                            profile.student_id
                        );
                        return Ok(profile);
                    }
                }
                Err(err)
            }
        }
    }

    /// 刷新会话（保持登录态）
    pub async fn refresh_session(
        &mut self,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        let user_info = self.resolve_session_user_info().await?;
        if user_info.student_id.trim().is_empty()
            || self.user_info.as_ref().is_some_and(|current| {
                !current.student_id.trim().is_empty()
                    && current.student_id.trim() != user_info.student_id.trim()
            })
        {
            return Err("刷新会话的账号与当前账号不一致".into());
        }
        // 成功登录
        self.last_login_time = Some(std::time::Instant::now());
        self.is_logged_in = true;
        self.user_info = Some(user_info.clone());
        self.save_account_snapshot(&user_info.student_id);

        // 教师会话只维护教务身份；纯学习通受限会话不持有融合门户 CAS 会话，
        // 仅在持有融合门户会话（含已桥接学习通的门户学生）时触发学生电费保活，
        // 既不回归融合门户学生电费保活，也避免纯学习通会话误撞 CAS。
        if !user_info.role.is_teacher() && self.has_portal_auth_session() {
            let _ = self.ensure_electricity_token().await;
        }

        // 学习通 7 天票仍在时，顺带续超星教务 2h 短票（不阻塞失败）
        if self.prefer_chaoxing_jwxt || self.has_chaoxing_learning_cookies() {
            let jw_ok = self.ensure_chaoxing_academic_session().await;
            println!("[session] keep-alive 教务短票续期: {}", jw_ok);
            if let Some(sid) = self
                .user_info
                .as_ref()
                .map(|u| u.student_id.clone())
                .filter(|s| !s.trim().is_empty())
            {
                self.persist_session_cookies(&sid);
            }
        }

        Ok(user_info)
    }

    /// 会话相关域（#348/#350）：门户 + 学习通长效 cookie 全量。
    /// (snapshot_key, origin_url, Domain= attribute)
    pub fn session_cookie_domains() -> &'static [(&'static str, &'static str, &'static str)] {
        &[
            ("code", "https://code.hbut.edu.cn", ".hbut.edu.cn"),
            ("auth", "https://auth.hbut.edu.cn", ".hbut.edu.cn"),
            ("portal", "https://e.hbut.edu.cn", ".hbut.edu.cn"),
            ("jwxt", "https://jwxt.hbut.edu.cn", ".hbut.edu.cn"),
            (
                "chaoxing_jwxt",
                "https://hbut.jw.chaoxing.com",
                ".chaoxing.com",
            ),
            (
                "passport",
                "https://passport2.chaoxing.com",
                ".chaoxing.com",
            ),
            ("i_chaoxing", "https://i.chaoxing.com", ".chaoxing.com"),
            ("mooc1", "https://mooc1.chaoxing.com", ".chaoxing.com"),
            (
                "mooc2_ans",
                "https://mooc2-ans.chaoxing.com",
                ".chaoxing.com",
            ),
            ("pan_yz", "https://pan-yz.chaoxing.com", ".chaoxing.com"),
            (
                "mobilelearn",
                "https://mobilelearn.chaoxing.com",
                ".chaoxing.com",
            ),
            ("fysso", "https://fysso.chaoxing.com", ".chaoxing.com"),
        ]
    }

    fn cookie_header_for_origin(&self, origin: &str) -> String {
        let Ok(url) = Url::parse(origin) else {
            return String::new();
        };
        self.cookie_jar
            .cookies(&url)
            .and_then(|c| c.to_str().ok().map(|s| s.to_string()))
            .unwrap_or_default()
    }

    /// 学号核验（goal-18）：两个教务基址的会话 cookie，合成一个干净的 `k=v; …` 请求头。
    ///
    /// 超星域（现行站点）排在前面：服务端先请求它，同名 cookie 必须用它的值。只读 cookie jar，
    /// 不打印内容；裁剪与过滤规则见 `school_verify::flow::merge_cookie_headers`。
    pub fn school_session_cookie_header(&self) -> String {
        let primary = self.cookie_header_for_origin("https://hbut.jw.chaoxing.com");
        let fallback = self.cookie_header_for_origin("https://jwxt.hbut.edu.cn");
        crate::school_verify::flow::merge_cookie_headers(&[&primary, &fallback])
    }

    /// A stale WebView task must not save or report another account's cookie jar.
    pub(crate) fn cookies_for_account(&self, student_id: &str) -> Option<String> {
        let id = student_id.trim();
        let current = self.user_info.as_ref()?.student_id.trim();
        if !self.is_logged_in || id.is_empty() || current != id {
            return None;
        }
        let cookies = self.get_cookies();
        (!cookies.is_empty()).then_some(cookies)
    }

    /// 获取当前 Cookie（保留旧 Code/Auth/Jwxt/ChaoxingJwxt 标签兼容）
    pub fn get_cookies(&self) -> String {
        let mut all_cookies = Vec::new();
        // 旧标签（兼容 restore_session / 前端）
        let code = self.cookie_header_for_origin("https://code.hbut.edu.cn");
        let auth = self.cookie_header_for_origin("https://auth.hbut.edu.cn");
        let jwxt = self.cookie_header_for_origin("https://jwxt.hbut.edu.cn");
        let cx_jw = self.cookie_header_for_origin("https://hbut.jw.chaoxing.com");
        if !code.is_empty() {
            all_cookies.push(format!("Code: {}", code));
        }
        if !auth.is_empty() {
            all_cookies.push(format!("Auth: {}", auth));
        }
        if !jwxt.is_empty() {
            all_cookies.push(format!("Jwxt: {}", jwxt));
        }
        if !cx_jw.is_empty() {
            all_cookies.push(format!("ChaoxingJwxt: {}", cx_jw));
        }
        // 扩展域（新标签，restore_session 可识别 Key:）
        for (key, origin, _) in Self::session_cookie_domains() {
            if matches!(*key, "code" | "auth" | "jwxt" | "chaoxing_jwxt") {
                continue;
            }
            let raw = self.cookie_header_for_origin(origin);
            if !raw.is_empty() {
                all_cookies.push(format!("{}: {}", key, raw));
            }
        }
        all_cookies.join(" | ")
    }

    /// 结构化快照：含全部会话域 + 旧字段兼容
    pub fn get_cookie_snapshot(&self) -> serde_json::Value {
        let mut map = serde_json::Map::new();
        for (key, origin, _) in Self::session_cookie_domains() {
            let raw = self.cookie_header_for_origin(origin);
            map.insert(key.to_string(), serde_json::Value::String(raw));
        }
        // 旧键名别名
        map.insert(
            "chaoxing_jwxt".to_string(),
            map.get("chaoxing_jwxt").cloned().unwrap_or_default(),
        );
        serde_json::Value::Object(map)
    }

    /// 导出**指定 origin** 的 `(host, name=value 对)`，供内嵌 WebView 注入 cookie 用。
    ///
    /// 与 [`Self::export_domain_cookie_rows`] 的差别：那个走固定的门户/学习通域清单；
    /// 本方法按调用方给的 origin 现查 cookie jar —— 例如 `reserve.chaoxing.com`
    /// 不在固定清单里，但 `.chaoxing.com` 域 cookie 对它同样有效。
    /// 返回的 `(name, value)` 已去重（同名保留首个）。
    pub fn export_cookie_pairs_for_origins(
        &self,
        origins: &[&str],
    ) -> Vec<(String, Vec<(String, String)>)> {
        let mut out = Vec::new();
        for origin in origins {
            let Ok(url) = Url::parse(origin) else {
                continue;
            };
            let Some(host) = url.host_str().map(str::to_string) else {
                continue;
            };
            let raw = self.cookie_header_for_origin(origin);
            if raw.trim().is_empty() {
                continue;
            }
            let pairs = parse_cookie_pairs(&raw);
            if pairs.is_empty() {
                continue;
            }
            out.push((host, pairs));
        }
        out
    }

    /// 导出 (domain_host, cookie_header) 供 auth_cookie_v2 落库
    pub fn export_domain_cookie_rows(&self) -> Vec<(String, String)> {
        let mut rows = Vec::new();
        for (key, origin, _) in Self::session_cookie_domains() {
            let raw = self.cookie_header_for_origin(origin);
            if raw.trim().is_empty() {
                continue;
            }
            // cookie_json: 存为 name=value 对数组
            let pairs = parse_cookie_pairs(&raw);
            if pairs.is_empty() {
                continue;
            }
            let arr: Vec<serde_json::Value> = pairs
                .into_iter()
                .map(|(n, v)| {
                    serde_json::json!({
                        "name": n,
                        "value": v,
                        "path": "/",
                    })
                })
                .collect();
            let json = serde_json::to_string(&arr).unwrap_or_else(|_| "[]".into());
            // 用 origin host 作 domain 主键，便于 hydrate
            let host = origin
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .to_string();
            rows.push((host, json));
            let _ = key;
        }
        rows
    }

    /// 将当前 jar 持久化到 DB v2 + 旧 user_sessions.cookies + 文件快照（#349/#350）
    pub fn persist_session_cookies(&self, student_id: &str) {
        self.persist_session_cookies_in(std::path::Path::new(crate::DB_FILENAME), student_id);
    }

    pub(crate) fn persist_session_cookies_in(&self, path: &std::path::Path, student_id: &str) {
        let sid = student_id.trim();
        if sid.is_empty() {
            return;
        }
        let rows = self.export_domain_cookie_rows();
        if !rows.is_empty() {
            if let Err(e) = crate::db::upsert_auth_cookies_batch(path, sid, &rows, "jar") {
                eprintln!("[session] auth_cookie_v2 写入失败: {}", e);
            }
        }
        // 旧列双写：只改 cookies，避免 save_user_session 空 token 抹掉电费会话
        let legacy = self.get_cookies();
        if !legacy.trim().is_empty() {
            if let Err(e) = crate::db::update_user_session_cookies_only(path, sid, &legacy) {
                eprintln!("[session] user_sessions.cookies 双写失败: {}", e);
            }
        }
        self.save_account_snapshot(sid);
    }

    /// 冷启动：优先 auth_cookie_v2，再文件快照（#348）
    pub fn hydrate_session_cookies_from_store(&mut self, student_id: Option<&str>) {
        let sid = student_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                crate::db::get_latest_user_session(crate::DB_FILENAME)
                    .ok()
                    .flatten()
                    .map(|s| s.student_id)
            });

        if let Some(sid) = sid.as_deref() {
            if let Ok(rows) = crate::db::load_auth_cookies_for_student(crate::DB_FILENAME, sid) {
                self.hydrate_session_cookies_from_rows(sid, &rows);
                return;
            }
        }
        self.load_snapshot_for(sid.as_deref());
    }

    /// 复用调用方已读取的 v2 行。没有可用行时仍从文件恢复。
    pub(crate) fn hydrate_session_cookies_from_rows(
        &mut self,
        student_id: &str,
        rows: &[crate::db::AuthCookieDomainRow],
    ) {
        if rows.is_empty() {
            self.load_snapshot_for(Some(student_id));
            return;
        }
        self.restore_auth_cookie_v2_rows(rows);
        crate::hbut_debug!("[session] 已从 auth_cookie_v2 恢复 {} 个域", rows.len());
    }

    fn restore_auth_cookie_v2_rows(&mut self, rows: &[crate::db::AuthCookieDomainRow]) {
        for row in rows {
            let host = row.domain.trim();
            if host.is_empty() {
                continue;
            }
            let origin = if host.starts_with("http") {
                host.to_string()
            } else {
                format!("https://{}", host)
            };
            let Ok(url) = Url::parse(&origin) else {
                continue;
            };
            let domain_attr = if host.contains("chaoxing.com") {
                ".chaoxing.com"
            } else if host.contains("hbut.edu.cn") {
                ".hbut.edu.cn"
            } else {
                host
            };
            // cookie_json 可能是数组或裸 cookie 串
            if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&row.cookie_json) {
                for item in arr {
                    let name = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    let value = item
                        .get("value")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if name.is_empty() || value.is_empty() {
                        continue;
                    }
                    let path = item.get("path").and_then(|v| v.as_str()).unwrap_or("/");
                    self.cookie_jar.add_cookie_str(
                        &format!("{}={}; Domain={}; Path={}", name, value, domain_attr, path),
                        &url,
                    );
                }
            } else {
                for (name, value) in parse_cookie_pairs(&row.cookie_json) {
                    self.cookie_jar.add_cookie_str(
                        &format!("{}={}; Domain={}; Path=/", name, value, domain_attr),
                        &url,
                    );
                }
            }
            if host.contains("chaoxing.com") {
                self.prefer_chaoxing_jwxt = true;
            }
        }
    }

    /// 从 Cookie 快照恢复（仅写入 Cookie，不做登录校验）
    /// 从结构化 Cookie 快照恢复会话（旧 API：三参，兼容）
    pub fn restore_cookie_snapshot(
        &mut self,
        code: Option<String>,
        auth: Option<String>,
        jwxt: Option<String>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        self.restore_cookie_snapshot_extended(code, auth, jwxt, None)
    }

    /// 扩展恢复：含 chaoxing_jwxt 与其它域
    pub fn restore_cookie_snapshot_extended(
        &mut self,
        code: Option<String>,
        auth: Option<String>,
        jwxt: Option<String>,
        chaoxing_jwxt: Option<String>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let code_url: Url = "https://code.hbut.edu.cn".parse()?;
        let auth_url: Url = "https://auth.hbut.edu.cn".parse()?;
        let jwxt_url: Url = "https://jwxt.hbut.edu.cn".parse()?;
        let cx_url: Url = "https://hbut.jw.chaoxing.com".parse()?;

        let add = |jar: &Arc<Jar>, url: &Url, domain: &str, raw: &str| {
            for (name, value) in parse_cookie_pairs(raw) {
                jar.add_cookie_str(
                    &format!("{}={}; Domain={}; Path=/", name, value, domain),
                    url,
                );
            }
        };

        if let Some(raw) = code {
            if !raw.trim().is_empty() {
                add(&self.cookie_jar, &code_url, ".hbut.edu.cn", &raw);
            }
        }
        if let Some(raw) = auth {
            if !raw.trim().is_empty() {
                add(&self.cookie_jar, &auth_url, ".hbut.edu.cn", &raw);
            }
        }
        if let Some(raw) = jwxt {
            if !raw.trim().is_empty() {
                add(&self.cookie_jar, &jwxt_url, ".hbut.edu.cn", &raw);
            }
        }
        if let Some(raw) = chaoxing_jwxt {
            if !raw.trim().is_empty() {
                add(&self.cookie_jar, &cx_url, ".chaoxing.com", &raw);
                self.prefer_chaoxing_jwxt = true;
            }
        }
        Ok(())
    }

    /// 获取应用数据目录（用于持久化 Cookie / SSO 诊断）
    pub(crate) fn app_data_dir() -> Option<PathBuf> {
        if let Ok(raw) = std::env::var("HBUT_APP_DATA_DIR") {
            let dir = PathBuf::from(raw.trim());
            if !dir.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(&dir);
                return Some(dir);
            }
        }

        let base = std::env::var("LOCALAPPDATA")
            .or_else(|_| std::env::var("APPDATA"))
            .or_else(|_| std::env::var("HOME"))
            .ok()?;
        let dir = PathBuf::from(base).join("Mini-HBUT");
        let _ = std::fs::create_dir_all(&dir);
        Some(dir)
    }

    /// 设置离线用户上下文（用于教务维护时命中本地缓存）
    pub fn set_offline_user_context(&mut self, student_id: &str) {
        let sid = student_id.trim();
        if sid.is_empty() {
            return;
        }

        if let Some(info) = self.user_info.as_mut() {
            if info.student_id.trim().is_empty() {
                info.student_id = sid.to_string();
            }
            if info.student_name.trim().is_empty() {
                info.student_name = sid.to_string();
            }
        } else {
            self.user_info = Some(UserInfo {
                student_id: sid.to_string(),
                student_name: sid.to_string(),
                college: None,
                major: None,
                class_name: None,
                grade: None,
                ..Default::default()
            });
        }

        // 仅用于离线缓存兜底场景：保证缓存键可定位到当前账号。
        self.is_logged_in = true;
    }

    /// 加载指定学号的本地会话快照（#755 一键切换；纯本地注入，**不发网络登录**）。
    ///
    /// 与 `restore_session` 的差异：不校验会话有效性（CAS 验证码不可控），
    /// 直接从该学号行的加密信封解密出的 cookies/凭据重建内存会话，称为
    /// 「cookie 注入」：v2 全域 cookie 优先、旧列 scoped cookie 兜底；
    /// 刻意**不做文件快照 fallback**，避免全局快照文件属于其他账号时污染本账号会话。
    ///
    /// 成功后成为当前活跃账号（与登录成功后的状态语义一致）：
    /// `is_logged_in`、`user_info`、`last_username`、电费会话均指向该学号。
    pub fn activate_saved_account_session(
        &mut self,
        student_id: &str,
        cookies: &str,
        password: &str,
        one_code_token: &str,
        refresh_token: &str,
        token_expires_at: &str,
        role: IdentityRole,
        v2_rows: &[crate::db::AuthCookieDomainRow],
    ) -> Result<UserInfo, reqwest::Error> {
        let sid = student_id.trim().to_string();
        // 1. 重置内存会话（避免旧账号脏 cookie 污染；与 restore_session 同款）
        self.reset_account_memory(AccountTransport::fresh()?);
        // 2. v2 全域 cookie（该学号专属；不做全局文件快照 fallback）
        let v2_restored = !v2_rows.is_empty();
        if v2_restored {
            self.restore_auth_cookie_v2_rows(v2_rows);
        }
        // 3. 旧列 scoped cookie 注入（Code/Auth/Jwxt/ChaoxingJwxt）
        self.restore_session_cookie_blob(cookies);
        // 4. 凭据回填（与 lib.rs 启动恢复路径一致）
        if !password.trim().is_empty() {
            self.set_credentials(sid.clone(), password.to_string());
        }
        if !one_code_token.trim().is_empty() {
            let expires_at = chrono::DateTime::parse_from_rfc3339(token_expires_at)
                .ok()
                .map(|dt| dt.with_timezone(&chrono::Utc));
            let refresh = if refresh_token.trim().is_empty() {
                None
            } else {
                Some(refresh_token.to_string())
            };
            self.set_electricity_session(one_code_token.to_string(), refresh, expires_at);
        }
        // 5. 会话态：本地快照已建立（不发网络校验）。姓名缺失时以学号占位，
        //    展示用昵称（学习通 username 段）可无损提取则优先。
        let display_name = extract_cookie_username(cookies).unwrap_or_else(|| sid.clone());
        self.is_logged_in = true;
        let user = UserInfo {
            student_id: sid.clone(),
            student_name: display_name,
            college: None,
            major: None,
            class_name: None,
            grade: None,
            // 角色随会话持久化（见 `user_sessions.role`）：切换账号时无需再联网识别身份。
            role,
        };
        self.user_info = Some(user.clone());
        self.last_username = Some(sid);
        crate::hbut_debug!(
            "[session] 已切换账号，v2_restored={} chaoxing_mode={}",
            v2_restored,
            self.prefer_chaoxing_jwxt
        );
        Ok(user)
    }

    /// 将保存的 cookies 串注入 cookie jar（旧列 scoped 格式兼容）。
    ///
    /// 复刻 `restore_session` 的注入语义：识别 `Code:/Auth:/Jwxt:/ChaoxingJwxt:`
    /// 作用域段按域注入，否则整体按 jwxt 域注入并探测学习通特征。
    /// 独立维护而不复用 `restore_session`，避免登录/恢复路径行为漂移。
    fn restore_session_cookie_blob(&mut self, cookies: &str) {
        if cookies.trim().is_empty() {
            return;
        }
        let code_url: Url = "https://code.hbut.edu.cn".parse().expect("code url");
        let auth_url: Url = "https://auth.hbut.edu.cn".parse().expect("auth url");
        let jwxt_url: Url = JWXT_BASE_URL.parse().expect("jwxt url");
        let chaoxing_url: Url = CHAOXING_JWXT_BASE_URL.parse().expect("chaoxing url");
        let has_extended_scoped = Self::session_cookie_domains()
            .iter()
            .any(|(key, _, _)| extract_scoped_cookie_blob(cookies, key).is_some());
        let has_scoped = has_extended_scoped
            || extract_scoped_cookie_blob(cookies, "Code").is_some()
            || extract_scoped_cookie_blob(cookies, "Auth").is_some()
            || extract_scoped_cookie_blob(cookies, "Jwxt").is_some()
            || extract_scoped_cookie_blob(cookies, "ChaoxingJwxt").is_some();

        let add_pairs = |jar: &Arc<Jar>, target_url: &Url, domain: &str, raw: &str| {
            for (name, value) in parse_cookie_pairs(raw) {
                jar.add_cookie_str(
                    &format!("{}={}; Domain={}; Path=/", name, value, domain),
                    target_url,
                );
            }
        };

        if has_scoped {
            let mut has_portal_cookie_segment = false;
            if let Some(raw) = extract_scoped_cookie_blob(cookies, "Code") {
                add_pairs(&self.cookie_jar, &code_url, ".hbut.edu.cn", &raw);
                has_portal_cookie_segment = true;
            }
            if let Some(raw) = extract_scoped_cookie_blob(cookies, "Auth") {
                add_pairs(&self.cookie_jar, &auth_url, ".hbut.edu.cn", &raw);
                has_portal_cookie_segment = true;
            }
            if let Some(raw) = extract_scoped_cookie_blob(cookies, "Jwxt") {
                add_pairs(&self.cookie_jar, &jwxt_url, ".hbut.edu.cn", &raw);
                has_portal_cookie_segment = true;
            }
            if let Some(raw) = extract_scoped_cookie_blob(cookies, "ChaoxingJwxt") {
                add_pairs(&self.cookie_jar, &chaoxing_url, ".chaoxing.com", &raw);
                self.prefer_chaoxing_jwxt = true;
            }
            // 同步恢复 get_cookies() 导出的学习通扩展域分段（passport/i_chaoxing/mooc1 等），
            // 避免教务短票缺失时丢失 .chaoxing.com 长效会话；
            // 但若同时持有融合门户 Cookie 且无 ChaoxingJwxt 段，不强行劫持教务域名到超星教务。
            let mut has_chaoxing_ext_segment = false;
            for (key, origin, domain) in Self::session_cookie_domains() {
                if matches!(*key, "code" | "auth" | "jwxt" | "chaoxing_jwxt") {
                    continue;
                }
                if let Some(raw) = extract_scoped_cookie_blob(cookies, key) {
                    if let Ok(origin_url) = Url::parse(origin) {
                        add_pairs(&self.cookie_jar, &origin_url, domain, &raw);
                        if *domain == ".chaoxing.com" {
                            has_chaoxing_ext_segment = true;
                        }
                    }
                }
            }
            if has_chaoxing_ext_segment && !has_portal_cookie_segment {
                self.prefer_chaoxing_jwxt = true;
            }
            if self.has_chaoxing_learning_cookies() {
                self.propagate_chaoxing_cookies_to_mooc();
            }
        } else {
            add_pairs(&self.cookie_jar, &jwxt_url, ".hbut.edu.cn", cookies);
            if cookies.contains("xxtenc=")
                || cookies.contains("p_auth_token=")
                || cookies.contains("cx_p_token=")
                || cookies.contains("jw_uf=")
            {
                add_pairs(&self.cookie_jar, &chaoxing_url, ".chaoxing.com", cookies);
                self.prefer_chaoxing_jwxt = true;
                self.propagate_chaoxing_cookies_to_mooc();
            }
        }
    }

    /// 清理仅属于上一账号的内存状态，不删除本地保存的用户记录。
    fn reset_account_memory(&mut self, next: AccountTransport) {
        self.replace_transport(next);
        self.is_logged_in = false;
        self.user_info = None;
        self.last_login_inputs = None;
        self.last_username = None;
        self.last_password = None;
        self.ocr_telemetry_student_id = None;
        self.clear_electricity_session();
    }

    /// 已验证身份优先。登录表单上的输入不能让一个账号的操作清空另一个账号。
    pub(crate) fn active_account_id(&self) -> Option<&str> {
        self.user_info
            .as_ref()
            .map(|u| u.student_id.as_str())
            .or(self.last_username.as_deref())
            .map(str::trim)
            .filter(|sid| !sid.is_empty())
    }

    /// 先完成指定库中的持久化清理。删除账号时记录已由同一事务删除，不再写库。
    pub(crate) fn finish_sign_out(&mut self, next: AccountTransport) {
        self.reset_account_memory(next);
        if let Some(path) = Self::cookie_snapshot_path() {
            let _ = std::fs::remove_file(path);
        }
        Self::invalidate_jw_uf_soft_ttl();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_cookie_cannot_commit_other_account_or_drop_current_authorization() {
        let mut active = HbutClient::for_test();
        active.user_info = Some(UserInfo {
            student_id: "fixture-a".into(),
            ..Default::default()
        });
        active.set_electricity_session("fixture-power".into(), None, None);
        for received in ["fixture-b", ""] {
            let user = UserInfo {
                student_id: received.into(),
                ..Default::default()
            };
            let candidate = HbutClient::for_test();
            assert!(active
                .accept_restored_session(candidate, user, Some("fixture-a"))
                .is_err());
            assert_eq!(active.active_account_id(), Some("fixture-a"));
            assert_eq!(
                active.get_electricity_session().0.as_deref(),
                Some("fixture-power")
            );
        }
    }

    #[test]
    fn switching_to_account_without_power_authorization_clears_previous_tokens() {
        let mut client = HbutClient::for_test();
        client.set_electricity_session(
            "fixture-token".into(),
            Some("fixture-refresh".into()),
            Some(Utc::now()),
        );
        client.ocr_telemetry_student_id = Some("fixture-a".into());
        client
            .activate_saved_account_session(
                "fixture-b",
                "",
                "",
                "",
                "",
                "",
                IdentityRole::Student,
                &[],
            )
            .unwrap();
        assert_eq!(client.get_electricity_session(), (None, None, None));
        assert!(client.electricity_token_at.is_none());
        assert!(client.ocr_telemetry_student_id.is_none());
    }

    #[test]
    fn preloaded_session_cookies_keep_legacy_overlay_and_other_domains(
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let mut client = HbutClient::for_test();
        client.reset_http_state().unwrap();
        let rows = [
            crate::db::AuthCookieDomainRow {
                domain: "jwxt.hbut.edu.cn".into(),
                cookie_json: r#"[{"name":"startup_fixture","value":"saved","path":"/"}]"#.into(),
                source: "test".into(),
            },
            crate::db::AuthCookieDomainRow {
                domain: "passport2.chaoxing.com".into(),
                cookie_json: r#"[{"name":"startup_fixture","value":"chaoxing","path":"/"}]"#.into(),
                source: "test".into(),
            },
        ];

        client.hydrate_session_cookies_from_rows("2026000001", &rows);
        let jwxt_origin = "https://jwxt.hbut.edu.cn";
        assert_eq!(
            client.cookie_header_for_origin(jwxt_origin),
            "startup_fixture=saved"
        );

        client.restore_cookie_snapshot(None, None, Some("startup_fixture=legacy".to_owned()))?;
        assert_eq!(
            client.cookie_header_for_origin(jwxt_origin),
            "startup_fixture=legacy"
        );
        assert_eq!(
            client.cookie_header_for_origin("https://passport2.chaoxing.com"),
            "startup_fixture=chaoxing"
        );
        Ok(())
    }

    /// #1061：切号到「没有存储密码」的账号时必须清空上一账号残留的 `last_password`。
    ///
    /// `reset_http_state()` 只重置账号相关的 cookie jar 和 http client，不动凭据字段；
    /// 若目标账号无密码时不显式清空，切号后 `refresh_session` 的学生分支
    /// （电费 keep-alive 链路）可能读到**上一账号**的密码。
    #[test]
    fn activate_saved_account_clears_stale_password_when_target_has_none() {
        let mut client = HbutClient::for_test();
        client.set_credentials("2510230001".to_string(), "secret-of-a".to_string());
        assert_eq!(client.last_password.as_deref(), Some("secret-of-a"));

        let user = client
            .activate_saved_account_session(
                "29990001",
                "Code: CASTGC=x",
                "",
                "",
                "",
                "",
                IdentityRole::Teacher,
                &[],
            )
            .unwrap();

        assert_eq!(user.student_id, "29990001");
        assert_eq!(user.role, IdentityRole::Teacher);
        assert_eq!(
            client.last_password, None,
            "目标账号无存储密码时必须清空上一账号残留的 last_password"
        );
        assert_eq!(client.last_username.as_deref(), Some("29990001"));
    }

    /// 反向：目标账号**有**密码时必须写入该账号自己的密码（不得沿用上一账号）。
    #[test]
    fn activate_saved_account_writes_target_password_when_present() {
        let mut client = HbutClient::for_test();
        client.set_credentials("2510230001".to_string(), "secret-of-a".to_string());

        client
            .activate_saved_account_session(
                "29990002",
                "Code: CASTGC=y",
                "secret-of-b",
                "",
                "",
                "",
                IdentityRole::Student,
                &[],
            )
            .unwrap();

        assert_eq!(client.last_username.as_deref(), Some("29990002"));
        assert_eq!(client.last_password.as_deref(), Some("secret-of-b"));
    }

    #[test]
    fn restore_cookie_blob_preserves_extended_chaoxing_domains() {
        let mut client = HbutClient::for_test();
        client.reset_http_state().unwrap();
        let blob =
            "passport: UID=100000001; cx_p_token=tok123; uf=uf456 | i_chaoxing: spaceFid=25368";
        client.restore_session_cookie_blob(blob);
        assert!(client.prefer_chaoxing_jwxt);
        assert!(client.has_chaoxing_learning_cookies());
        assert!(!client.has_portal_auth_session());
        let mooc = client.cookie_header_for_origin("https://mooc1-api.chaoxing.com");
        assert!(mooc.contains("UID=100000001"), "mooc cookies={mooc}");
        let kb = client.cookie_header_for_origin("https://kb.chaoxing.com");
        assert!(kb.contains("UID=100000001"), "kb cookies={kb}");

        // 融合门户会话同时带有学习通扩展域（但无 ChaoxingJwxt 段）时，不得劫持教务域名，且应保留门户电费会话判定
        client.reset_http_state().unwrap();
        let portal_blob = "Auth: CASTGC=tgt-1 | Jwxt: JSESSIONID=jw-1 | passport: UID=100000001; cx_p_token=tok123";
        client.restore_session_cookie_blob(portal_blob);
        assert!(!client.prefer_chaoxing_jwxt);
        assert!(client.has_portal_auth_session());
        assert!(client.has_chaoxing_learning_cookies());
    }

    #[test]
    fn jw_uf_bridge_backoff_tracks_and_clears_on_invalidate() {
        HbutClient::invalidate_jw_uf_soft_ttl();
        assert!(!HbutClient::is_jw_uf_bridge_backed_off());
        HbutClient::mark_jw_uf_bridge_backoff();
        assert!(HbutClient::is_jw_uf_bridge_backed_off());
        HbutClient::invalidate_jw_uf_soft_ttl();
        assert!(!HbutClient::is_jw_uf_bridge_backed_off());
    }
}
