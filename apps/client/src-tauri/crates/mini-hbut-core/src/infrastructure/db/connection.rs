//! SQLite 连接管理。
//!
//! 负责：
//! - 解析数据库路径（调用方显式传参优先，仅逻辑默认库名回落到宿主注册路径）
//! - 打开连接并设置统一 PRAGMA（busy_timeout / WAL / synchronous）
//! - 提供公开的 `open_db_connection` 供 usage_stats 等模块复用
//! - 构造 rusqlite 错误（backup 目录/文件操作与 Busy 超时用）

use rusqlite::{Connection, Result};
use std::path::{Path, PathBuf};
use std::sync::RwLock;

/// 默认逻辑数据库文件名（用于识别宿主默认数据库占位符）。
pub const DEFAULT_DB_FILENAME: &str = "grades.db";

/// 宿主在最外层启动入口显式注册的默认数据库路径（替代进程全局环境变量劫持）。
static DEFAULT_DB_PATH: RwLock<Option<PathBuf>> = RwLock::new(None);

/// 注册宿主默认数据库路径（由应用最外层启动入口调用）。
///
/// 仅当调用方传入裸逻辑默认名 `grades.db` 时生效；显式传入具体路径时绝不被覆盖。
pub fn set_default_db_path<P: AsRef<Path>>(path: P) {
    let candidate = path.as_ref();
    if candidate.as_os_str().is_empty() {
        return;
    }
    let mut slot = DEFAULT_DB_PATH
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *slot = Some(candidate.to_path_buf());
}

/// 读取当前宿主已注册的默认数据库路径（未注册时返回 `None`）。
pub fn default_db_path() -> Option<PathBuf> {
    DEFAULT_DB_PATH
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

/// 解析数据库路径：
/// - 调用方显式传入具体路径（绝对路径、含目录段或非默认逻辑名）时严格原样返回，
///   不受 `HBUT_DB_PATH` 环境变量或宿主默认路径劫持；
/// - 仅当传入裸逻辑默认名 `grades.db` 时，若宿主已通过 `set_default_db_path` 注册默认路径则返回之。
pub fn resolve_db_path<P: AsRef<Path>>(path: P) -> PathBuf {
    let raw = path.as_ref();
    if raw == Path::new(DEFAULT_DB_FILENAME) {
        if let Some(configured) = default_db_path() {
            return configured;
        }
    }
    raw.to_path_buf()
}

/// 打开 SQLite 连接并应用统一 PRAGMA（5s busy 等待 + WAL + NORMAL）。
pub(crate) fn open_connection<P: AsRef<Path>>(path: P) -> Result<Connection> {
    let resolved = resolve_db_path(path);
    if let Some(parent) = resolved.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let conn = Connection::open(resolved)?;
    // 统一 5s busy 等待：并发写锁冲突时等待而非立即报错（#550）
    // 必须在切换 WAL 之前设置，切换 journal_mode 本身也可能需要短暂锁
    conn.execute_batch(
        "PRAGMA busy_timeout=5000;
         PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;",
    )?;
    Ok(conn)
}

/// 打开 SQLite 连接（供 usage_stats 等模块复用统一连接与 PRAGMA 配置）。
pub fn open_db_connection<P: AsRef<Path>>(path: P) -> Result<Connection> {
    open_connection(path)
}

/// 将 std::io::Error 包装为 rusqlite::Error（backup 目录/文件操作用）。
pub(crate) fn io_to_rusqlite_err(e: std::io::Error) -> rusqlite::Error {
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => rusqlite::ffi::ErrorCode::CannotOpen,
        std::io::ErrorKind::PermissionDenied => rusqlite::ffi::ErrorCode::PermissionDenied,
        _ => rusqlite::ffi::ErrorCode::SystemIoFailure,
    };
    let err = rusqlite::ffi::Error {
        code,
        extended_code: 0,
    };
    rusqlite::Error::SqliteFailure(err, Some(e.to_string()))
}

