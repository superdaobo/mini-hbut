//! 本机日程。只读取登录账号的教务快照，外部调用者不能指定账号或触发刷新。
use super::{ensure_local_data_auth, no_local_data_error, not_logged_in_error, ok, HttpState};
use crate::http_client::HbutClient;
use crate::http_server::auth::local_data_error;
use crate::semester_catalog::{semester_by_date, semester_index};
use axum::extract::{FromRef, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::RwLock;

mod proof;

#[derive(Clone)]
pub(super) struct AgendaState {
    client: Arc<RwLock<HbutClient>>,
    token: Option<Arc<str>>,
    db: PathBuf,
}

impl FromRef<HttpState> for AgendaState {
    fn from_ref(state: &HttpState) -> Self {
        Self {
            client: Arc::clone(&state.client),
            token: state.local_agent_token.clone(),
            db: PathBuf::from(crate::DB_FILENAME),
        }
    }
}

pub(super) fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    AgendaState: FromRef<S>,
{
    Router::new()
        .route("/local/timetable", get(timetable))
        .route("/local/exams", get(exams))
}

#[derive(Clone, Copy)]
enum Kind {
    Timetable,
    Exams,
}

type Error = (StatusCode, Json<Value>);
type Response = Result<axum::response::Response, Error>;

async fn timetable(State(state): State<AgendaState>, headers: HeaderMap) -> Response {
    state.read(&headers, Kind::Timetable).await
}

async fn exams(State(state): State<AgendaState>, headers: HeaderMap) -> Response {
    state.read(&headers, Kind::Exams).await
}

impl AgendaState {
    async fn read(self, headers: &HeaderMap, kind: Kind) -> Response {
        let access =
            proof::Access::authorize(headers, self.token.as_deref(), kind, Utc::now().timestamp())?;
        let (uid, role, session) = {
            let client = self.client.read().await;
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
        let db = self.db;
        let result = crate::db::run_blocking(move || {
            let today = (Utc::now() + chrono::Duration::hours(8)).date_naive();
            cached_agenda(&db, &owner, kind, today)
        })
        .await;
        let active = self.client.read().await;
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
}

struct Snapshot {
    payload: Value,
    synced: DateTime<chrono::FixedOffset>,
}

fn invalid_snapshot() -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        0,
        rusqlite::types::Type::Text,
        std::io::Error::new(std::io::ErrorKind::InvalidData, "日程快照无效").into(),
    )
}

fn snapshot(
    db: &rusqlite::Connection,
    table: &str,
    key: &str,
) -> rusqlite::Result<Option<Snapshot>> {
    let Some((payload, saved)) = crate::db::cache::get_cache_on(db, table, key)? else {
        return Ok(None);
    };
    if payload["success"] != true || !payload["data"].is_array() {
        return Err(invalid_snapshot());
    }
    let synced = payload["sync_time"]
        .as_str()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .or_else(|| DateTime::parse_from_rfc3339(&saved).ok())
        .ok_or_else(invalid_snapshot)?;
    Ok(Some(Snapshot { payload, synced }))
}

fn cached_agenda(
    db: &Path,
    uid: &str,
    kind: Kind,
    today: NaiveDate,
) -> rusqlite::Result<Option<Value>> {
    // 不创建文件、不改日志模式。两次读取之间即使 App 刚好刷新，也只比较同一版本的缓存。
    let mut conn = rusqlite::Connection::open_with_flags(
        crate::db::connection::resolve_db_path(db),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    conn.busy_timeout(std::time::Duration::from_secs(1))?;
    let db = &conn.transaction()?;
    let base = match snapshot(db, "schedule_cache", uid) {
        // 查询考试只需要课表中的学期提示，不应因单条课表损坏失去独立的排考数据。
        Err(rusqlite::Error::FromSqlConversionFailure(..)) if matches!(kind, Kind::Exams) => None,
        other => other?,
    };
    let meta = base.as_ref().map(|s| &s.payload["meta"]);
    let expected = semester_by_date(today);
    let term = meta
        .filter(|m| {
            // 开学前允许新学期提前发布。日期已跨学期时，过期的默认键不能遮住新学期。
            let end = m["end_date"]
                .as_str()
                .and_then(|s| s.parse::<NaiveDate>().ok());
            end.map_or_else(
                || m["semester"].as_str().and_then(semester_index) >= semester_index(&expected),
                |end| today <= end,
            )
        })
        .and_then(|m| m["semester"].as_str())
        .filter(|term| semester_index(term).is_some())
        .map(str::to_owned)
        .unwrap_or(expected);

    match kind {
        Kind::Timetable => {
            // 打开指定学期时仅更新带学期的键。保留既有 /local/timetable 返回结构。
            let specific = snapshot(db, "schedule_cache", &format!("{uid}:{term}"))?
                .filter(|s| s.payload["meta"]["semester"] == term);
            let base = base.filter(|s| specific.is_none() || s.payload["meta"]["semester"] == term);
            Ok(base
                .into_iter()
                .chain(specific)
                .max_by_key(|s| s.synced)
                .map(|mut s| {
                    s.payload["student_id"] = json!(uid);
                    s.payload["sync_time"] = json!(s.synced.to_rfc3339());
                    s.payload
                }))
        }
        Kind::Exams => {
            let current = snapshot(db, "exams_cache", &format!("{uid}:current"))?;
            let specific = snapshot(db, "exams_cache", &format!("{uid}:{term}"))?;
            let current = if current.is_none() && specific.is_none() {
                // 与 AcademicReadService 一致，仅在两种新键均未命中时兼容旧版空学期键。
                snapshot(db, "exams_cache", &format!("{uid}:"))?
            } else {
                current
            };
            // 空数组也是有效快照。后台的 current 键没有明确学期，不能替它编造学期。
            let latest = current
                .into_iter()
                .map(|s| (s, None))
                .chain(specific.map(|s| (s, Some(term))))
                .max_by_key(|(s, _)| s.synced);
            let Some((snapshot, semester)) = latest else {
                return Ok(None);
            };
            let rows = snapshot.payload["data"]
                .as_array()
                .ok_or_else(invalid_snapshot)?;
            // 单独列出允许给本地工具的字段，避免座位号及后续新增的私有字段外泄。
            let exams: Vec<_> = rows
                .iter()
                .map(|row| {
                    json!({
                        "course_name": row["course_name"].as_str(),
                        "date": row["date"].as_str(),
                        "start_time": row["start_time"].as_str(),
                        "end_time": row["end_time"].as_str(),
                        "location": row["location"].as_str(),
                    })
                })
                .collect();
            Ok(Some(json!({
                "success": true, "data": exams, "meta": { "semester": semester },
                "sync_time": snapshot.synced.to_rfc3339(),
                "offline": snapshot.payload["offline"].as_bool().unwrap_or(false),
            })))
        }
    }
}

#[cfg(test)]
mod tests;
