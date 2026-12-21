//! 通知模块（后台任务，零 Tauri 依赖）。
//!
//! 通过 `ports::{CorePorts, HostBridge, RuntimePaths}` 抽象与宿主解耦，
//! 支持脱离 `AppHandle` 直接使用测试替身或非 Tauri 宿主（如未来鸿蒙宿主）驱动。

use std::path::Path;
use std::sync::Arc;

use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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

/// 检查宿舍剩余电量并在低于阈值时发出低电预警（内置去重标记，防止同一次低电周期重复打扰）。
///
/// 返回 `Ok(true)` 表示本次首次跌破阈值并已触发低电通知。
pub fn detect_low_electricity_and_notify(
    student_id: &str,
    room: &str,
    quantity: f64,
    threshold: f64,
    db_path: &Path,
    host: &dyn HostBridge,
) -> Result<bool, String> {
    if !quantity.is_finite() || quantity < 0.0 || !threshold.is_finite() || threshold <= 0.0 {
        return Ok(false);
    }
    let alert_key = format!("low_elec_alert:{student_id}");
    let already_alerted = crate::db::get_cache(db_path, "electricity_cache", &alert_key)
        .ok()
        .flatten()
        .and_then(|(v, _)| v.get("alerted").and_then(Value::as_bool))
        .unwrap_or(false);

    if quantity < threshold {
        if already_alerted {
            return Ok(false);
        }
        let room_label = if room.trim().is_empty() {
            "宿舍"
        } else {
            room.trim()
        };
        host.send_local_notification(
            "宿舍低电预警",
            &format!(
                "{room_label}当前剩余电量 {quantity:.1} 度，低于 {threshold:.0} 度，请及时充值！"
            ),
            Some("electricity"),
        )?;
        let _ = crate::db::save_cache(
            db_path,
            "electricity_cache",
            &alert_key,
            &json!({ "alerted": true, "quantity": quantity, "room": room_label }),
        );
        return Ok(true);
    }

    if already_alerted {
        let _ = crate::db::save_cache(
            db_path,
            "electricity_cache",
            &alert_key,
            &json!({ "alerted": false, "quantity": quantity }),
        );
    }
    Ok(false)
}

/// 后台静默巡检电费快照输入（供离线巡检与宿主机无网单测注入）。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundElectricitySample {
    #[serde(default)]
    pub room: String,
    pub quantity: f64,
}

/// 非 Tauri 宿主（如 HarmonyOS `WorkSchedulerExtensionAbility`）后台静默巡检请求。
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSilentCheckRequest {
    #[serde(default, alias = "student_id")]
    pub student_id: Option<String>,
    #[serde(default = "default_true", alias = "check_grades")]
    pub check_grades: bool,
    #[serde(default = "default_true", alias = "check_exams")]
    pub check_exams: bool,
    #[serde(default = "default_true", alias = "check_electricity")]
    pub check_electricity: bool,
    #[serde(default = "default_low_threshold", alias = "low_electricity_threshold")]
    pub low_electricity_threshold: f64,
    #[serde(default = "default_true", alias = "notify_host")]
    pub notify_host: bool,
    #[serde(default)]
    pub source: Option<String>,
    /// 可选日期覆盖（`YYYY-MM-DD`，用于确定性单测明日考试判定）。
    #[serde(default, alias = "today_override")]
    pub today_override: Option<String>,
    /// 可选显式快照（当存在时直接执行变更检测而无需公网连接，便于无网单测与离线缓存复核）。
    #[serde(default, alias = "grades_snapshot")]
    pub grades_snapshot: Option<Vec<Grade>>,
    #[serde(default, alias = "exams_snapshot")]
    pub exams_snapshot: Option<Vec<Exam>>,
    #[serde(default, alias = "electricity_snapshot")]
    pub electricity_snapshot: Option<BackgroundElectricitySample>,
}

fn default_true() -> bool {
    true
}

fn default_low_threshold() -> f64 {
    15.0
}

