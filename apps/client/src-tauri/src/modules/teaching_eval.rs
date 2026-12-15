//! 学生评教（#439）。只读取「我评价的」及其课程进度，填写和提交在超星官方页面完成。
//! 参见 docs/protocol/teaching-eval.md。

mod http;
#[cfg(test)]
mod tests;

use crate::http_client::HbutClient;
use serde::{Deserialize, Serialize, Serializer};
use std::time::Duration;

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum EvalError {
    NeedLogin,
    Denied,
    SessionChanged,
    Unavailable,
    InvalidResponse,
    NotFound,
}

pub(crate) fn check_student(client: &HbutClient, requested: Option<&str>) -> Result<(), EvalError> {
    let user = client.user_info.as_ref().ok_or(EvalError::NeedLogin)?;
    let account = user.student_id.trim();
    if !client.is_logged_in || account.is_empty() {
        return Err(EvalError::NeedLogin);
    }
    if user.role.is_teacher() {
        return Err(EvalError::Denied);
    }
    if requested.is_some_and(|id| id.trim() != account) {
        return Err(EvalError::SessionChanged);
    }
    Ok(())
}

// 问卷编号在 JavaScript 中保留为字符串，避免超过 Number 安全整数范围。
fn serialize_id<S: Serializer>(id: &u64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_str(id)
}

// 只反序列化界面所需字段。问卷开放状态与个人完成状态是两个独立维度。
#[derive(Deserialize, Serialize)]
#[serde(rename_all(deserialize = "camelCase"))]
struct Survey {
    #[serde(
        rename(deserialize = "questionnaireId"),
        serialize_with = "serialize_id"
    )]
    id: u64,
    title: String,
    questionnaire_type: Option<i32>,
    evaluate_obj_type: Option<i32>,
    already_type: Option<i32>,
    granter_type: Option<i32>,
    questionnaire_status: Option<i32>,
    is_stop_send: Option<i32>,
    has_finished: Option<i32>,
    submit_count: Option<u32>,
    total_grant_count: Option<u32>,
    start_time: Option<String>,
    end_time: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all(deserialize = "camelCase"))]
struct Subject {
    course_name: Option<String>,
    already_name: Option<String>,
    teacher_name: Option<String>,
    is_audit: Option<i32>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all(deserialize = "camelCase"))]
struct Target {
    #[serde(skip_serializing)]
    grant_id: u64,
    submit_status: Option<i32>,
    already_object: Option<Subject>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(serialize_with = "serialize_id")]
    eval_id: u64,
    targets: Vec<Target>,
}

#[derive(Serialize)]
pub(crate) struct EvaluationData {
    items: Vec<Survey>,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<Detail>,
}

fn survey_id(input: &str) -> Result<u64, EvalError> {
    let id = input.parse::<u64>().map_err(|_| EvalError::NotFound)?;
    if id == 0 || input != id.to_string() {
        return Err(EvalError::NotFound);
    }
    Ok(id)
}

impl http::Api<'_> {
    async fn query(&self, selected: Option<u64>) -> Result<EvaluationData, EvalError> {
        let items = self.read_all(None, |item: &Survey| item.id).await?;
        if items.iter().any(|item| item.title.trim().is_empty()) {
            return Err(EvalError::InvalidResponse);
        }
        // 只查询当前会话“我评价的”中存在的问卷。同步带回新列表，从官网返回后无需单独刷新列表。
        let detail = if let Some(eval_id) = selected {
            if !items.iter().any(|item| item.id == eval_id) {
                return Err(EvalError::NotFound);
            }
            let targets = self
                .read_all(Some(eval_id), |item: &Target| item.grant_id)
                .await?;
            Some(Detail { eval_id, targets })
        } else {
            None
        };
        Ok(EvaluationData { items, detail })
    }
}

pub(crate) async fn query(
    client: &HbutClient,
    requested: Option<&str>,
    eval_id: Option<&str>,
) -> Result<EvaluationData, EvalError> {
    check_student(client, requested)?;
    let selected = eval_id.map(survey_id).transpose()?;
    let api = http::Api::new(client)?;
    tokio::time::timeout(Duration::from_secs(20), api.query(selected))
        .await
        .map_err(|_| EvalError::Unavailable)?
}
