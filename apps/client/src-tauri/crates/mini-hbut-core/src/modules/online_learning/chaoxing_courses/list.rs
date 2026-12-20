//! 课程目录先返回。进度续读只使用同一账号、同一批次的本地目录，不会再次请求学期或课程列表。

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::modules::online_learning::{
    chaoxing_session::{
        chaoxing_cookie_blob, has_chaoxing_bridge_cookie, prepare_session, read_catalog,
        recover_catalog, CatalogPage,
    },
    shared::{
        cache_key, err_box, now_sync_time, parse_cookie_value, platform_state_record,
        resolve_student_id, DynError, CACHE_CHAOXING_COURSES, PLATFORM_CHAOXING,
    },
};
use crate::{attach_sync_time, db, http_client::HbutClient};

use super::{fetch_chaoxing_courses_remote, progress};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChaoxingCoursesRequest {
    pub student_id: Option<String>,
    pub force: Option<bool>,
    #[serde(default)]
    pub catalog_only: bool,
    pub progress_for: Option<String>,
}

pub(crate) enum CoursePlan {
    Cached(Value),
    Progress(Value),
    Refresh,
}

pub(crate) struct CourseQuery<'a> {
    pub owner: &'a str,
    pub db_path: &'a Path,
    pub request: &'a ChaoxingCoursesRequest,
}

