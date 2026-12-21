use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::Value;
use tokio::sync::RwLock;

use crate::db;
use crate::http_client::HbutClient;
use crate::ports::CorePorts;

use super::{
    media_capability, normalize_scheme_uri, InMemorySchemeBridge, SchemeRequest,
    DEFAULT_HARMONY_SCHEME_ORIGIN,
};

fn build_test_bridge() -> (InMemorySchemeBridge, tempfile::TempDir) {
    let temp = tempfile::tempdir().expect("tempdir");
    let ports = Arc::new(CorePorts::for_testing(temp.path()));
    let db_path = ports.paths.db_path().expect("db_path");
    db::init_db(&db_path).expect("init_db");
    let client = Arc::new(RwLock::new(
        HbutClient::new_unhydrated().expect("unhydrated client"),
    ));
    let bridge = InMemorySchemeBridge::with_token(
        client,
        ports,
        Arc::<str>::from("test-scheme-bridge-token"),
        vec!["https://app.example.test".to_string()],
    );
    (bridge, temp)
}

#[test]
fn normalize_scheme_uri_strips_origin_bridge_prefix_and_fragment() {
    assert_eq!(
        normalize_scheme_uri("minihbut-app://localhost/health").expect("ok"),
        "/health"
    );
    assert_eq!(
        normalize_scheme_uri("minihbut-app://localhost/bridge/health?ping=1#top").expect("ok"),
        "/health?ping=1"
    );
    assert_eq!(
        normalize_scheme_uri("/api-bridge/exports/demo.ics").expect("ok"),
        "/exports/demo.ics"
    );
    assert_eq!(
        normalize_scheme_uri("/exports/%2e%2e/secret").expect("ok"),
        "/exports/%2e%2e/secret"
    );
    assert!(normalize_scheme_uri("").is_err());
    assert!(normalize_scheme_uri("relative/path").is_err());
}

#[tokio::test]
async fn health_is_public_and_works_via_in_memory_oneshot() {
    let (bridge, _temp) = build_test_bridge();

    let resp = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "minihbut-app://localhost/bridge/health".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("dispatch health");

    assert_eq!(resp.status, 200);
    assert!(resp.content_type.contains("application/json"));
    let body = resp.decode_body().expect("decode");
    let json: Value = serde_json::from_slice(&body).expect("json");
    assert_eq!(json["success"], Value::Bool(true));

    let head = bridge
        .dispatch(SchemeRequest {
            method: "HEAD".to_string(),
            path: "/health".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("head health");
    assert_eq!(head.status, 200);
}

#[tokio::test]
async fn protected_route_enforces_token_and_rejects_untrusted_origin() {
    let (bridge, _temp) = build_test_bridge();

    // 1. 仅携带可信 Origin 但无令牌 → 401 且带 x-hbut-bridge-session: rejected
    let mut only_origin = BTreeMap::new();
    only_origin.insert(
        "Origin".to_string(),
        DEFAULT_HARMONY_SCHEME_ORIGIN.to_string(),
    );
    let unauth = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/semesters".to_string(),
            headers: only_origin,
            body_base64: None,
            body: None,
        })
        .await
        .expect("unauth");
    assert_eq!(unauth.status, 401);
    assert_eq!(
        unauth
            .headers
            .get("x-hbut-bridge-session")
            .map(String::as_str),
        Some("rejected")
    );

    // 2. 携带显式恶意 Origin（即使令牌正确）→ 403
    let mut hostile = BTreeMap::new();
    hostile.insert("Origin".to_string(), "https://attacker.evil".to_string());
    hostile.insert(
        "Authorization".to_string(),
        format!("Bearer {}", bridge.bridge_token()),
    );
    let forbidden = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/semesters".to_string(),
            headers: hostile,
            body_base64: None,
            body: None,
        })
        .await
        .expect("forbidden");
    assert_eq!(forbidden.status, 403);

    // 3. 合法可信 Origin + 正确令牌 → 200 并返回真实学期列表
    let mut authed = BTreeMap::new();
    authed.insert(
        "Origin".to_string(),
        DEFAULT_HARMONY_SCHEME_ORIGIN.to_string(),
    );
    authed.insert(
        "x-local-token".to_string(),
        bridge.bridge_token().to_string(),
    );
    let ok = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/semesters".to_string(),
            headers: authed,
            body_base64: None,
            body: None,
        })
        .await
        .expect("authed");
    assert_eq!(ok.status, 200);
    let json: Value = serde_json::from_slice(&ok.decode_body().expect("decode")).expect("json");
    assert_eq!(json["success"], Value::Bool(true));
    assert!(json["data"]["semesters"]
        .as_array()
        .is_some_and(|arr| !arr.is_empty()));
}

