//! 本机日程。仅由宿主指定数据库和当前账号，外部调用者不能指定账号或触发刷新。
use super::{ensure_local_data_auth, no_local_data_error, not_logged_in_error, ok, HttpState};
use crate::db::agenda::{cached_agenda, Kind};
use crate::http_server::auth::local_data_error;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use chrono::Utc;
use serde_json::Value;
use std::sync::Arc;

mod proof;

pub(super) fn router() -> Router<HttpState> {
    Router::new()
        .route("/local/timetable", get(timetable))
        .route("/local/exams", get(exams))
}

type Error = (StatusCode, Json<Value>);
type Response = Result<axum::response::Response, Error>;

async fn timetable(State(state): State<HttpState>, headers: HeaderMap) -> Response {
    read(state, &headers, Kind::Timetable).await
}

async fn exams(State(state): State<HttpState>, headers: HeaderMap) -> Response {
    read(state, &headers, Kind::Exams).await
}

async fn read(state: HttpState, headers: &HeaderMap, kind: Kind) -> Response {
    let access = proof::Access::authorize(
        headers,
        state.local_agent_token.as_deref(),
        kind,
        Utc::now().timestamp(),
    )?;
    let (uid, role, session) = {
        let client = state.client.read().await;
        let user = client.user_info.as_ref().ok_or_else(not_logged_in_error)?;
        if user.student_id.trim().is_empty() {
            return Err(not_logged_in_error());
        }
        if matches!(kind, Kind::Exams) && user.role.is_teacher() {
            return Err(local_data_error(StatusCode::FORBIDDEN, "STUDENT_ONLY"));
        }
        (
            user.student_id.clone(),
            user.role,
            Arc::clone(&client.cookie_jar),
        )
    };

    // SQLite 等待不占用异步工作线程，也不阻塞退出和切换账号。
    let owner = uid.clone();
    let db = state
        .ports
        .paths
        .db_path()
        .map_err(|_| local_data_error(StatusCode::INTERNAL_SERVER_ERROR, "DB_READ_FAILED"))?;
    let result = crate::db::run_blocking(move || {
        let today = (Utc::now() + chrono::Duration::hours(8)).date_naive();
        cached_agenda(&db, &owner, kind, today)
    })
    .await;
    let active = state.client.read().await;
    if !Arc::ptr_eq(&session, &active.cookie_jar)
        || !active
            .user_info
            .as_ref()
            .is_some_and(|u| u.student_id == uid && u.role == role)
    {
        return Err(not_logged_in_error());
    }
    match result {
        Ok(Some(payload)) => access.respond(kind, payload),
        Ok(None) => Err(no_local_data_error()),
        Err(_) => Err(local_data_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "DB_READ_FAILED",
        )),
    }
}

#[cfg(test)]
mod tests;
