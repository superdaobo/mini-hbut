//! 学生评教。网络请求期间只持有本次登录的客户端快照。

use serde_json::{json, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::application::chaoxing::verify_session;
use crate::http_client::HbutClient;
use crate::modules::teaching_eval::{self, EvalError};

fn verify_owner(snapshot: &HbutClient, active: &HbutClient) -> Result<(), EvalError> {
    verify_session(snapshot, active).map_err(|_| EvalError::SessionChanged)?;
    teaching_eval::check_student(active, None).map_err(|_| EvalError::SessionChanged)
}

async fn read(state: &AppState, student_id: Option<&str>, eval_id: Option<&str>) -> Value {
    let snapshot = state.client.read().await.clone();
    let response = teaching_eval::query(&snapshot, student_id, eval_id).await;
    let response = match response {
        Ok(data) => verify_owner(&snapshot, &*state.client.read().await).map(|_| data),
        Err(error) => Err(error),
    };
    match response {
        Ok(data) => {
            let mut result = json!(data);
            result["success"] = json!(true);
            result["protocol_ready"] = json!(true);
            result
        }
        Err(error) => json!({"success": false, "error_code": error, "protocol_ready": false}),
    }
}

#[tauri::command]
pub(crate) async fn teaching_eval_list(
    state: State<'_, AppState>,
    student_id: Option<String>,
) -> Result<Value, String> {
    Ok(read(&state, student_id.as_deref(), None).await)
}

#[tauri::command]
pub(crate) async fn teaching_eval_form(
    state: State<'_, AppState>,
    student_id: Option<String>,
    eval_id: String,
) -> Result<Value, String> {
    Ok(read(&state, student_id.as_deref(), Some(&eval_id)).await)
}

// 旧客户端可能发送一键满分和跳过确认参数。保留命令兼容性，不接收、不转发答案。
#[tauri::command]
pub(crate) async fn teaching_eval_submit() -> Result<Value, String> {
    Ok(json!({
        "success": false,
        "error_code": "official_required",
        "message": "请在超星「学生评教」中填写并确认提交。"
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::auth::{IdentityRole, UserInfo};

    fn logged_in() -> HbutClient {
        let mut client = HbutClient::new_unhydrated().expect("init test client");
        client.is_logged_in = true;
        client.user_info = Some(UserInfo {
            student_id: "example".into(),
            ..Default::default()
        });
        client
    }

    #[test]
    fn a_new_login_even_for_the_same_account_invalidates_the_result() {
        let snapshot = logged_in();
        assert!(verify_owner(&snapshot, &snapshot.clone()).is_ok());
        assert_eq!(
            verify_owner(&snapshot, &logged_in()),
            Err(EvalError::SessionChanged)
        );
        let mut active = snapshot.clone();
        active.user_info.as_mut().unwrap().student_id = "other".into();
        assert!(verify_owner(&snapshot, &active).is_err());
        let mut active = snapshot.clone();
        active.is_logged_in = false;
        assert!(verify_owner(&snapshot, &active).is_err());
        let mut active = snapshot.clone();
        active.user_info.as_mut().unwrap().role = IdentityRole::Teacher;
        assert!(verify_owner(&snapshot, &active).is_err());
    }

    #[tokio::test]
    async fn legacy_submit_never_reports_success() {
        let result = teaching_eval_submit().await.unwrap();
        assert_eq!(result["success"], false);
        assert_eq!(result["error_code"], "official_required");
    }
}
