//! 通知模块（后台任务，零 Tauri 依赖）。
//!
//! 通过 `ports::{CorePorts, HostBridge, RuntimePaths}` 抽象与宿主解耦，
//! 支持脱离 `AppHandle` 直接使用测试替身或非 Tauri 宿主（如未来鸿蒙宿主）驱动。

use std::path::Path;
use std::sync::Arc;

use chrono::{Local, NaiveDate};
use tokio::sync::RwLock;
use tokio::time::{sleep, Duration};

use crate::http_client::HbutClient;
use crate::ports::{CorePorts, HostBridge};
use crate::{Exam, Grade};

// Default check interval: 30 minutes
const CHECK_INTERVAL: Duration = Duration::from_secs(30 * 60);

/// 初始化后台通知任务（调用方须位于 Tokio 运行时上下文中）。
pub fn init_background_task(client: Arc<RwLock<HbutClient>>, ports: Arc<CorePorts>) {
    tokio::spawn(async move {
        println!("[Background] Service started");

        loop {
            // Sleep first to avoid immediate check on startup (let app load)
            sleep(Duration::from_secs(10)).await;

            if let Err(e) = check_grades(&client, &ports).await {
                eprintln!("[Background] Grade check failed: {}", e);
            }

            if let Err(e) = check_exams(&client, &ports).await {
                eprintln!("[Background] Exam check failed: {}", e);
            }

            sleep(CHECK_INTERVAL).await;
        }
    });
}

/// 对比成绩缓存并在发现新增成绩时通过 `HostBridge` 发出通知，同时写回最新缓存。
///
/// 返回 `Ok(true)` 表示本次检测到新成绩并已触发通知。
pub fn detect_new_grades_and_notify(
    student_id: &str,
    grades: &[Grade],
    db_path: &Path,
    host: &dyn HostBridge,
) -> Result<bool, String> {
    let cache =
        crate::db::get_cache(db_path, "grades_cache", student_id).map_err(|e| e.to_string())?;

    let mut notify = false;
    if let Some((json_val, _)) = cache {
        if let Some(arr) = json_val.as_array() {
            if arr.len() < grades.len() {
                notify = true;
            }
        }
    }

    if notify {
        host.send_local_notification(
            "成绩有更新",
            "检测到新的成绩发布，请进入APP查看！",
            Some("grades"),
        )?;
    }

    let json = serde_json::to_value(grades).map_err(|e| e.to_string())?;
    let _ = crate::db::save_cache(db_path, "grades_cache", student_id, &json);
    Ok(notify)
}

/// 检查明日考试并通过 `HostBridge` 逐门发出考试提醒，返回触发通知的考试数量。
pub fn detect_tomorrow_exams_and_notify(
    exams: &[Exam],
    today: NaiveDate,
    host: &dyn HostBridge,
) -> Result<usize, String> {
    let Some(tomorrow) = today.succ_opt() else {
        return Ok(0);
    };

    let mut notified = 0usize;
    for exam in exams {
        if let Ok(date) = NaiveDate::parse_from_str(&exam.date, "%Y-%m-%d") {
            if date == tomorrow {
                host.send_local_notification(
                    "考试提醒",
                    &format!("明天有一门考试：{}，请做好准备！", exam.course_name),
                    Some("exams"),
                )?;
                notified += 1;
            }
        }
    }

    Ok(notified)
}

async fn check_grades(
    client_lock: &Arc<RwLock<HbutClient>>,
    ports: &CorePorts,
) -> Result<(), String> {
    let client = client_lock.write().await;

    let Some(user_info) = client.user_info.as_ref() else {
        return Ok(());
    };
    let student_id = user_info.student_id.clone();

    let grades = client.fetch_grades().await.map_err(|e| e.to_string())?;
    let db_path = ports.paths.db_path()?;
    let _ = detect_new_grades_and_notify(&student_id, &grades, &db_path, ports.host.as_ref())?;
    Ok(())
}

async fn check_exams(
    client_lock: &Arc<RwLock<HbutClient>>,
    ports: &CorePorts,
) -> Result<(), String> {
    let client = client_lock.write().await;
    if client.user_info.is_none() {
        return Ok(());
    }

    let exams = client.fetch_exams(None).await.map_err(|e| e.to_string())?;
    let today = Local::now().date_naive();
    let _ = detect_tomorrow_exams_and_notify(&exams, today, ports.host.as_ref())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::testing::{NoopHostBridge, TempDirRuntimePaths};
    use crate::ports::RuntimePaths;

    fn sample_grade(name: &str) -> Grade {
        Grade {
            term: "2026-2027-1".to_string(),
            course_name: name.to_string(),
            grade_id: Some(format!("gid-{name}")),
            course_code: Some("CS101".to_string()),
            course_nature: "必修".to_string(),
            course_nature_code: "01".to_string(),
            course_credit: "3.0".to_string(),
            final_score: "95".to_string(),
            earned_credit: "3.0".to_string(),
            xfjd: "4.5".to_string(),
            sfbk: "0".to_string(),
            sfsq: "0".to_string(),
            cjbj: String::new(),
            teacher: Some("张老师".to_string()),
            kcbh: None,
            course_teacher: Some("张老师".to_string()),
        }
    }

    fn sample_exam(name: &str, date: &str) -> Exam {
        Exam {
            course_name: name.to_string(),
            date: date.to_string(),
            start_time: "09:00".to_string(),
            end_time: "11:00".to_string(),
            location: "教1-101".to_string(),
            seat_number: Some("12".to_string()),
        }
    }

    #[test]
    fn grade_update_notifies_via_host_bridge_without_app_handle() {
        let dir = tempfile::tempdir().unwrap();
        let paths = TempDirRuntimePaths::new(dir.path());
        let db_path = paths.db_path().unwrap();
        crate::db::init_db(&db_path).unwrap();
        let host = NoopHostBridge::new();

        // 首次同步：只写缓存，不误报「新成绩」
        let initial = vec![sample_grade("高等数学")];
        let notified_first =
            detect_new_grades_and_notify("2510231001", &initial, &db_path, &host).unwrap();
        assert!(!notified_first);
        assert!(host.notifications().is_empty());

        // 新增一门成绩：通过 HostBridge 精确发送通知
        let updated = vec![sample_grade("高等数学"), sample_grade("线性代数")];
        let notified_second =
            detect_new_grades_and_notify("2510231001", &updated, &db_path, &host).unwrap();
        assert!(notified_second);
        let sent = host.notifications();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].title, "成绩有更新");
        assert_eq!(sent[0].payload.as_deref(), Some("grades"));
    }

    #[test]
    fn tomorrow_exam_notifies_via_host_bridge_without_app_handle() {
        let host = NoopHostBridge::new();
        let today = NaiveDate::from_ymd_opt(2026, 12, 20).unwrap();
        let exams = vec![
            sample_exam("操作系统", "2026-12-21"),
            sample_exam("编译原理", "2026-12-22"),
        ];
        let count = detect_tomorrow_exams_and_notify(&exams, today, &host).unwrap();
        assert_eq!(count, 1);
        let sent = host.notifications();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].title, "考试提醒");
        assert!(sent[0].body.contains("操作系统"));
        assert_eq!(sent[0].payload.as_deref(), Some("exams"));
    }
}
