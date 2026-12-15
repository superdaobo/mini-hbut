//! 课程中心的会话与缓存边界。Tauri 和本地 HTTP 共用，课程和章节读取不持有应用写锁。

#[cfg(test)]
mod course_tests;
mod courses;

use serde_json::Value;

use super::{ApplicationContext, ApplicationError};
use crate::http_client::HbutClient;
use crate::modules::online_learning::{
    chaoxing_outline::{progress_from_outline, sync_section_progress, OutlineQuery},
    chaoxing_session::ensure_chaoxing_session_ready,
    shared::{cache_key, now_sync_time, CACHE_CHAOXING_OUTLINE, CACHE_CHAOXING_PROGRESS},
};
use crate::{attach_sync_time, db};

pub(crate) struct ChaoxingReadService {
    context: ApplicationContext,
}

pub(crate) fn validate_chaoxing_account<'a>(
    client: &'a HbutClient,
    requested: Option<&str>,
) -> Result<&'a str, ApplicationError> {
    let owner = client
        .active_account_id()
        .ok_or_else(|| ApplicationError::unauthorized("请先登录"))?;
    if requested
        .map(str::trim)
        .is_some_and(|id| !id.is_empty() && id != owner)
    {
        return Err(ApplicationError::unauthorized(
            "当前账号已切换，请重新加载学习通",
        ));
    }
    Ok(owner)
}

pub(crate) fn verify_session(
    snapshot: &HbutClient,
    active: &HbutClient,
) -> Result<(), ApplicationError> {
    if snapshot.active_account_id().is_none()
        || snapshot.active_account_id() != active.active_account_id()
        || !std::sync::Arc::ptr_eq(&snapshot.cookie_jar, &active.cookie_jar)
    {
        return Err(ApplicationError::unauthorized(
            "学习通会话已变更，请刷新后重试",
        ));
    }
    Ok(())
}

impl ChaoxingReadService {
    pub(crate) fn new(context: ApplicationContext) -> Self {
        Self { context }
    }

    pub(crate) async fn outline(&self, query: &OutlineQuery) -> Result<Value, ApplicationError> {
        let course = query.course_id.trim();
        let class = query.clazz_id.trim();
        if course.is_empty() || class.is_empty() {
            return Err(ApplicationError::validation("课程标识不完整"));
        }

        let handle = self.context.client_handle();
        let (owner, snapshot, cached) = {
            let active = handle.read().await;
            let owner =
                validate_chaoxing_account(&active, query.student_id.as_deref())?.to_string();
            // 兼容已安装版本的缓存键，同时核对选课记录，旧的同班不同 cpi 数据不可见。
            let key = cache_key(&owner, &format!("outline:{course}:{class}"));
            let cached = db::get_cache(self.context.db_path(), CACHE_CHAOXING_OUTLINE, &key)
                .ok()
                .flatten()
                .filter(|(data, _)| query.matches(data))
                .map(|(mut data, time)| {
                    sync_section_progress(&mut data);
                    (data, time)
                });
            (owner, active.clone(), cached)
        };
        if !query.force.unwrap_or_default()
            && cached
                .as_ref()
                .is_some_and(|(data, _)| data["progress_partial"] != true)
        {
            if let Some((mut data, time)) = cached {
                data["cached"] = Value::Bool(true);
                return Ok(attach_sync_time(data, &time, false));
            }
        }
        // 只有恢复 SSO 需要写锁。耗时的章节和每个知识点分页请求使用快照。
        let client = {
            let mut active = handle.write().await;
            verify_session(&snapshot, &active)?;
            let _ = ensure_chaoxing_session_ready(&mut active, &owner).await;
            validate_chaoxing_account(&active, Some(&owner))?;
            active.clone()
        };
        let result = query.fetch(&client).await;
        let active = handle.read().await;
        verify_session(&client, &active)?;
        match result {
            Ok(data) => {
                let partial = data
                    .get("progress_partial")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if !partial || cached.is_none() {
                    self.save(
                        &owner,
                        course,
                        class,
                        CACHE_CHAOXING_OUTLINE,
                        "outline",
                        &data,
                    );
                }
                if !partial && data.get("task_total").is_some() {
                    let progress = progress_from_outline(&data, false);
                    self.save(
                        &owner,
                        course,
                        class,
                        CACHE_CHAOXING_PROGRESS,
                        "progress",
                        &progress,
                    );
                }
                Ok(attach_sync_time(data, &now_sync_time(), false))
            }
            Err(error) => match cached {
                Some((data, time)) => Ok(attach_sync_time(data, &time, true)),
                None => Err(ApplicationError::network(error.to_string())),
            },
        }
    }

    fn save(&self, owner: &str, course: &str, class: &str, table: &str, kind: &str, data: &Value) {
        let key = cache_key(owner, &format!("{kind}:{course}:{class}"));
        if db::save_cache(self.context.db_path(), table, &key, data).is_err() {
            crate::hbut_session_log!("Chaoxing", "课程详情缓存写入失败");
        }
    }

    pub(crate) async fn progress(&self, query: &OutlineQuery) -> Result<Value, ApplicationError> {
        self.outline(query)
            .await
            .map(|outline| progress_from_outline(&outline, true))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;
    use tokio::sync::RwLock;

    #[tokio::test]
    async fn an_offline_outline_drives_both_views_without_session_probes() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("learning.db");
        db::init_db(&path).unwrap();
        let mut client = HbutClient::new().unwrap();
        client.last_username = Some("a".into());
        let context = ApplicationContext::new(Arc::new(RwLock::new(client)), &path);
        let service = ChaoxingReadService::new(context);
        let query = OutlineQuery {
            student_id: Some("a".into()),
            course_id: "course".into(),
            clazz_id: "class".into(),
            cpi: "first".into(),
            course_url: None,
            force: None,
        };
        let data = json!({
            "course_id": "course", "clazz_id": "class", "cpi": "first",
            "nodes": [{"knowledge_id":"node","completed":false,"task_total":3,"task_passed":1}],
            "sections": [{"tasks":[{"knowledge_id":"node","completed":true}]}],
            "total_count": 3, "completed_count": 1, "task_total": 3, "task_passed": 1
        });
        db::save_cache(
            &path,
            CACHE_CHAOXING_OUTLINE,
            "a:outline:course:class",
            &data,
        )
        .unwrap();
        let outline = service.outline(&query).await.unwrap();
        assert_eq!(outline["cached"], true);
        assert_eq!(outline["offline"], false);
        assert_eq!(outline["sections"][0]["tasks"][0]["completed"], false);
        assert_eq!(outline["sections"][0]["tasks"][0]["task_passed"], 1);
        let progress = service.progress(&query).await.unwrap();
        assert_eq!(progress["pending_count"], 2);
        assert_eq!(progress["task_total"], 3);
        assert_eq!(progress["nodes"], data["nodes"]);
        assert!(!OutlineQuery {
            cpi: "next".into(),
            ..query.clone()
        }
        .matches(&data));
        let switched = OutlineQuery {
            student_id: Some("other".into()),
            ..query
        };
        assert!(service.outline(&switched).await.is_err());
    }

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
