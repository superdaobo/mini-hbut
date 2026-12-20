//! 使用隔离的 SQLite 文件和离线目录检查会话、续读与并发边界。

use std::sync::Arc;

use serde_json::json;
use tokio::sync::RwLock;

use super::{ApplicationContext, ChaoxingReadService, HbutClient};
use crate::{
    db,
    modules::online_learning::{
        chaoxing_courses::{ChaoxingCoursesRequest, CourseQuery},
        shared::{CACHE_CHAOXING_COURSES, CACHE_CHAOXING_PROGRESS},
    },
};

fn fixture() -> (tempfile::TempDir, ChaoxingReadService) {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("catalog.db");
    db::init_db(&path).unwrap();
    let mut client = HbutClient::new_unhydrated().unwrap();
    client.last_username = Some("sample".into());
    let service = ChaoxingReadService::new(ApplicationContext::new(
        Arc::new(RwLock::new(client)),
        &path,
    ));
    (tmp, service)
}

fn seed(service: &ChaoxingReadService, revision: &str) {
    let path = service.context.db_path();
    let payload = json!({
        "schema":3, "catalog_revision":revision, "progress_deferred":true,
        "catalog_synced_at":"2026-02-03T01:02:03+08:00",
        "courses":[{"course_id":"c","clazz_id":"z","cpi":"a","role_type":3}]
    });
    db::save_cache(path, CACHE_CHAOXING_COURSES, "sample:courses", &payload).unwrap();
    db::save_cache(
        path,
        CACHE_CHAOXING_PROGRESS,
        "sample:progress:c:z",
        &json!({
            "course_id":"c","clazz_id":"z","cpi":"a","progress_partial":false,
            "task_total":9,"task_passed":2,"total_nodes":5,"completed_nodes":1,
        }),
    )
    .unwrap();
}

fn continuation(revision: &str) -> ChaoxingCoursesRequest {
    ChaoxingCoursesRequest {
        progress_for: Some(revision.into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn catalog_and_progress_consume_the_same_revision_offline() {
    let (_tmp, service) = fixture();
    seed(&service, "one");
    let req = ChaoxingCoursesRequest {
        catalog_only: true,
        ..Default::default()
    };
    let cached = service.courses(&req).await.unwrap();
    assert_eq!(cached["cached"], true);
    assert_eq!(cached["progress_deferred"], true);
    assert_eq!(cached["catalog_revision"], "one");
    assert!(service.courses(&continuation("missing")).await.is_err());
    let complete = service.courses(&continuation("one")).await.unwrap();
    assert_eq!(complete["progress_deferred"], false);
    assert_eq!(complete["progress_partial"], false);
    assert_eq!(complete["pending_count"], 4);
    assert_eq!(complete["courses"][0]["progress_rate"], 20.);
    assert_eq!(complete["sync_time"], cached["sync_time"]);
    let again = service.courses(&continuation("one")).await.unwrap();
    assert_eq!(again["cached"], true);
    assert_eq!(again["courses"], complete["courses"]);
    let (exact, _) = db::get_cache(
        service.context.db_path(),
        CACHE_CHAOXING_PROGRESS,
        "sample:progress:c:z",
    )
    .unwrap()
    .unwrap();
    assert_eq!(exact["task_total"], 9);
}

#[tokio::test]
async fn progress_cannot_replace_a_new_catalog_even_for_the_same_account() {
    let (_tmp, service) = fixture();
    seed(&service, "first");
    let req = ChaoxingCoursesRequest {
        catalog_only: true,
        ..Default::default()
    };
    let first = service.courses(&req).await.unwrap();
    seed(&service, "newer");
    let query = CourseQuery {
        owner: "sample",
        db_path: service.context.db_path(),
        request: &req,
    };
    let handle = service.context.client_handle();
    assert!(query.commit(&*handle.read().await, first, true).is_err());
    assert_eq!(
        service.courses(&req).await.unwrap()["catalog_revision"],
        "newer"
    );
    let active = handle.read().await;
    let offline = query.fallback(&active, None).unwrap();
    assert_eq!(offline["offline"], true);
    assert_eq!(offline["catalog_revision"], "newer");
}

#[tokio::test]
async fn waiting_for_progress_leaves_account_switch_and_directory_access_unblocked() {
    let (_tmp, service) = fixture();
    seed(&service, "first");
    let handle = service.context.client_handle();
    let gate = handle.read().await.chaoxing_progress_gate.clone();
    let guard = gate.lock().await;
    let progress = continuation("first");
    let read = service.courses(&progress);
    tokio::pin!(read);
    assert!(futures::poll!(read.as_mut()).is_pending());
    let req = ChaoxingCoursesRequest {
        catalog_only: true,
        ..Default::default()
    };
    assert_eq!(
        service.courses(&req).await.unwrap()["catalog_revision"],
        "first"
    );
    handle
        .try_write()
        .expect("排队时不占用应用锁")
        .last_username = Some("other".into());
    drop(guard);
    assert!(read.await.is_err());
    assert!(service.courses(&progress).await.is_err());
    assert!(db::get_cache(
        service.context.db_path(),
        CACHE_CHAOXING_COURSES,
        "other:courses"
    )
    .unwrap()
    .is_none());
}

#[tokio::test]
async fn old_clients_can_still_request_everything_and_unknown_revisions_do_not_fetch() {
    let (_tmp, service) = fixture();
    let legacy: ChaoxingCoursesRequest = serde_json::from_value(json!({"force":false})).unwrap();
    assert!(service.courses(&continuation("no-cache")).await.is_err());
    assert!(service.courses(&continuation("")).await.is_err());
    seed(&service, "offline");
    let result = service.courses(&legacy).await.unwrap();
    assert_eq!(result["pending_count"], 4);
    assert_eq!(result["progress_deferred"], false);
}
