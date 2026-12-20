//! 学习通主站账号管理页（`https://passport2.chaoxing.com/mooc/accountManage`）在线身份校验与学号/姓名提取。
//!
//! 当学校超星教务入口（`hbut.jw.chaoxing.com/admin/login2`）维护、502 或超时时，
//! 通过学习通主站直接读取已绑定学号与姓名，支撑学习通登录、保活与会话恢复。

use super::*;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// 湖工大在超星学习通中的单位 fid，多单位绑定时优先匹配本校学号。
const HBUT_CHAOXING_FID: &str = "25368";

/// 从 `https://passport2.chaoxing.com/mooc/accountManage` 页面中提取学号与姓名。
pub(crate) fn parse_chaoxing_account_manage_html(html: &str) -> Option<(String, String)> {
    static RE_NAME_INPUT_VALUE: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static RE_NAME_TAG_TEXT: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static RE_XUEHAO_LABEL: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static RE_DELETE_HBUT: OnceLock<Option<regex::Regex>> = OnceLock::new();
    static RE_DELETE_ANY: OnceLock<Option<regex::Regex>> = OnceLock::new();

    // 优先匹配 id="messageName" 元素的 value 属性，其次匹配非 void 元素闭合文本，
    // 避免 <input id="messageName" value="..."><span>修改</span> 跨节点误匹配兄弟文本。
    let re_name_value = RE_NAME_INPUT_VALUE
        .get_or_init(|| {
            regex::Regex::new(
                r#"(?is)<[a-z]+\b[^>]*\bid\s*=\s*["']messageName["'][^>]*\bvalue\s*=\s*["']([^"']+)["']"#,
            )
            .ok()
        })
        .as_ref()?;
    let re_name_text = RE_NAME_TAG_TEXT
        .get_or_init(|| {
            regex::Regex::new(
                r#"(?is)<(?:span|p|div|b|strong|a)\b[^>]*\bid\s*=\s*["']messageName["'][^>]*>([^<]+)</(?:span|p|div|b|strong|a)>"#,
            )
            .ok()
        })
        .as_ref()?;
    let re_xuehao_label = RE_XUEHAO_LABEL
        .get_or_init(|| regex::Regex::new(r#"(?i)学号/工号\s*[:：]\s*(\d{9,10})\b"#).ok())
        .as_ref()?;
    let re_delete_hbut = RE_DELETE_HBUT
        .get_or_init(|| {
            regex::Regex::new(&format!(
                r#"deleteAccount\(\s*['"]{}['"]\s*,\s*['"](\d{{9,10}})['"]\s*\)"#,
                HBUT_CHAOXING_FID
            ))
            .ok()
        })
        .as_ref()?;
    let re_delete_any = RE_DELETE_ANY
        .get_or_init(|| {
            regex::Regex::new(r#"deleteAccount\(\s*['"]\d+['"]\s*,\s*['"](\d{9,10})['"]\s*\)"#).ok()
        })
        .as_ref()?;

    // 多单位绑定时优先取湖工大（fid=25368）对应学号，其次取页面首个「学号/工号」与任意绑定学号
    let student_id = re_delete_hbut
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .or_else(|| {
            re_xuehao_label
                .captures(html)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().trim().to_string())
        })
        .or_else(|| {
            re_delete_any
                .captures(html)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().trim().to_string())
        })
        .filter(|s| !s.is_empty())?;

    let display_name = re_name_text
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            re_name_value
                .captures(html)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| student_id.clone());

    Some((student_id, display_name))
}

impl HbutClient {
    /// 通过学习通账号管理页在线校验学习通登录态，并解析绑定的学号与姓名。
    pub async fn fetch_chaoxing_account_profile(
        &self,
    ) -> Result<UserInfo, Box<dyn std::error::Error + Send + Sync>> {
        let resp = self
            .client
            .get("https://passport2.chaoxing.com/mooc/accountManage")
            .header(
                "Accept",
                "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            )
            .header("Referer", "https://i.chaoxing.com/")
            .timeout(Duration::from_secs(10))
            .send()
            .await?;
        let status = resp.status();
        let final_url = resp.url().to_string();
        if final_url.contains("passport2.chaoxing.com/login")
            || final_url.contains("passport2.chaoxing.com/mlogin")
        {
            return Err("学习通会话已过期，请重新登录".into());
        }
        if !status.is_success() {
            return Err(format!("学习通账号信息请求失败: {}", status).into());
        }
        let html = resp.text().await?;
        if html.contains("fanyalogin") && html.contains("phoneLogin") {
            return Err("学习通会话已过期，请重新登录".into());
        }
        // 从响应体完全读入后开始计时，区分网络等待和本机解析；不记录页面内容或账号。
        let parse_start = Instant::now();
        let profile = parse_chaoxing_account_manage_html(&html);
        crate::runtime_log::log_with_details(
            "debug",
            "ChaoxingProfile",
            "解析学习通账号页",
            serde_json::json!({ "elapsed_us": parse_start.elapsed().as_micros() as u64 }),
        );
        let Some((student_id, display_name)) = profile else {
            return Err("学习通账号未绑定有效学号，请先在学习通中绑定学校学号".into());
        };
        Ok(UserInfo {
            student_id,
            student_name: display_name,
            ..Default::default()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_student_id_and_name_from_chaoxing_account_manage_html() {
        let html = r#"
            <span id="messageName" value="张三">张三</span>
            <p class="xuehao">学号/工号:2510239999</p>
            <a onclick="deleteAccount('25368','2510239999')">删除</a>
        "#;
        assert_eq!(
            parse_chaoxing_account_manage_html(html),
            Some(("2510239999".to_string(), "张三".to_string()))
        );

        let minimal = r#"<a onclick="deleteAccount('25368','251023999')">删除</a>"#;
        assert_eq!(
            parse_chaoxing_account_manage_html(minimal),
            Some(("251023999".to_string(), "251023999".to_string()))
        );

        let phone_only = r#"<p class="xuehao">学号/工号:13800138000</p>"#;
        assert_eq!(parse_chaoxing_account_manage_html(phone_only), None);

        // input 元素 value 不被后续兄弟 span 污染，且多单位绑定优先取湖工大 fid=25368
        let multi_org = r#"
            <input id="messageName" value="李四" /><span>修改</span>
            <p class="xuehao">学号/工号:1111111111</p>
            <a onclick="deleteAccount('10001','1111111111')">删除</a>
            <a onclick="deleteAccount('25368','2510238888')">删除</a>
        "#;
        assert_eq!(
            parse_chaoxing_account_manage_html(multi_org),
            Some(("2510238888".to_string(), "李四".to_string()))
        );
    }
}