/// 与前端 `BackgroundDetectedEvent`（#609）对齐的非敏感后台发现事件摘要（严禁携带凭据/Cookie）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSilentCheckEvent {
    pub id: String,
    #[serde(rename = "type")]
    pub event_type: String,
    pub detected_at: String,
    pub source: String,
    pub target_view: String,
    pub presented: bool,
    pub signature: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<Value>,
}

/// 后台静默巡检结构化回执。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSilentCheckReport {
    /// `"unchanged" | "changed" | "auth-expired" | "network-error"`
    pub status: String,
    pub checked_at: String,
    /// `"ready" | "expired" | "missing"`
    pub auth_status: String,
    pub grades_checked: bool,
    pub exams_checked: bool,
    pub electricity_checked: bool,
    pub events: Vec<BackgroundSilentCheckEvent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// 无操作通知替身（`notify_host = false` 时仅产出结构化事件，不触发系统弹窗）。
struct SilentNoopHostBridge;

impl HostBridge for SilentNoopHostBridge {
    fn open_external_url(&self, _url: &str) -> Result<(), String> {
        Ok(())
    }
    fn send_local_notification(
        &self,
        _title: &str,
        _body: &str,
        _payload: Option<&str>,
    ) -> Result<(), String> {
        Ok(())
    }
    fn schedule_local_notification(&self, _req_json: &str) -> Result<(), String> {
        Ok(())
    }
    fn write_widget_snapshot(&self, _kind: &str, _payload_json: &str) -> Result<(), String> {
        Ok(())
    }
    fn emit_event(&self, _event: &str, _payload_json: &str) -> Result<(), String> {
        Ok(())
    }
}

