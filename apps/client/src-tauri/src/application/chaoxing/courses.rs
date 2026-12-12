//! 普通目录读取使用客户端快照，恢复会话才借用活动客户端。
//! 目录刷新和进度读取分别串行，队列等待期间其它应用命令仍能访问客户端。

use serde_json::Value;

use super::{
    validate_chaoxing_account, verify_session, ApplicationError, ChaoxingReadService, HbutClient,
};
use crate::modules::online_learning::{
    chaoxing_courses::{ChaoxingCoursesRequest, CoursePlan, CourseQuery},
    chaoxing_session::{prepare_session, read_catalog, recover_catalog},
    chaoxing_tasks::{TaskBatch, TaskView},
    chaoxing_work::prepare_task_courses,
    shared::DynError,
};

fn unavailable(error: DynError) -> ApplicationError {
    ApplicationError::network(error.to_string())
}

impl ChaoxingReadService {
    pub(crate) async fn courses(
        &self,
        request: &ChaoxingCoursesRequest,
    ) -> Result<Value, ApplicationError> {
        self.course_snapshot(request).await.map(|(data, _)| data)
    }

    async fn course_snapshot(
        &self,
        request: &ChaoxingCoursesRequest,
    ) -> Result<(Value, HbutClient), ApplicationError> {
        let handle = self.context.client_handle();
        let (owner, session) = {
            let active = handle.read().await;
            let owner = validate_chaoxing_account(&active, request.student_id.as_deref())?;
            (owner.to_owned(), active.clone())
        };
        let query = CourseQuery {
            owner: &owner,
            db_path: self.context.db_path(),
            request,
        };
        let queued_progress = match query.plan().map_err(unavailable)? {
            CoursePlan::Cached(data) => {
                verify_session(&session, &*handle.read().await)?;
                return Ok((data, session));
            }
            CoursePlan::Progress(_) => true,
            CoursePlan::Refresh => false,
        };
        let gate = if queued_progress {
            &session.chaoxing_progress_gate
        } else {
            &session.chaoxing_catalog_gate
        };
        let _guard = gate.lock().await;
        // 锁外可能已有其它请求写入，排队后重新检查会话和快照版本。
        let (plan, mut snapshot) = {
            let active = handle.read().await;
            verify_session(&session, &active)?;
            (query.plan().map_err(unavailable)?, active.clone())
        };
        match plan {
            CoursePlan::Cached(data) => return Ok((data, snapshot)),
            CoursePlan::Progress(data) => {
                let enriched = query.enrich(&snapshot, data).await;
                // 复核批次到提交期间，不能让另一轮目录刷新插入写入。
                let active = handle.write().await;
                verify_session(&snapshot, &active)?;
                let payload = query.commit(&active, enriched, true).map_err(unavailable)?;
                return Ok((payload, snapshot));
            }
            CoursePlan::Refresh => (),
        }
        {
            let mut active = handle.write().await;
            verify_session(&snapshot, &active)?;
            prepare_session(&mut active, &owner, query.db_path);
            snapshot = active.clone();
        }
        let mut page = read_catalog(&snapshot).await;
        if matches!(page, Ok(None)) {
            let mut active = handle.write().await;
            verify_session(&snapshot, &active)?;
            page = recover_catalog(&mut active, &owner).await;
            validate_chaoxing_account(&active, Some(&owner))?;
            snapshot = active.clone();
        }
        let result = match page {
            Ok(Some(response)) => query.download(&snapshot, response).await.map(Some),
            Ok(None) => Ok(None),
            Err(error) => Err(error),
        };
        let active = handle.read().await;
        verify_session(&snapshot, &active)?;
        let data = match result {
            Ok(Some(data)) => query.commit(&active, data, false),
            Ok(None) => query.fallback(&active, None),
            Err(error) => query.fallback(&active, Some(error)),
        }
        .map_err(unavailable)?;
        Ok((data, snapshot))
    }

    pub(crate) async fn tasks(
        &self,
        requested: Option<String>,
        semester: Option<&str>,
        force: bool,
        view: TaskView,
    ) -> Result<Value, ApplicationError> {
        // 待办的 force 只刷新作业和考试。无需刷新目录，也不能触发章节进度聚合。
        let request = ChaoxingCoursesRequest {
            student_id: requested,
            catalog_only: true,
            ..Default::default()
        };
        let (payload, snapshot) = self.course_snapshot(&request).await?;
        let courses = prepare_task_courses(&payload, semester).map_err(unavailable)?;
        let batch = TaskBatch::load(&snapshot, self.context.db_path(), &courses, force)
            .await
            .map_err(unavailable)?;
        let handle = self.context.client_handle();
        let active = handle.read().await;
        verify_session(&snapshot, &active)?;
        let owner = validate_chaoxing_account(&active, request.student_id.as_deref())?;
        batch.persist(self.context.db_path(), owner);
        Ok(batch.into_response(view, semester))
    }
}
