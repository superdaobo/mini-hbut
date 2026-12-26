//! 学习通主站账号管理页（`https://passport2.chaoxing.com/mooc/accountManage`）在线身份校验与学号/姓名提取。
//!
//! 当学校超星教务入口（`hbut.jw.chaoxing.com/admin/login2`）维护、502 或超时时，
//! 通过学习通主站直接读取已绑定学号与姓名，支撑学习通登录、保活与会话恢复。

use super::*;
use std::sync::OnceLock;
use std::time::Duration;

/// 从 `https://passport2.chaoxing.com/mooc/accountManage` 页面中提取学号与姓名。
pub(crate) fn parse_chaoxing_account_manage_html(html: &str) -> Option<(String, String)> {
    static RE_NAME_TEXT: OnceLock<regex::Regex> = OnceLock::new();
    static RE_NAME_VALUE: OnceLock<regex::Regex> = OnceLock::new();
    static RE_XUEHAO_LABEL: OnceLock<regex::Regex> = OnceLock::new();
    static RE_DELETE_ACCOUNT: OnceLock<regex::Regex> = OnceLock::new();

    let re_name_text = RE_NAME_TEXT.get_or_init(|| {
        regex::Regex::new(r#"(?is)id\s*=\s*["']messageName["'][^>]*>([^<]+)<"#)
            .expect("regex messageName text")
    });
    let re_name_value = RE_NAME_VALUE.get_or_init(|| {
        regex::Regex::new(r#"(?is)id\s*=\s*["']messageName["'][^>]*value\s*=\s*["']([^"']+)["']"#)
            .expect("regex messageName value")
    });
    let re_xuehao_label = RE_XUEHAO_LABEL.get_or_init(|| {
        regex::Regex::new(r#"(?i)学号/工号\s*[:：]\s*(\d{9,10})\b"#).expect("regex xuehao label")
    });
    let re_delete_account = RE_DELETE_ACCOUNT.get_or_init(|| {
        regex::Regex::new(r#"deleteAccount\(\s*['"]\d+['"]\s*,\s*['"](\d{9,10})['"]\s*\)"#)
            .expect("regex deleteAccount")
    });

    let student_id = re_xuehao_label
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .or_else(|| {
            re_delete_account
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
        let Some((student_id, display_name)) = parse_chaoxing_account_manage_html(&html) else {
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
    }
}
