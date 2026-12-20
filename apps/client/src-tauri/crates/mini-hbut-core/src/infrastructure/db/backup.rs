//! 数据库备份与恢复。
//!
//! 设计约束（#550）：
//! - 备份是显式操作（函数或 tauri command），绝不自动恢复、绝不覆盖正式库；
//! - 备份只写入指定的 backup 子目录，文件名带 时间戳(毫秒)+pid+进程内原子序号，
//!   同秒/同毫秒连续或并发备份时也保证唯一；
//! - 先写临时文件，完成后 integrity_check 通过再提交，保证任一时刻磁盘上
//!   只有完整备份（原子命名）；任何失败都清理临时文件，不残留 .tmp；
//! - 备份内容包含用户会话 cookies/令牌与本地缓存数据，属于敏感文件，用户须
//!   妥善保护（详见 docs/architecture/phase3-convergence.md）；
//! - 有限保留：只保留最近 `keep` 份（clamp 到 1..=BACKUP_KEEP_MAX），超出部分
//!   按文件名（时间戳前缀）删除最旧的；
//! - 加密备份（`backup_database_encrypted`）只把密文写入目标目录，明文 SQLite 快照仅保留于内存。

use chrono::Local;
use rusqlite::{Connection, Result};
use std::path::{Path, PathBuf};

use super::connection::{busy_timeout_error, io_to_rusqlite_err, resolve_db_path};

/// 默认备份保留份数。
pub const BACKUP_KEEP_DEFAULT: usize = 5;

/// 备份保留份数上限：防止误传超大 `keep` 导致磁盘被历史备份占满。
pub const BACKUP_KEEP_MAX: usize = 30;

/// 备份结果报告。
#[derive(Debug, Clone, serde::Serialize)]
pub struct BackupReport {
    /// 新生成的备份文件绝对路径。
    pub backup_path: PathBuf,
    /// 本次删除的旧备份文件（保留策略触发时非空）。
    pub pruned: Vec<PathBuf>,
    /// 执行后 backup 目录中剩余的备份份数。
    pub kept: usize,
    /// 实际生效的保留策略（`keep` 已 clamp 到 1..=BACKUP_KEEP_MAX）。
    pub keep_policy: usize,
}

// 历史备份名由 {stem}-{yyyyMMdd-HHmmss.fff}-{pid}-{seq}.{ext} 组成。
// 删除时必须验证整个后缀，避免误删同名前缀的其他库、手工副本和符号链接。
fn matches_backup_name(name: &str, stem: &str, extension: &str) -> bool {
    let Some(suffix) = name
        .strip_prefix(stem)
        .and_then(|s| s.strip_prefix('-'))
        .and_then(|s| s.strip_suffix(extension))
        .and_then(|s| s.strip_suffix('.'))
    else {
        return false;
    };
    let mut parts = suffix.rsplitn(3, '-');
    let (Some(seq), Some(pid), Some(time)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    seq.len() >= 4
        && seq.bytes().all(|c| c.is_ascii_digit())
        && seq.parse::<usize>().is_ok()
        && pid.bytes().all(|c| c.is_ascii_digit())
        && pid.parse::<u32>().is_ok()
        && time.len() == 19
        && chrono::NaiveDateTime::parse_from_str(time, "%Y%m%d-%H%M%S%.3f").is_ok()
}

fn matching_backups(dir: &Path, stem: &str, extension: &str) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(io_to_rusqlite_err)? {
        let entry = entry.map_err(io_to_rusqlite_err)?;
        if !entry
            .file_name()
            .to_str()
            .is_some_and(|name| matches_backup_name(name, stem, extension))
        {
            continue;
        }
        match entry.file_type() {
            Ok(kind) if kind.is_file() => paths.push(entry.path()),
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(io_to_rusqlite_err(error))
            }
            _ => {}
        }
    }
    paths.sort_unstable();
    Ok(paths)
}

fn prune_backups(
    dir: &Path,
    stem: &str,
    extension: &str,
    keep: usize,
) -> Result<(Vec<PathBuf>, usize)> {
    // 只串行化最终的列举和清理，不阻塞其他 SQLite 快照生成。
    static PRUNE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = PRUNE_LOCK.lock().unwrap_or_else(|err| err.into_inner());
    let paths = matching_backups(dir, stem, extension)?;
    let kept = paths.len().min(keep);
    let count = paths.len() - kept;
    let mut pruned = Vec::with_capacity(count);
    for old in paths.into_iter().take(count) {
        match std::fs::remove_file(&old) {
            Ok(()) => pruned.push(old),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(io_to_rusqlite_err(error)),
        }
    }
    Ok((pruned, kept))
}

