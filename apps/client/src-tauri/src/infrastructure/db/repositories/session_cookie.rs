//! Read just the cookie needed to verify a saved login. Defer passwords and
//! electricity tokens until the school has confirmed the account.
use super::super::connection::open_connection;
use super::super::credential::reveal_session_secret;
use super::super::migrations::ensure_user_session_columns;
use rusqlite::{OptionalExtension, Result};
use std::path::Path;

pub(crate) fn stored_session_cookie(
    path: &Path,
    target: Option<&str>,
) -> Result<Option<(String, String)>> {
    let conn = open_connection(path)?;
    ensure_user_session_columns(&conn)?;
    // Only a caller with no account selected may consult the latest row.
    // In particular, a signed-out or missing account must never fall through.
    let row = conn
        .query_row(
            "SELECT student_id, cookies FROM user_sessions
         WHERE ?1 IS NULL OR student_id = ?1
         ORDER BY last_login DESC, rowid DESC LIMIT 1",
            [target.map(str::trim)],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    Ok(row.and_then(|(id, stored)| {
        if id.trim().is_empty() {
            return None;
        }
        let value = reveal_session_secret(&id, &stored, "cookies");
        (!value.trim().is_empty()).then_some((id, value))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn target_cookies_never_fall_back_to_another_account() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("scope.db");
        db::init_db(&path).unwrap();
        for (id, data) in [("fixture-a", "first"), ("fixture-b", "second")] {
            db::update_user_session_cookies_only(&path, id, data).unwrap();
        }
        let read = |sid| stored_session_cookie(&path, sid).unwrap();
        assert_eq!(read(None), Some(("fixture-b".into(), "second".into())));
        assert_eq!(
            read(Some(" fixture-a ")),
            Some(("fixture-a".into(), "first".into()))
        );
        assert!(read(Some("missing")).is_none());
        assert!(read(Some("")).is_none());
        db::clear_user_session_cookies(&path, "fixture-b").unwrap();
        assert!(read(Some("fixture-b")).is_none());
        assert!(read(None).is_none());
        assert!(read(Some("fixture-a")).is_some());
    }
}
