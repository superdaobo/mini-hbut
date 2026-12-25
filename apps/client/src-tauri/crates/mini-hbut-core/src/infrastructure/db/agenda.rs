//! 在同一个 SQLite 只读事务中选择课表或排考快照，不刷新教务数据。
use crate::semester_catalog::{
    semester_by_date, semester_from_index, semester_index, PRESTART_SWITCH_DAYS,
};
use chrono::{DateTime, NaiveDate};
use serde_json::{json, Value};
use std::path::Path;

#[cfg(test)]
mod tests;

#[derive(Clone, Copy)]
pub enum Kind {
    Timetable,
    Exams,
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

fn calendar_bounds(meta: &Value) -> Option<(NaiveDate, NaiveDate)> {
    let start = meta["start_date"].as_str()?.parse::<NaiveDate>().ok()?;
    let end = match meta["end_date"].as_str() {
        Some(text) if !text.is_empty() => text.parse::<NaiveDate>().ok()?,
        _ => {
            let weeks = meta["total_weeks"]
                .as_u64()
                .or_else(|| meta["total_weeks"].as_str()?.parse().ok())
                .filter(|n| (1..=53).contains(n))?;
            start.checked_add_days(chrono::Days::new(weeks * 7 - 1))?
        }
    };
    (start <= end).then_some((start, end))
}

/// 指定学期刷新只写入 uid:semester。只查同一账号的相邻三学期，不扫描其他账号。
/// 先选实际在读的学期，放假时再按在线课表相同的提前切换窗口选择下一学期。
fn calendar_term(
    db: &rusqlite::Connection,
    uid: &str,
    today: NaiveDate,
    expected: &str,
    base: Option<&Snapshot>,
) -> rusqlite::Result<Option<String>> {
    let Some(index) = semester_index(expected) else {
        return Ok(None);
    };
    let mut active = Vec::new();
    let mut upcoming = Vec::new();
    for offset in [0, -1, 1] {
        let term = semester_from_index(index + offset);
        let specific = match snapshot(db, "schedule_cache", &format!("{uid}:{term}")) {
            // 校历仅用于选择候选学期，破损的相邻课表不能阻断独立排考读取。
            Err(rusqlite::Error::FromSqlConversionFailure(..)) => None,
            other => other?,
        };
        let dates = base
            .into_iter()
            .chain(specific.as_ref())
            .filter(|s| s.payload["meta"]["semester"] == term)
            .filter_map(|s| Some((s.synced, calendar_bounds(&s.payload["meta"])?)))
            .max_by_key(|(synced, _)| *synced);
        let Some((_, (start, end))) = dates else {
            continue;
        };
        if (start..=end).contains(&today) {
            active.push((term == expected, start, term));
        } else if (1..=PRESTART_SWITCH_DAYS).contains(&(start - today).num_days()) {
            upcoming.push((start, term));
        }
    }
    Ok(active
        .into_iter()
        .max()
        .map(|(_, _, term)| term)
        .or_else(|| upcoming.into_iter().min().map(|(_, term)| term)))
}

/// 读取宿主已验证的当前账号的日程，账号和数据库路径均由调用方提供。
pub fn cached_agenda(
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
    let hint = meta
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
        .map(str::to_owned);
    let term = calendar_term(db, uid, today, &expected, base.as_ref())?
        .or(hint)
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