// SQLite 可能在校验时创建同名前缀的 WAL/SHM。每次操作独占短目录，
// 失败或完成后由临时目录统一回收，绝不删除目录中已存在的用户文件。
fn scratch_directory(parent: &Path) -> Result<tempfile::TempDir> {
    tempfile::Builder::new()
        .prefix(".bk-")
        .tempdir_in(parent)
        .map_err(io_to_rusqlite_err)
}

fn pending_file(dir: &Path, bytes: &[u8]) -> Result<tempfile::TempPath> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(io_to_rusqlite_err)?;
    file.write_all(bytes).map_err(io_to_rusqlite_err)?;
    if !bytes.is_empty() {
        file.as_file().sync_all().map_err(io_to_rusqlite_err)?;
    }
    Ok(file.into_temp_path())
}

fn publish_file(temp: tempfile::TempPath, destination: &Path) -> Result<()> {
    temp.persist_noclobber(destination)
        .map_err(|error| io_to_rusqlite_err(error.error))
}

/// 备份数据库到 `backup_dir`（显式调用，不自动执行）。
///
/// - 使用 SQLite 在线备份 API，源库无需关闭，可安全备份 WAL 模式库；
/// - 备份文件名 `{db_stem}-{yyyyMMdd-HHmmss.fff}-{pid}-{seq}.db`，先写独占临时文件，
///   完整性校验通过后再发布（不覆盖已有路径），失败清理临时文件；
/// - `Busy/Locked` 时 sleep 有限重试（上限 20 次 × 50ms），绝不 busy-spin；
/// - 保留最近 `keep` 份（clamp 到 1..=[`BACKUP_KEEP_MAX`]），多余旧备份被清理。
pub fn backup_database<P: AsRef<Path>, Q: AsRef<Path>>(
    db_path: P,
    backup_dir: Q,
    keep: usize,
) -> Result<BackupReport> {
    use rusqlite::backup::{Backup, StepResult};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    /// Busy/Locked 的最大重试次数（每次 sleep 50ms，约 1s 上限；SQLite 层另有
    /// busy_timeout 5s 等待，二者共同避免无限自旋）。
    const BACKUP_BUSY_MAX_ATTEMPTS: u32 = 20;

    let src_path = resolve_db_path(db_path);
    let keep = keep.clamp(1, BACKUP_KEEP_MAX);
    let dir = backup_dir.as_ref().to_path_buf();
    std::fs::create_dir_all(&dir).map_err(io_to_rusqlite_err)?;

    let stem = src_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "db".to_string());
    // 时间戳（毫秒精度）+ pid + 进程内原子序号：同秒/同毫秒连续或并发备份也唯一
    static BACKUP_SEQ: AtomicUsize = AtomicUsize::new(0);
    let ts = Local::now().format("%Y%m%d-%H%M%S%.3f").to_string();
    let seq = BACKUP_SEQ.fetch_add(1, Ordering::Relaxed);
    let final_name = format!("{stem}-{ts}-{pid}-{seq:04}.db", pid = std::process::id());
    let final_path = dir.join(&final_name);
    let scratch = scratch_directory(&dir)?;
    let tmp_path = pending_file(scratch.path(), &[])?;
    {
        // 源连接：只读打开，避免备份过程中被误写
        let src =
            Connection::open_with_flags(&src_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let mut dst = Connection::open(&tmp_path)?;
        // 目标连接同样设置 busy_timeout：备份 API 目标写锁冲突时在 SQLite 层等待
        dst.busy_timeout(Duration::from_millis(5000))?;
        let backup = Backup::new(&src, &mut dst)?;
        let mut busy_attempts = 0u32;
        loop {
            match backup.step(100) {
                Ok(StepResult::Done) => break,
                Ok(StepResult::Busy | StepResult::Locked) => {
                    busy_attempts += 1;
                    if busy_attempts >= BACKUP_BUSY_MAX_ATTEMPTS {
                        return Err(busy_timeout_error("backup 持续 Busy/Locked，达到重试上限"));
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Ok(StepResult::More) => {}
                // StepResult 标记 #[non_exhaustive]，未来新增变体保守视为暂时性，也走有限重试
                Ok(_) => {
                    busy_attempts += 1;
                    if busy_attempts >= BACKUP_BUSY_MAX_ATTEMPTS {
                        return Err(busy_timeout_error(
                            "backup step 返回未知变体且反复出现，达到重试上限",
                        ));
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => return Err(e),
            }
        }
    }
    // rename 前先校验完整性：损坏的备份绝不落地为正式备份名
    verify_backup(&tmp_path)?;
    publish_file(tmp_path, &final_path)?;

    // 有限保留：按文件名排序（时间戳前缀），只留最新 keep 份
    let (pruned, kept) = prune_backups(&dir, &stem, "db", keep)?;
    Ok(BackupReport {
        backup_path: final_path,
        pruned,
        kept,
        keep_policy: keep,
    })
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct EncryptedBackupReport {
    pub backup_path: PathBuf,
    pub pruned: Vec<PathBuf>,
    pub kept: usize,
    pub keep_policy: usize,
}

fn secret_to_rusqlite_err(error: crate::secret_envelope::SecretEnvelopeError) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(error))
}

/// 创建带版本头与完整性认证的加密数据库备份。
///
/// 同一个只读快照中检查完整性并序列化（含已提交的 WAL 页）。不在目标目录
/// 落地明文，且不会在长路径下重复拼接库名、嵌套备份目录及第二个时间戳。
pub fn backup_database_encrypted<P: AsRef<Path>, Q: AsRef<Path>>(
    db_path: P,
    backup_dir: Q,
    keep: usize,
    master_key: &[u8],
) -> Result<EncryptedBackupReport> {
    use std::sync::atomic::{AtomicUsize, Ordering};

    static ENCRYPTED_BACKUP_SEQ: AtomicUsize = AtomicUsize::new(0);
    let keep = keep.clamp(1, BACKUP_KEEP_MAX);
    let dir = backup_dir.as_ref();
    let source = resolve_db_path(db_path);
    let encrypted = {
        let mut conn =
            Connection::open_with_flags(&source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        // 连接离开作用域即结束只读事务，包括校验或加密失败路径。
        conn.execute_batch("BEGIN DEFERRED")?;
        verify_connection(&conn)?;
        let snapshot = conn.serialize(rusqlite::MAIN_DB)?;
        crate::secret_envelope::encrypt_bytes(master_key, &snapshot)
            .map_err(secret_to_rusqlite_err)?
    };

    std::fs::create_dir_all(dir).map_err(io_to_rusqlite_err)?;
    let stem = source
        .file_stem()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "db".to_string());
    let ts = Local::now().format("%Y%m%d-%H%M%S%.3f").to_string();
    let name = format!(
        "{stem}-{ts}-{}-{:04}.mhbbackup",
        std::process::id(),
        ENCRYPTED_BACKUP_SEQ.fetch_add(1, Ordering::Relaxed)
    );
    let final_path = dir.join(name);
    let temp = pending_file(dir, encrypted.as_bytes())?;
    drop(encrypted);
    // 写盘后立即做认证解密，避免损坏文件被正式命名。
    let written = std::fs::read_to_string(&temp).map_err(io_to_rusqlite_err)?;
    crate::secret_envelope::decrypt_bytes(master_key, &written).map_err(secret_to_rusqlite_err)?;
    publish_file(temp, &final_path)?;

    let (pruned, kept) = prune_backups(dir, &stem, "mhbbackup", keep)?;
    Ok(EncryptedBackupReport {
        backup_path: final_path,
        pruned,
        kept,
        keep_policy: keep,
    })
}

/// 将加密备份恢复到一个不存在的新路径；绝不覆盖正式数据库。
pub fn restore_encrypted_backup<P: AsRef<Path>, Q: AsRef<Path>>(
    backup_path: P,
    destination: Q,
    master_key: &[u8],
) -> Result<PathBuf> {
    let destination = destination.as_ref().to_path_buf();
    if destination.exists() {
        return Err(io_to_rusqlite_err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "恢复目标已存在，拒绝覆盖",
        )));
    }
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(io_to_rusqlite_err)?;
    }
    let envelope = std::fs::read_to_string(backup_path).map_err(io_to_rusqlite_err)?;
    let bytes = crate::secret_envelope::decrypt_bytes(master_key, &envelope)
        .map_err(secret_to_rusqlite_err)?;
    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let scratch = scratch_directory(parent)?;
    let tmp = pending_file(scratch.path(), &bytes)?;
    verify_backup(&tmp)?;
    // 即使先前的 exists() 检查后其他进程创建了目标，也必须拒绝覆盖。
    publish_file(tmp, &destination)?;
    Ok(destination)
}

