//! 一码通模块：token、官方页打开链接、电量趋势（智能水电）

mod electricity;
mod gateway;
mod room;
mod trends;

use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::application::{electricity::ElectricityReadService, ApplicationContext};
use crate::http_client::HbutClient;
use crate::modules::session_guard;
use crate::AppState;
pub use room::{
    apply_room_selection, build_selected_roomverify_candidates, swae_write_response_ok,
    RoomSelectionPlan,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const CODE_BASE: &str = "https://code.hbut.edu.cn";
const LIGHTAPP_REDIRECT: &str = "https://code.hbut.edu.cn/lightappService/host/docking/geteWayForV8?state=da0c4cbd3f224986a79c5fe376a05ed6";

#[derive(Debug, Serialize, Deserialize)]
pub struct OneCodeTokenResponse {
    pub success: bool,
    pub tid: String,
    pub result_data: serde_json::Value,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OneCodeAppOpenPrepareResponse {
    pub success: bool,
    pub open_url: String,
    pub pay_url: String,
    pub app_code: String,
    pub hint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tid: Option<String>,
}

pub async fn hbut_one_code_token_with_client(
    client_handle: &Arc<RwLock<HbutClient>>,
) -> Result<OneCodeTokenResponse, String> {
    let mut client = client_handle.write().await;
    let res = client
        .get_one_code_token()
        .await
        .map_err(|e| e.to_string())?;

    Ok(OneCodeTokenResponse {
        success: res
            .get("success")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        tid: res
            .get("tid")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        result_data: res.get("resultData").cloned().unwrap_or_else(|| json!({})),
    })
}

pub async fn hbut_one_code_token(state: &AppState) -> Result<OneCodeTokenResponse, String> {
    hbut_one_code_token_with_client(&state.client).await
}

fn urlencoding_lite(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() * 3);
    for b in raw.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 打开一码通官方应用入口。
///
/// 重要：不要同时声明 `app_code` 与 `appCode` 两个参数。
/// `rename_all = "camelCase"` 会把 `app_code` 映射为前端的 `appCode`；
/// 再声明同名 `appCode` 会导致 IPC 参数 schema 冲突，
/// 前端报：missing required key appCode。
pub async fn one_code_app_open_prepare_with_client(
    client_handle: &Arc<RwLock<HbutClient>>,
    app_code: Option<String>,
    app_name: Option<String>,
) -> Result<OneCodeAppOpenPrepareResponse, String> {
    let mut client = client_handle.write().await;
    let code = app_code.unwrap_or_default().trim().to_string();
    let display = app_name.unwrap_or_default().trim().to_string();

    if code.is_empty() {
        return Ok(OneCodeAppOpenPrepareResponse {
            success: false,
            open_url: String::new(),
            pay_url: String::new(),
            app_code: code,
            hint: String::new(),
            message: Some("缺少 appCode".into()),
            tid: None,
        });
    }

    // Only third-party apps consume an access token. Browser pages use a single-use ticket.
    let needs_browser_tid = !matches!(code.as_str(), "noQYzEiZ7L" | "jSJNLwI3bX");

    let mut browser_tid = String::new();
    for attempt in 0..2 {
        if !needs_browser_tid {
            break;
        }
        if let Ok(t) = client.mint_one_code_browser_tid().await {
            if !t.trim().is_empty() {
                browser_tid = t;
                break;
            }
        }
        if attempt == 0 {
            // 会话掉线：走一次完整 SSO/静默重登后再 mint
            let _ = session_guard::ensure_one_code_electricity(&mut client).await;
            let _ = client.get_one_code_token().await;
        }
    }

    if needs_browser_tid && browser_tid.is_empty() {
        return Ok(OneCodeAppOpenPrepareResponse {
            success: false,
            open_url: String::new(),
            pay_url: String::new(),
            app_code: code,
            hint: String::new(),
            message: Some("无法获取有效登录票，请重新登录门户后再试".to_string()),
            tid: None,
        });
    }

    let token = if needs_browser_tid {
        String::new()
    } else {
        session_guard::ensure_one_code_electricity(&mut client)
            .await
            .unwrap_or_default()
    };

    let name = if display.is_empty() {
        code.as_str()
    } else {
        display.as_str()
    };

    // 缴电费/网费：必须走 build_one_code_pay_open_url（与单测/MCP 官方 URL 形状一致）
    let (open_url, hint) = match code.as_str() {
        "electric" => (
            build_one_code_pay_open_url("electric", &browser_tid),
            "在官方页完成缴纳".to_string(),
        ),
        "broadband" => (
            build_one_code_pay_open_url("broadband", &browser_tid),
            "在官方页完成缴纳".to_string(),
        ),
        // 运动场馆（第三方 + accessToken，内网）
        "noQYzEiZ7L" => {
            let redirect = "http://172.16.54.20:9000/#/home";
            let encoded = urlencoding_lite(redirect);
            let mut url = format!("{CODE_BASE}/server/third/open?redirectUrl={encoded}");
            if !token.is_empty() {
                url.push_str(&format!("&accessToken={}", urlencoding_lite(&token)));
            }
            (url, "需校园网".to_string())
        }
        // 电量查询 / 智能水电
        "jSJNLwI3bX" => {
            let encoded = urlencoding_lite(LIGHTAPP_REDIRECT);
            let mut url = format!("{CODE_BASE}/server/third/open?redirectUrl={encoded}");
            if !token.is_empty() {
                url.push_str(&format!("&accessToken={}", urlencoding_lite(&token)));
            }
            (url, "官方电量查询".to_string())
        }
        _ => (
            build_one_code_pay_open_url("home", &browser_tid),
            format!("打开「{name}」"),
        ),
    };

    Ok(OneCodeAppOpenPrepareResponse {
        success: !open_url.is_empty(),
        pay_url: open_url.clone(),
        open_url,
        app_code: code,
        hint,
        message: None,
        tid: if browser_tid.is_empty() {
            None
        } else {
            Some(browser_tid)
        },
    })
}

pub async fn one_code_app_open_prepare(
    state: &AppState,
    app_code: Option<String>,
    app_name: Option<String>,
) -> Result<OneCodeAppOpenPrepareResponse, String> {
    one_code_app_open_prepare_with_client(&state.client, app_code, app_name).await
}

/// 显式数据库路径版宿舍电费趋势查询（供非 Tauri 分发器与隔离测试复用）。
#[allow(clippy::too_many_arguments)]
pub async fn electricity_usage_stats_at(
    client_handle: Arc<RwLock<HbutClient>>,
    db_path: &Path,
    room_path: Option<Vec<String>>,
    room_verify: Option<String>,
    room_verify_alt: Option<String>,
    room_label: Option<String>,
    student_id: Option<String>,
    update_binding: Option<bool>,
    local_snapshot: Option<bool>,
) -> Result<Value, String> {
    let service = ElectricityReadService::new(ApplicationContext::new(client_handle, db_path));
    let query = electricity::Query::selection(
        room_path,
        room_verify,
        room_verify_alt,
        room_label,
        update_binding.unwrap_or(false),
        local_snapshot.unwrap_or(false),
    )?;
    electricity::usage(&service, student_id.as_deref(), query).await
}

/// Explicit room changes may update the official binding. Restores and retries are read-only.
#[allow(clippy::too_many_arguments)]
pub async fn electricity_usage_stats(
    state: &AppState,
    room_path: Option<Vec<String>>,
    room_verify: Option<String>,
    // 双计费空调表 roomverify（可选）
    room_verify_alt: Option<String>,
    room_label: Option<String>,
    student_id: Option<String>,
    update_binding: Option<bool>,
    local_snapshot: Option<bool>,
) -> Result<Value, String> {
    electricity_usage_stats_at(
        state.client.clone(),
        Path::new(crate::DB_FILENAME),
        room_path,
        room_verify,
        room_verify_alt,
        room_label,
        student_id,
        update_binding,
        local_snapshot,
    )
    .await
}

/// 官方一码通 H5 打开 URL（与 one_code_app_open_prepare 一致，可单测）
pub fn build_one_code_pay_open_url(app_code: &str, tid: &str) -> String {
    let tid_q = if tid.trim().is_empty() {
        String::new()
    } else {
        urlencoding_lite(tid.trim())
    };
    let spa = |hash_path: &str| -> String {
        if tid_q.is_empty() {
            format!("{CODE_BASE}/#{hash_path}")
        } else {
            format!("{CODE_BASE}/?tid={tid_q}&orgId=2#{hash_path}")
        }
    };
    match app_code {
        "electric" => spa(
            "/pages_payment/electrictyFees/electrictyFees?navbarTitle=%E7%BC%B4%E7%94%B5%E8%B4%B9&type=electric",
        ),
        "broadband" => spa(
            "/pages_payment/networkFees/networkFees?navbarTitle=%E7%BC%B4%E7%BA%B3%E6%95%99%E8%82%B2%E7%BD%91%E7%BD%91%E8%B4%B9&type=broadband",
        ),
        _ => spa("/pages_home/home"),
    }
}

#[cfg(test)]
mod tests {
    use super::room::{extract_room_number, synthesize_roomverify_from_bound};
    use super::*;

    #[test]
    fn synthesize_roomverify_replaces_trailing_room_no() {
        assert_eq!(
            synthesize_roomverify_from_bound("101-7--254-101", "102").as_deref(),
            Some("101-7--254-102")
        );
        assert_eq!(
            synthesize_roomverify_from_bound("101-1--174-1101", "1102").as_deref(),
            Some("101-1--174-1102")
        );
        assert!(synthesize_roomverify_from_bound("", "102").is_none());
    }

    #[test]
    fn extract_room_number_from_label() {
        assert_eq!(extract_room_number("102房间", ""), "102");
        assert_eq!(extract_room_number("东苑7栋1层 1102", ""), "1102");
    }

    #[test]
    fn swae_bind_response_ok_on_ret_zero() {
        let ok = json!({"ret": 0, "msg": "成功"});
        assert!(swae_write_response_ok(&ok));
        assert!(swae_write_response_ok(&json!({"retcode": 0})));
        assert!(!swae_write_response_ok(&json!({"ret": 1, "msg": "fail"})));
    }

    #[test]
    fn build_selected_roomverify_candidates_rejects_an_unrelated_prior_floor() {
        let c = build_selected_roomverify_candidates("101-7--254-102", "101-7--254-101", "102房间");
        assert_eq!(c.first().map(|s| s.as_str()), Some("101-7--254-102"));
        // preferred already 102; synth from bound may equal preferred
        assert!(!c.is_empty());
        let c2 =
            build_selected_roomverify_candidates("SOMETHING-ELSE", "101-7--254-101", "102房间");
        assert!(c2.contains(&"SOMETHING-ELSE".to_string()));
        assert_eq!(c2, ["SOMETHING-ELSE"]);
        let same =
            build_selected_roomverify_candidates("101-7--254-alias", "101-7--254-101", "102房间");
        assert_eq!(same[1], "101-7--254-102");
    }

    #[test]
    fn build_pay_urls_include_tid_and_official_paths() {
        let tid = "TEST_TID_ABC";
        let elec = build_one_code_pay_open_url("electric", tid);
        assert!(elec.contains("tid=TEST_TID_ABC"));
        assert!(elec.contains("electrictyFees"));
        assert!(elec.contains("orgId=2"));
        let net = build_one_code_pay_open_url("broadband", tid);
        assert!(net.contains("networkFees"));
        assert!(net.contains("tid=TEST_TID_ABC"));
    }

    #[test]
    fn apply_room_selection_uses_recorded_setbindroom_ok_fixture() {
        // 录制 fixture（committed）：src-tauri/tests/fixtures/swae_setbindroom_ok.json
        // 证明 rebind 成功响应形状，而非多 cmd 猜测
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/swae_setbindroom_ok.json"
        ))
        .expect("committed setbindroom fixture must load");
        assert!(
            swae_write_response_ok(&fixture),
            "fixture must be recognized as bind OK"
        );
        let plan = apply_room_selection(
            "101-7--254-102",
            "102房间",
            "101-7--254-101",
            Some(&fixture),
        );
        assert!(plan.bound_updated, "OK fixture must flip bound_updated");
        assert_eq!(plan.effective_bound, "101-7--254-102");
        assert_eq!(
            plan.query_rooms.first().map(|s| s.as_str()),
            Some("101-7--254-102"),
            "query must prefer selected 102, not prior 101"
        );
        // 失败绑定：仍查所选候选，不把 query 偷偷换回 101
        let plan_fail = apply_room_selection(
            "101-7--254-102",
            "102房间",
            "101-7--254-101",
            Some(&json!({"ret": 1, "msg": "fail"})),
        );
        assert!(!plan_fail.bound_updated);
        assert_eq!(plan_fail.effective_bound, "101-7--254-101");
        assert!(plan_fail.query_rooms.iter().any(|r| r.ends_with("102")));
        // 无响应：不更新 bound，仍查 selected
        let plan_none = apply_room_selection("101-7--254-102", "102房间", "101-7--254-101", None);
        assert!(!plan_none.bound_updated);
        assert_eq!(plan_none.effective_bound, "101-7--254-101");
    }
}