/// 执行一次面向非 Tauri 宿主（HarmonyOS `WorkSchedulerExtensionAbility`）的后台静默巡检。
///
/// 100% 复用 `mini-hbut-core` 既有成绩/考试/低电变更判定逻辑，永不 panic。
pub async fn run_silent_background_check(
    client_lock: &RwLock<HbutClient>,
    db_path: &Path,
    host: &dyn HostBridge,
    req: BackgroundSilentCheckRequest,
) -> BackgroundSilentCheckReport {
    let checked_at = Local::now().to_rfc3339();
    let source = req
        .source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("harmony-workscheduler")
        .to_string();

    let today = req
        .today_override
        .as_deref()
        .and_then(|raw| NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d").ok())
        .unwrap_or_else(|| Local::now().date_naive());

    let (client_sid, logged_in) = {
        let guard = client_lock.read().await;
        (
            guard.user_info.as_ref().map(|u| u.student_id.clone()),
            guard.is_logged_in && guard.user_info.is_some(),
        )
    };
    let student_id = req
        .student_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or(client_sid);

    let has_offline_snapshots = req.grades_snapshot.is_some()
        || req.exams_snapshot.is_some()
        || req.electricity_snapshot.is_some();

    let Some(sid) = student_id else {
        return BackgroundSilentCheckReport {
            status: "auth-expired".to_string(),
            checked_at,
            auth_status: "missing".to_string(),
            grades_checked: false,
            exams_checked: false,
            electricity_checked: false,
            events: Vec::new(),
            error: Some("缺少学号上下文，无法执行后台巡检".to_string()),
        };
    };

    if !logged_in && !has_offline_snapshots {
        return BackgroundSilentCheckReport {
            status: "auth-expired".to_string(),
            checked_at,
            auth_status: "expired".to_string(),
            grades_checked: false,
            exams_checked: false,
            electricity_checked: false,
            events: Vec::new(),
            error: Some("当前会话未登录或已过期，请重新登录后再触发后台巡检".to_string()),
        };
    }

    let silent_bridge = SilentNoopHostBridge;
    let effective_host: &dyn HostBridge = if req.notify_host {
        host
    } else {
        &silent_bridge
    };

    let mut events = Vec::new();
    let mut grades_checked = false;
    let mut exams_checked = false;
    let mut electricity_checked = false;
    let mut last_error: Option<String> = None;

    // 1. 成绩变更巡检
    if req.check_grades {
        let fetched_grades = if let Some(snapshot) = req.grades_snapshot {
            Ok(snapshot)
        } else if logged_in {
            let guard = client_lock.read().await;
            guard.fetch_grades().await.map_err(|e| e.to_string())
        } else {
            Err("跳过在线成绩拉取".to_string())
        };
        if let Ok(grades) = fetched_grades {
            grades_checked = true;
            match detect_new_grades_and_notify(&sid, &grades, db_path, effective_host) {
                Ok(true) => {
                    events.push(BackgroundSilentCheckEvent {
                        id: format!("ohos-grade-{}-{}", sid, grades.len()),
                        event_type: "grades-changed".to_string(),
                        detected_at: checked_at.clone(),
                        source: source.clone(),
                        target_view: "grades".to_string(),
                        presented: req.notify_host,
                        signature: format!("grades:{sid}:{}", grades.len()),
                        meta: Some(json!({ "count": grades.len() })),
                    });
                }
                Ok(false) => {}
                Err(err) => last_error = Some(err),
            }
        } else if let Err(err) = fetched_grades {
            if logged_in {
                last_error = Some(err);
            }
        }
    }

    // 2. 明日考试提醒巡检
    if req.check_exams {
        let fetched_exams = if let Some(snapshot) = req.exams_snapshot {
            Ok(snapshot)
        } else if logged_in {
            let guard = client_lock.read().await;
            guard.fetch_exams(None).await.map_err(|e| e.to_string())
        } else {
            Err("跳过在线考试拉取".to_string())
        };
        if let Ok(exams) = fetched_exams {
            exams_checked = true;
            match detect_tomorrow_exams_and_notify(&exams, today, effective_host) {
                Ok(count) if count > 0 => {
                    events.push(BackgroundSilentCheckEvent {
                        id: format!("ohos-exam-{}-{today}", sid),
                        event_type: "exams-changed".to_string(),
                        detected_at: checked_at.clone(),
                        source: source.clone(),
                        target_view: "exams".to_string(),
                        presented: req.notify_host,
                        signature: format!("exams-tomorrow:{sid}:{today}:{count}"),
                        meta: Some(json!({ "tomorrowCount": count })),
                    });
                }
                Ok(_) => {}
                Err(err) => last_error = Some(err),
            }
        } else if let Err(err) = fetched_exams {
            if logged_in {
                last_error = Some(err);
            }
        }
    }

    // 3. 宿舍低电预警巡检（优先采用显式样本，其次读本地最新缓存）
    if req.check_electricity {
        let sample = req.electricity_snapshot.or_else(|| {
            crate::db::get_cache(db_path, "electricity_cache", &sid)
                .ok()
                .flatten()
                .and_then(|(val, _)| {
                    let qty = val.get("quantity").and_then(Value::as_f64)?;
                    let room = val
                        .get("room")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    Some(BackgroundElectricitySample {
                        room,
                        quantity: qty,
                    })
                })
        });
        if let Some(elec) = sample {
            electricity_checked = true;
            match detect_low_electricity_and_notify(
                &sid,
                &elec.room,
                elec.quantity,
                req.low_electricity_threshold,
                db_path,
                effective_host,
            ) {
                Ok(true) => {
                    events.push(BackgroundSilentCheckEvent {
                        id: format!("ohos-elec-{}-{today}", sid),
                        event_type: "unknown".to_string(),
                        detected_at: checked_at.clone(),
                        source: source.clone(),
                        target_view: "electricity".to_string(),
                        presented: req.notify_host,
                        signature: format!("electricity-low:{sid}:{:.1}", elec.quantity),
                        meta: Some(json!({ "quantity": elec.quantity, "low": true })),
                    });
                }
                Ok(false) => {}
                Err(err) => last_error = Some(err),
            }
        }
    }

    let status = if !events.is_empty() {
        "changed".to_string()
    } else if last_error.is_some() && !grades_checked && !exams_checked && !electricity_checked {
        "network-error".to_string()
    } else {
        "unchanged".to_string()
    };

    BackgroundSilentCheckReport {
        status,
        checked_at,
        auth_status: "ready".to_string(),
        grades_checked,
        exams_checked,
        electricity_checked,
        events,
        error: last_error,
    }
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