/// 列出 backup 目录中**属于指定数据库（stem）**的备份文件（按时间戳升序，即最旧在前），
/// 避免混列其他数据库的备份。
pub fn list_backups<P: AsRef<Path>, Q: AsRef<Path>>(
    backup_dir: P,
    db_path: Q,
) -> Result<Vec<PathBuf>> {
    let dir = backup_dir.as_ref();
    let stem = db_path
        .as_ref()
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "db".to_string());
    matching_backups(dir, &stem, "db")
}

/// 校验备份文件可读且未损坏：能打开并执行 PRAGMA integrity_check。
/// 仅用于验证，绝不写回正式库。
pub fn verify_backup<P: AsRef<Path>>(backup_path: P) -> Result<()> {
    let conn = Connection::open_with_flags(
        backup_path.as_ref(),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    verify_connection(&conn)
}

fn verify_connection(conn: &Connection) -> Result<()> {
    let result: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if result.trim() == "ok" {
        Ok(())
    } else {
        let err = rusqlite::ffi::Error {
            code: rusqlite::ffi::ErrorCode::DatabaseCorrupt,
            extended_code: 0,
        };
        Err(rusqlite::Error::SqliteFailure(
            err,
            Some(format!("backup integrity_check failed: {result}")),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::RngCore;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("mini_hbut_bk_{label}_{nanos}"))
    }

    #[test]
    fn backup_is_readable_and_data_complete() {
        let root = temp_path("complete");
        let db = root.join("grades.db");
        let bk = root.join("backup");
        std::fs::create_dir_all(&root).unwrap();
        super::super::migrations::init_db(&db).expect("init");

        // 写入真实数据：grades + user_sessions + cache
        let sid = "2510233001";
        {
            let conn = super::super::connection::open_connection(&db).unwrap();
            conn.execute(
                "INSERT INTO grades (term, course_name, final_score) VALUES ('2025-1', '高数', '95')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO user_sessions (student_id, cookies, encrypted_password)
                 VALUES (?1, 'c=1', 'b64')",
                rusqlite::params![sid],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO grades_cache (student_id, data, sync_time) VALUES (?1, '{}', '2025-01-01')",
                rusqlite::params![sid],
            )
            .unwrap();
        }

        let report = backup_database(&db, &bk, BACKUP_KEEP_DEFAULT).expect("backup");
        assert!(report.backup_path.exists());
        assert!(report.backup_path.to_string_lossy().contains("backup"));
        // 原子命名：不应残留 .tmp
        assert!(!bk.join("grades-*.tmp").exists() || list_temp_files(&bk).is_empty());

        // 备份可读且数据完整
        verify_backup(&report.backup_path).expect("verify");
        let conn = Connection::open(&report.backup_path).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM grades", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let score: String = conn
            .query_row("SELECT final_score FROM grades LIMIT 1", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(score, "95");
        let sids: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT student_id FROM user_sessions")
                .unwrap();
            stmt.query_map([], |row| row.get::<_, String>(0))
                .unwrap()
                .filter_map(|r| r.ok())
                .collect()
        };
        assert!(sids.contains(&sid.to_string()));

        // 正式库未被覆盖/删除
        assert!(db.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn backup_retention_keeps_only_latest_n() {
        let root = temp_path("retention");
        let db = root.join("grades.db");
        let bk = root.join("backup");
        std::fs::create_dir_all(&root).unwrap();
        super::super::migrations::init_db(&db).expect("init");

        // 连续快速备份 4 次（无 sleep），保留 2 份：应只剩最新的 2 份，
        // 且同毫秒并发时文件名仍唯一（时间戳+pid+原子序号）
        let mut reports = Vec::new();
        for _ in 0..4 {
            reports.push(backup_database(&db, &bk, 2).expect("backup"));
        }
        // 快速连续备份的文件名必须互不相同
        let mut names: Vec<String> = reports
            .iter()
            .map(|r| {
                r.backup_path
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        let unique: std::collections::HashSet<&String> = names.iter().collect();
        assert_eq!(
            unique.len(),
            names.len(),
            "同秒/同毫秒备份文件名必须唯一: {names:?}"
        );
        let backups = list_backups(&bk, &db).expect("list");
        assert_eq!(
            backups.len(),
            2,
            "retention should keep exactly 2, got {backups:?}"
        );
        // 保留的是最新的两份（文件名排序即时间排序）
        let mut all: Vec<String> = backups
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        all.sort();
        names.sort();
        // 被保留的两份应是最后两次备份（即所有名字中最大的两个）
        assert_eq!(all, names[2..].to_vec());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn backup_concurrent_names_are_unique_and_valid() {
        let root = temp_path("concurrent");
        let db = root.join("grades.db");
        let bk = root.join("backup");
        std::fs::create_dir_all(&root).unwrap();
        super::super::migrations::init_db(&db).expect("init");
        // 预置少量数据
        {
            let conn = super::super::connection::open_connection(&db).unwrap();
            conn.execute(
                "INSERT INTO grades (term, course_name, final_score) VALUES ('2025-1', '高数', '90')",
                [],
            )
            .unwrap();
        }

        // 4 个线程同时备份到同一目录：文件名必须唯一，且全部可验证
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let db = db.clone();
                let bk = bk.clone();
                std::thread::spawn(move || {
                    let report = backup_database(&db, &bk, 8).expect("concurrent backup");
                    verify_backup(&report.backup_path).expect("concurrent verify");
                    report
                })
            })
            .collect();
        let reports: Vec<_> = handles
            .into_iter()
            .map(|h| h.join().expect("thread panicked"))
            .collect();
        let names: Vec<String> = reports
            .iter()
            .map(|r| {
                r.backup_path
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        let unique: std::collections::HashSet<&String> = names.iter().collect();
        assert_eq!(
            unique.len(),
            names.len(),
            "并发备份文件名必须唯一: {names:?}"
        );
        assert_eq!(list_backups(&bk, &db).expect("list").len(), 4);
        // 不残留 .tmp
        assert!(list_temp_files(&bk).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn backup_keep_is_clamped_to_supported_range() {
        let root = temp_path("clamp");
        let db = root.join("grades.db");
        let bk = root.join("backup");
        std::fs::create_dir_all(&root).unwrap();
        super::super::migrations::init_db(&db).expect("init");

        // keep=0 → 至少保留 1 份
        let report = backup_database(&db, &bk, 0).expect("backup");
        assert_eq!(report.keep_policy, 1);
        assert_eq!(report.kept, 1);

        // keep 超上限 → clamp 到 BACKUP_KEEP_MAX
        let report = backup_database(&db, &bk, usize::MAX).expect("backup");
        assert_eq!(report.keep_policy, BACKUP_KEEP_MAX);
        assert_eq!(report.kept, 2); // 现有 1 份 + 新备份，未超上限不裁剪
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn list_backups_filters_by_db_stem() {
        let root = temp_path("stem_filter");
        let db = root.join("grades.db");
        let other = root.join("other.db");
        let bk = root.join("backup");
        std::fs::create_dir_all(&root).unwrap();
        super::super::migrations::init_db(&db).expect("init");
        super::super::migrations::init_db(&other).expect("init other");

        backup_database(&db, &bk, 5).expect("backup grades");
        backup_database(&other, &bk, 5).expect("backup other");

        // 只列出 grades.db 的备份，不混列 other.db 的备份
        let grades_backups = list_backups(&bk, &db).expect("list grades");
        assert_eq!(grades_backups.len(), 1);
        for p in &grades_backups {
            let name = p.file_name().unwrap().to_string_lossy().to_string();
            assert!(
                name.starts_with("grades-") && name.ends_with(".db"),
                "{name}"
            );
            assert!(!name.starts_with("other-"), "{name}");
        }
        let other_backups = list_backups(&bk, &other).expect("list other");
        assert_eq!(other_backups.len(), 1);
        assert!(other_backups[0]
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("other-"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn retention_never_claims_similar_names_or_directories() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        for extension in ["db", "mhbbackup"] {
            let first = format!("grades-20261201-123456.000-8-0001.{extension}");
            let last = format!("grades-20261201-123456.000-8-0002.{extension}");
            let others = [
                format!("grades-other-20261201-123456.000-8-0000.{extension}"),
                format!("grades-20260000-000000.000-8-0001.{extension}"),
                format!("grades-manual.{extension}"),
                format!("grades-20261201-123456.000-8-custom.{extension}"),
            ];
            for name in others.iter().chain([&first, &last]) {
                std::fs::write(dir.join(name), b"fixture").unwrap();
            }
            let folder = dir.join(format!("grades-20261201-123456.000-8-0000.{extension}"));
            std::fs::create_dir(&folder).unwrap();
            let (removed, kept) = prune_backups(dir, "grades", extension, 1).unwrap();
            assert_eq!(removed, vec![dir.join(first)]);
            assert_eq!(kept, 1);
            assert!(dir.join(last).is_file());
            assert!(folder.is_dir());
            assert!(others.iter().all(|name| dir.join(name).is_file()));
        }
    }

    #[test]
    fn encrypted_backup_captures_committed_wal_only_and_preserves_neighbors() {
        let root = tempfile::tempdir().unwrap();
        let db = root.path().join("source.db");
        let db_conn = Connection::open(&db).unwrap();
        db_conn
            .execute_batch(
                "PRAGMA page_size=8192; PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
             CREATE TABLE sample(val INTEGER); INSERT INTO sample VALUES (42);
             BEGIN IMMEDIATE; INSERT INTO sample VALUES (99);",
            )
            .unwrap();
        let dir = root.path().join("backups");
        let key = rand::random::<[u8; 32]>();
        let report = backup_database_encrypted(&db, &dir, 2, &key).unwrap();
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        let target = root.path().join("dest.db");
        let neighbor = target.with_extension("restore.tmp");
        std::fs::write(&neighbor, b"unrelated").unwrap();
        restore_encrypted_backup(report.backup_path, &target, &key).unwrap();
        assert_eq!(std::fs::read(&neighbor).unwrap(), b"unrelated");
        let restored = Connection::open(target).unwrap();
        let total: i64 = restored
            .query_row("SELECT SUM(val) FROM sample", [], |row| row.get(0))
            .unwrap();
        assert_eq!(total, 42);
    }

    #[test]
    fn publishing_refuses_to_clobber_a_racing_writer_and_cleans_temp() {
        let root = tempfile::tempdir().unwrap();
        let dest = root.path().join("dest.db");
        let temp = pending_file(root.path(), b"pending").unwrap();
        std::fs::write(&dest, b"unrelated").unwrap();
        assert!(publish_file(temp, &dest).is_err());
        assert_eq!(std::fs::read(&dest).unwrap(), b"unrelated");
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn failed_snapshot_never_creates_source_or_leaks_temp() {
        let root = tempfile::tempdir().unwrap();
        let missing = root.path().join("missing.db");
        let dir = root.path().join("backup");
        let key = rand::random::<[u8; 32]>();
        assert!(backup_database(&missing, &dir, 1).is_err());
        assert!(backup_database_encrypted(&missing, &dir, 1, &key).is_err());
        assert!(!missing.exists());
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 0);
    }

    /// 加密备份 → 恢复：恢复目标必须不存在；错误密钥必须被拒绝。
    #[test]
    fn encrypted_backup_restores_to_new_path_only() {
        let source = temp_path("backup_source");
        let backup_dir = temp_path("backup_dir");
        let restored = temp_path("backup_restore");
        let source = source.with_extension("db");
        let restored = restored.with_extension("db");
        super::super::migrations::init_db(&source).expect("init");
        super::super::cache::save_cache(
            &source,
            "calendar_public_cache",
            "phase4",
            &serde_json::json!({"ok": true}),
        )
        .expect("seed cache");
        let mut key = [0_u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        let report = backup_database_encrypted(&source, &backup_dir, 2, &key).expect("backup");
        assert!(report
            .backup_path
            .extension()
            .is_some_and(|ext| ext == "mhbbackup"));
        restore_encrypted_backup(&report.backup_path, &restored, &key).expect("restore");
        verify_backup(&restored).expect("verify restored");
        assert!(restore_encrypted_backup(&report.backup_path, &restored, &key).is_err());
        // 错误密钥恢复必须失败（完整性校验拒绝）
        let mut wrong_key = [0_u8; 32];
        rand::thread_rng().fill_bytes(&mut wrong_key);
        let other = temp_path("backup_restore_wrong").with_extension("db");
        assert!(restore_encrypted_backup(&report.backup_path, &other, &wrong_key).is_err());
        assert!(!other.exists());
        let _ = std::fs::remove_file(source);
        let _ = std::fs::remove_file(restored);
        let _ = std::fs::remove_dir_all(backup_dir);
    }

    fn list_temp_files(dir: &std::path::Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("tmp"))
                    .collect()
            })
            .unwrap_or_default()
    }
}
