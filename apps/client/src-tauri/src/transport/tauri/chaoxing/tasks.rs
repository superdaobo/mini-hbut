//! 学习通待办和学习记录。长耗时请求不持有应用级会话锁。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::app_state::AppState;
use crate::http_client::HbutClient;
use crate::modules::online_learning::{
    chaoxing_study,
    chaoxing_tasks::{TaskBatch, TaskView},
    chaoxing_work,
};

// ────────────────────────────────────────────────────────────
// P4-B（#1343）：作业 / 考试「只查不做」清单
// ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChaoxingTasksRequest {
    #[serde(default, alias = "studentId")]
    pub student_id: Option<String>,
    /// 学期筛选（如 `2026-2027-1`）；缺省 = 全部课程
    #[serde(default)]
    pub semester: Option<String>,
    /// 忽略待办快照，重新聚合一次
    #[serde(default)]
    pub force: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChaoxingResolveTaskRequest {
    #[serde(default, alias = "studentId")]
    pub student_id: Option<String>,
    #[serde(alias = "courseId")]
    pub course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    pub clazz_id: String,
    #[serde(default)]
    pub cpi: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub semester: String,
    #[serde(alias = "taskId")]
    pub task_id: String,
    /// work / exam
    #[serde(alias = "eventType")]
    pub event_type: String,
}

fn verify_session(snapshot: &HbutClient, active: &HbutClient) -> Result<(), String> {
    if snapshot.active_account_id() != active.active_account_id()
        || !std::sync::Arc::ptr_eq(&snapshot.cookie_jar, &active.cookie_jar)
    {
        return Err("学习通会话已变更，请刷新后重试".into());
    }
    Ok(())
}

async fn read_snapshot(state: &AppState, requested: Option<&str>) -> Result<HbutClient, String> {
    let client = state.client.read().await;
    super::validate_chaoxing_account(&client, requested)?;
    Ok(client.clone())
}

async fn task_list(
    state: &AppState,
    req: ChaoxingTasksRequest,
    view: TaskView,
) -> Result<Value, String> {
    let semester = req.semester.as_deref();
    // 课程列表可能需要恢复 SSO。只在这个阶段持写锁，逐课取数使用同一会话的快照。
    let (courses, snapshot) = {
        let mut client = state.client.write().await;
        super::validate_chaoxing_account(&client, req.student_id.as_deref())?;
        let prepared = chaoxing_work::prepare_task_courses(&mut client, semester)
            .await
            .map_err(|e| e.to_string())?;
        super::validate_chaoxing_account(&prepared.1, req.student_id.as_deref())?;
        prepared
    };
    let batch = TaskBatch::load(&snapshot, &courses, req.force.unwrap_or(false))
        .await
        .map_err(|e| e.to_string())?;
    {
        let active = state.client.read().await;
        verify_session(&snapshot, &active)?;
        let owner = super::validate_chaoxing_account(&active, req.student_id.as_deref())?;
        batch.persist(owner);
    }
    Ok(batch.into_response(view, semester))
}

#[tauri::command]
pub(crate) async fn chaoxing_fetch_tasks_all_courses(
    state: State<'_, AppState>,
    req: ChaoxingTasksRequest,
) -> Result<Value, String> {
    task_list(&state, req, TaskView::Both).await
}

#[tauri::command]
pub(crate) async fn chaoxing_fetch_works_all_courses(
    state: State<'_, AppState>,
    req: ChaoxingTasksRequest,
) -> Result<Value, String> {
    task_list(&state, req, TaskView::Works).await
}

#[tauri::command]
pub(crate) async fn chaoxing_fetch_exams_all_courses(
    state: State<'_, AppState>,
    req: ChaoxingTasksRequest,
) -> Result<Value, String> {
    task_list(&state, req, TaskView::Exams).await
}

/// 点击「打开学习通」时**实时**取任务直达链接（enc 票据会过期，不能缓存）。
#[tauri::command]
pub(crate) async fn chaoxing_resolve_task_url(
    state: State<'_, AppState>,
    req: ChaoxingResolveTaskRequest,
) -> Result<serde_json::Value, String> {
    let client = read_snapshot(&state, req.student_id.as_deref()).await?;
    let course = chaoxing_work::CourseRef {
        course_id: req.course_id,
        clazz_id: req.clazz_id,
        cpi: req.cpi,
        name: req.name,
        semester: req.semester,
    };
    let result =
        chaoxing_work::resolve_course_task(&client, &course, &req.task_id, &req.event_type).await;
    verify_session(&client, &*state.client.read().await)?;
    match result {
        Ok(Some(item)) => Ok(serde_json::json!({
            "success": true,
            "url": item.url,
            "name": item.name,
            "deadline_text": item.deadline_text,
        })),
        Ok(None) => Ok(serde_json::json!({
            "success": false,
            "url": "",
            "message": "任务已不在待办列表中（可能已完成或已过期）",
        })),
        Err(e) => Err(e.to_string()),
    }
}

// ────────────────────────────────────────────────────────────
// P4-C（#1344）：学习记录（stat2 学情统计，6 Tab / 16 维度）
// ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChaoxingStudyRecordRequest {
    #[serde(default, alias = "studentId")]
    pub student_id: Option<String>,
    #[serde(alias = "courseId")]
    pub course_id: String,
    #[serde(alias = "clazzId", alias = "classId")]
    pub clazz_id: String,
    #[serde(default)]
    pub cpi: String,
    /// 要取的维度（白名单校验）；缺省 = 概览那一组
    #[serde(default)]
    pub dimensions: Vec<String>,
    /// 忽略 5 分钟缓存
    #[serde(default)]
    pub force: Option<bool>,
}

/// 学习记录取数：一个命令带 `dimensions` 参数，避免注册 16 个命令。
#[tauri::command]
pub(crate) async fn chaoxing_fetch_study_record(
    state: State<'_, AppState>,
    req: ChaoxingStudyRecordRequest,
) -> Result<serde_json::Value, String> {
    let client = read_snapshot(&state, req.student_id.as_deref()).await?;
    let result = chaoxing_study::chaoxing_fetch_study_record(
        &client,
        &req.course_id,
        &req.clazz_id,
        &req.cpi,
        &req.dimensions,
        req.force.unwrap_or(false),
    )
    .await
    .map_err(|e| e.to_string());
    verify_session(&client, &*state.client.read().await)?;
    result
}

#[cfg(test)]
mod tests {
    use super::super::validate_chaoxing_account;
    use super::*;

    #[test]
    fn a_response_requires_the_same_account_and_live_cookie_jar() {
        let mut client = HbutClient::new().unwrap();
        assert!(validate_chaoxing_account(&client, Some("first")).is_err());
        client.last_username = Some("first".into());
        assert_eq!(validate_chaoxing_account(&client, None).unwrap(), "first");
        assert!(validate_chaoxing_account(&client, Some("second")).is_err());
        let snapshot = client.clone();
        assert!(verify_session(&snapshot, &client).is_ok());
        client.last_username = Some("second".into());
        assert!(verify_session(&snapshot, &client).is_err());
        let mut next_login = HbutClient::new().unwrap();
        next_login.last_username = Some("first".into());
        assert!(verify_session(&snapshot, &next_login).is_err());
    }
}