/// 构造 DatabaseBusy 类型的 rusqlite 错误（备份重试超时用）。
pub(crate) fn busy_timeout_error(message: &str) -> rusqlite::Error {
    let err = rusqlite::ffi::Error {
        code: rusqlite::ffi::ErrorCode::DatabaseBusy,
        extended_code: 0,
    };
    rusqlite::Error::SqliteFailure(err, Some(message.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn temp_db_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("mini_hbut_conn_{label}_{nanos}.db"))
    }

    #[test]
    fn busy_timeout_waits_for_locked_writer() {
        let path = temp_db_path("busy_wait");
        let _ = std::fs::remove_file(&path);
        super::super::migrations::init_db(&path).expect("init");
        let sid = "2510232003";
        let empty = String::new();
        super::super::repositories::session::save_user_session(
            &path,
            sid,
            "pre=1",
            &empty,
            "seed-token",
            None,
            None,
        )
        .expect("seed");

        // 连接 A：BEGIN IMMEDIATE 持写锁 ~1.2s 不提交
        let holder = open_connection(&path).unwrap();
        holder
            .execute_batch("BEGIN IMMEDIATE; UPDATE user_sessions SET cookies='locked=1' WHERE student_id='2510232003';")
            .expect("holder lock");

        // 连接 B：在另一线程写同一行，busy_timeout=5000 应等待而非立即报错
        let (tx, rx) = std::sync::mpsc::channel::<std::result::Result<(), String>>();
        let path_b = path.clone();
        let sid_b = sid.to_string();
        let writer = std::thread::spawn(move || {
            let result = open_connection(&path_b)
                .and_then(|conn| {
                    conn.execute(
                        "UPDATE user_sessions SET cookies='after=1' WHERE student_id=?1",
                        params![sid_b],
                    )
                    .map(|_| ())
                })
                .map_err(|e| e.to_string());
            tx.send(result).unwrap();
        });

        // 给 B 一点时间进入等待；随后释放写锁
        std::thread::sleep(Duration::from_millis(800));
        holder.execute_batch("COMMIT").expect("holder commit");
        writer.join().expect("writer panicked");

        let _result = rx
            .recv()
            .unwrap()
            .expect("writer must succeed after lock release");
        let session = super::super::repositories::session::get_user_session(&path, sid)
            .unwrap()
            .expect("session");
        assert_eq!(session.cookies, "after=1");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn busy_timeout_value_is_5000ms() {
        let path = temp_db_path("busy_value");
        let _ = std::fs::remove_file(&path);
        super::super::migrations::init_db(&path).expect("init");
        let conn = open_connection(&path).unwrap();
        let ms: i64 = conn
            .query_row("PRAGMA busy_timeout", [], |row| row.get(0))
            .unwrap();
        assert_eq!(ms, 5000);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn explicit_db_path_is_not_hijacked_by_env_or_default_registration() {
        use std::sync::Mutex;

        // 仅串行化本文件内涉及进程环境变量与宿主默认路径注册的回归测试
        static REGISTRY_TEST_LOCK: Mutex<()> = Mutex::new(());
        let _lock = REGISTRY_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        struct EnvAndDefaultGuard {
            prev_env: Option<std::ffi::OsString>,
            prev_default: Option<PathBuf>,
        }
        impl Drop for EnvAndDefaultGuard {
            fn drop(&mut self) {
                match &self.prev_env {
                    Some(val) => std::env::set_var("HBUT_DB_PATH", val),
                    None => std::env::remove_var("HBUT_DB_PATH"),
                }
                let mut slot = DEFAULT_DB_PATH
                    .write()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                *slot = self.prev_default.clone();
            }
        }

        let _guard = EnvAndDefaultGuard {
            prev_env: std::env::var_os("HBUT_DB_PATH"),
            prev_default: default_db_path(),
        };

        let root = std::env::temp_dir().join(format!(
            "mini_hbut_db_isolation_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = std::fs::create_dir_all(&root);

        let hijack_env_path = root.join("env_hijack.db");
        let host_default_path = root.join("host_default.db");
        let isolated_same_name = root.join("isolated_a").join(DEFAULT_DB_FILENAME);
        let isolated_custom = root.join("isolated_b").join("custom.db");

        // 外部 shell 设置了 HBUT_DB_PATH 且宿主注册了默认路径
        std::env::set_var("HBUT_DB_PATH", &hijack_env_path);
        set_default_db_path(&host_default_path);

        // 1. 裸默认逻辑名只应命中宿主显式注册路径，绝不被 HBUT_DB_PATH 覆盖
        assert_eq!(resolve_db_path(DEFAULT_DB_FILENAME), host_default_path);

        // 2. 显式传入的隔离路径（即使文件名为 grades.db）绝不被环境变量或宿主默认路径劫持
        assert_eq!(resolve_db_path(&isolated_same_name), isolated_same_name);
        assert_eq!(resolve_db_path(&isolated_custom), isolated_custom);

        super::super::migrations::init_db(&isolated_same_name).expect("init isolated same name");
        super::super::cache::save_cache(
            &isolated_same_name,
            "grades_cache",
            "isolation_key",
            &serde_json::json!({ "ok": true }),
        )
        .expect("save cache into isolated db");

        let loaded =
            super::super::cache::get_cache(&isolated_same_name, "grades_cache", "isolation_key")
                .expect("read cache from isolated db")
                .expect("cache row must exist");
        assert_eq!(loaded.0["ok"], serde_json::json!(true));
        assert!(isolated_same_name.exists(), "隔离库文件必须落盘在显式路径");
        assert!(
            !hijack_env_path.exists(),
            "HBUT_DB_PATH 环境变量路径绝不可被隐式创建或写入"
        );
        assert!(
            !host_default_path.exists(),
            "显式传入隔离路径时绝不可污染宿主默认库"
        );

        let _ = std::fs::remove_dir_all(&root);
    }
}
