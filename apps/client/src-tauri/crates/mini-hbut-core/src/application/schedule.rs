//! 课表领域 Application Service（Tauri Command 与 HTTP Bridge 共用）。
//!
//! 统一语义（与历史 Tauri `sync_schedule` 完全一致）：
//! - 目标学期解析：显式传参优先，其次 `resolve_schedule_context` 上下文，兜底默认学期
//! - 网络成功：meta 补充 `semester` / `total_courses` / `query_time`，写 `schedule_cache`
//! - 网络失败：无课表类错误固定返回「暂无可用课表」，其他错误仅回退到同一学期的快照。
//!
//! 本服务只读网络获取，通过快照克隆执行，网络 await 期间不持有全局锁，
//! 不阻塞登录等写型业务。

use serde_json::{json, Value};

use super::{ApplicationContext, ApplicationError};
use crate::{attach_sync_time, db};

fn cached_semester(payload: &Value) -> Option<&str> {
    payload.get("meta")?.get("semester")?.as_str()
}

#[derive(Clone)]
pub struct ScheduleService {
    context: ApplicationContext,
}

impl ScheduleService {
    pub fn new(context: ApplicationContext) -> Self {
        Self { context }
    }

    /// 统一课表同步用例（见模块文档）。
    pub async fn sync_schedule(&self, semester: Option<String>) -> Result<Value, ApplicationError> {
        let client = self.context.client_snapshot().await;
        let uid = client
            .user_info
            .as_ref()
            .map(|user| user.student_id.clone());
        let requested_semester = semester
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let explicit_semester = requested_semester.is_some();

        let schedule_context = client
            .resolve_schedule_context(requested_semester.as_deref())
            .await;
        let semester_to_query = schedule_context
            .get("semester")
            .and_then(|v| v.as_str())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .or_else(|| requested_semester.clone())
            .unwrap_or_else(|| "2024-2025-1".to_string());
        let semester_cache_key = uid.as_ref().map(|uid| format!("{uid}:{semester_to_query}"));

        // 教师与学生走两套完全不同的课表接口（学生 `xsd/…/sdpkkbList` 对教师
        // 直接返回「功能暂时停用」），按当前身份分派；其余缓存/降级语义完全一致。
        let is_teacher = client
            .user_info
            .as_ref()
            .map(|user| user.role.is_teacher())
            .unwrap_or(false);
        let fetch_result = if is_teacher {
            client
                .fetch_teacher_schedule(Some(semester_to_query.as_str()))
                .await
        } else {
            client
                .fetch_schedule(Some(semester_to_query.as_str()))
                .await
        };

        match fetch_result {
            Ok((course_list, _now_week)) => {
                let mut meta = schedule_context;
                if let Some(map) = meta.as_object_mut() {
                    map.insert("semester".to_string(), json!(semester_to_query));
                    map.insert("total_courses".to_string(), json!(course_list.len()));
                    map.insert(
                        "query_time".to_string(),
                        json!(chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                    );
                }
                let payload = json!({
                    "success": true,
                    "data": course_list,
                    "meta": meta,
                    "sync_time": chrono::Local::now().to_rfc3339(),
                    "offline": false
                });
                for key in semester_cache_key
                    .iter()
                    .chain(uid.iter().filter(|_| !explicit_semester))
                {
                    if let Err(error) =
                        db::save_cache(self.context.db_path(), "schedule_cache", key, &payload)
                    {
                        eprintln!("[application] 课表缓存写入失败: {error}");
                    }
                }
                Ok(payload)
            }
            Err(error) => {
                let msg = error.to_string();
                if crate::http_client::HbutClient::is_no_schedule_error_message(&msg) {
                    return Err(ApplicationError::validation("暂无可用课表"));
                }
                // 兼容旧版学号键，只有快照声明的学期相同才回退。
                for key in semester_cache_key.iter().chain(uid.iter()) {
                    if let Ok(Some((cached, sync_time))) =
                        db::get_cache(self.context.db_path(), "schedule_cache", key)
                    {
                        if cached_semester(&cached) == Some(semester_to_query.as_str()) {
                            return Ok(attach_sync_time(cached, &sync_time, true));
                        }
                    }
                }
                Err(ApplicationError::network(msg))
            }
        }
    }
}