impl CourseQuery<'_> {
    fn key(&self) -> String {
        cache_key(self.owner, "courses")
    }

    fn snapshot(&self) -> Option<(Value, String)> {
        let (data, saved_at) =
            db::get_cache(self.db_path, CACHE_CHAOXING_COURSES, &self.key()).ok()??;
        let valid = data["courses"].as_array()?.iter().all(Value::is_object);
        if !valid || data["success"] == false {
            return None;
        }
        let at = data["catalog_synced_at"]
            .as_str()
            .map(str::to_string)
            .unwrap_or(saved_at);
        Some((data, at))
    }

    pub fn plan(&self) -> Result<CoursePlan, DynError> {
        let revision = self.request.progress_for.as_deref();
        if revision.is_some_and(|r| self.request.catalog_only || r.is_empty() || r.len() > 64) {
            return Err(err_box("无效的学习通进度批次"));
        }
        if revision.is_none() && self.request.force.unwrap_or(false) {
            return Ok(CoursePlan::Refresh);
        }
        let cached = self.snapshot().filter(|(data, _)| {
            data["schema"].as_u64().is_some_and(|n| n >= 2)
                && data["courses"]
                    .as_array()
                    .is_some_and(|rows| !rows.is_empty())
        });
        if let Some(expected) = revision {
            if cached
                .as_ref()
                .and_then(|(data, _)| data["catalog_revision"].as_str())
                != Some(expected)
            {
                return Err(err_box("课程列表已更新，请重新加载"));
            }
        }
        let Some((mut data, at)) = cached else {
            return Ok(CoursePlan::Refresh);
        };
        if !self.request.catalog_only && data["progress_deferred"] == true {
            return Ok(CoursePlan::Progress(data));
        }
        data["cached"] = json!(true);
        Ok(CoursePlan::Cached(attach_sync_time(data, &at, false)))
    }

    pub async fn download(
        &self,
        client: &HbutClient,
        page: CatalogPage,
    ) -> Result<Value, DynError> {
        let mut data = fetch_chaoxing_courses_remote(client, page).await?;
        let count = data["courses"].as_array().map_or(0, Vec::len);
        data["schema"] = json!(3);
        data["platform_status"] = json!({
            "platform":PLATFORM_CHAOXING,"connected":true,"status":"已连接","offline":false,
            "message":"已复用本机学习通会话"
        });
        data["catalog_revision"] = json!(format!("{:032x}", rand::random::<u128>()));
        data["catalog_synced_at"] = json!(now_sync_time());
        data["progress_deferred"] = json!(count > 0);
        data["pending_count"] = json!(0);
        if self.request.catalog_only || count == 0 {
            return Ok(data);
        }
        Ok(self.enrich(client, data).await)
    }

    pub async fn enrich(&self, client: &HbutClient, mut data: Value) -> Value {
        let rows = data["courses"]
            .as_array_mut()
            .map(std::mem::take)
            .unwrap_or_default();
        let (courses, pending, partial) = progress::enrich(
            client,
            self.db_path,
            self.owner,
            rows,
            self.request.force.unwrap_or(false),
        )
        .await;
        data["courses"] = Value::Array(courses);
        data["pending_count"] = json!(pending);
        data["progress_partial"] = json!(partial);
        data["progress_deferred"] = json!(false);
        data
    }

    // 仅在复核当前会话之后调用。另一次列表刷新已经提交时，较慢的进度包必须丢弃。
    pub fn commit(
        &self,
        client: &HbutClient,
        mut data: Value,
        progress_only: bool,
    ) -> Result<Value, DynError> {
        if progress_only {
            let matches = self.snapshot().is_some_and(|(current, _)| {
                data["catalog_revision"].is_string()
                    && current["catalog_revision"] == data["catalog_revision"]
            });
            if !matches {
                return Err(err_box("课程列表已更新，请重新加载"));
            }
        }
        if db::save_cache(self.db_path, CACHE_CHAOXING_COURSES, &self.key(), &data).is_err() {
            crate::hbut_session_log!("ChaoxingCourses", "课程快照写入失败");
            if data["progress_deferred"] == true {
                data["progress_deferred"] = json!(false);
                data["progress_partial"] = json!(true);
            }
        }
        if !progress_only {
            let blob = chaoxing_cookie_blob(client);
            let display_name = client
                .user_info
                .as_ref()
                .map(|item| item.student_name.clone())
                .unwrap_or_default();
            let record = platform_state_record(
                self.owner,
                PLATFORM_CHAOXING,
                true,
                parse_cookie_value(&blob, "UID").unwrap_or_default(),
                display_name,
                blob,
                json!({"course_count":data["courses"].as_array().map_or(0,Vec::len)}),
            );
            let _ = db::save_online_learning_platform_state(self.db_path, &record);
        }
        let at = data["catalog_synced_at"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(now_sync_time);
        Ok(attach_sync_time(data, &at, false))
    }

    pub fn fallback(
        &self,
        client: &HbutClient,
        error: Option<DynError>,
    ) -> Result<Value, DynError> {
        if let Some((data, time)) = self.snapshot() {
            return Ok(attach_sync_time(data, &time, true));
        }
        if let Some(error) = error {
            return Err(error);
        }
        Ok(json!({
            "success": true,
            "courses": [],
            "pending_count": 0,
            "platform_status": {
                "platform": PLATFORM_CHAOXING,
                "connected": false,
                "status": if has_chaoxing_bridge_cookie(client) { "票据待补全" } else { "未连接" },
                "offline": false,
                "message": if has_chaoxing_bridge_cookie(client) {
                    "已获取教务票据，但学习通票据补全失败，请稍后重试"
                } else {
                    "当前没有可用的学习通会话，请先在学习通登录页完成一次登录后自动同步"
                }
            }
        }))
    }
}

// 兼容后台同步，保持原先一次返回完整课程列表的调用方式。
pub async fn chaoxing_fetch_courses(
    client: &mut HbutClient,
    student_id: Option<&str>,
    force: bool,
) -> Result<Value, DynError> {
    let owner = resolve_student_id(client, student_id)?;
    let request = ChaoxingCoursesRequest {
        force: Some(force),
        ..Default::default()
    };
    let query = CourseQuery {
        owner: &owner,
        db_path: Path::new(crate::DB_FILENAME),
        request: &request,
    };
    match query.plan()? {
        CoursePlan::Cached(data) => return Ok(data),
        CoursePlan::Progress(data) => {
            let enriched = query.enrich(client, data).await;
            return query.commit(client, enriched, true);
        }
        CoursePlan::Refresh => (),
    }
    prepare_session(client, &owner, query.db_path);
    let result = match read_catalog(client).await {
        Ok(None) => recover_catalog(client, &owner).await,
        result => result,
    };
    match result {
        Ok(Some(page)) => match query.download(client, page).await {
            Ok(data) => query.commit(client, data, false),
            Err(error) => query.fallback(client, Some(error)),
        },
        Ok(None) => query.fallback(client, None),
        Err(error) => query.fallback(client, Some(error)),
    }
}