#[tokio::test]
async fn exports_route_serves_ics_and_blocks_traversal() {
    let (bridge, temp) = build_test_bridge();
    let export_dir = temp.path().join("cache").join("exports");
    std::fs::create_dir_all(&export_dir).expect("mkdir exports");
    std::fs::write(
        export_dir.join("schedule_demo.ics"),
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
    )
    .expect("write ics");

    let ok = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/exports/schedule_demo.ics".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("export ok");
    assert_eq!(ok.status, 200);
    assert_eq!(ok.content_type, "text/calendar; charset=utf-8");
    let text = String::from_utf8(ok.decode_body().expect("decode")).expect("utf8");
    assert!(text.contains("BEGIN:VCALENDAR"));

    // 百分号编码穿越必须 fail closed 归入 Protected → 401
    let traversal = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/exports/%2e%2e/grades.db".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("traversal");
    assert_eq!(traversal.status, 401);

    // 不存在的导出文件 → 404
    let missing = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/exports/not_exist.ics".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("missing");
    assert_eq!(missing.status, 404);
}

#[tokio::test]
async fn reserve_embed_and_video_proxy_enforce_security_boundaries() {
    let (bridge, _temp) = build_test_bridge();

    // 1. reserve-embed 写方法无 Origin → 401；恶意 Origin → 403
    let unauth_post = bridge
        .dispatch(SchemeRequest {
            method: "POST".to_string(),
            path: "/reserve-embed/data/apps/seatengine/submit".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: Some("{}".to_string()),
        })
        .await
        .expect("unauth post");
    assert_eq!(unauth_post.status, 401);

    let mut hostile = BTreeMap::new();
    hostile.insert("Origin".to_string(), "https://evil.example".to_string());
    let hostile_post = bridge
        .dispatch(SchemeRequest {
            method: "POST".to_string(),
            path: "/reserve-embed/data/apps/seatengine/submit".to_string(),
            headers: hostile,
            body_base64: None,
            body: Some("{}".to_string()),
        })
        .await
        .expect("hostile post");
    assert_eq!(hostile_post.status, 403);

    // 2. /proxy/video SSRF 非白名单域名直接 400
    let ssrf = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: "/proxy/video?url=http%3A%2F%2F127.0.0.1%3A8080%2Fsecret".to_string(),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("ssrf");
    assert_eq!(ssrf.status, 400);

    // 3. /proxy/video 合法域名但缺令牌与能力串 → 401
    let target = "https://s1.chaoxing.com/video/demo.mp4";
    let encoded_target = urlencoding::encode(target);
    let no_cap = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: format!("/proxy/video?url={encoded_target}"),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("no cap");
    assert_eq!(no_cap.status, 401);

    // 4. 过期能力串 → 401
    let expired_cap = media_capability(bridge.bridge_token(), target, 100);
    let expired_resp = bridge
        .dispatch(SchemeRequest {
            method: "GET".to_string(),
            path: format!("/proxy/video?url={encoded_target}&exp=100&cap={expired_cap}"),
            headers: BTreeMap::new(),
            body_base64: None,
            body: None,
        })
        .await
        .expect("expired cap");
    assert_eq!(expired_resp.status, 401);
}
