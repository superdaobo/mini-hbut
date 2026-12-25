use super::*;
use crate::http_client::HbutClient;
use crate::ports::CorePorts;
use chrono::NaiveDate;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::RwLock;

#[test]
fn local_proof_is_bound_to_the_path_time_and_agent_token() {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use ring::hmac;
    let token = "cd".repeat(32);
    let nonce = "ab".repeat(16);
    let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
    let message = format!("mini-hbut-agenda-v1\nGET\n/local/exams\n123\n{nonce}");
    let tag = URL_SAFE_NO_PAD.encode(hmac::sign(&key, message.as_bytes()).as_ref());
    let mut headers = HeaderMap::new();
    headers.insert(
        "authorization",
        format!("LocalAgenda 123.{nonce}.{tag}").parse().unwrap(),
    );
    let valid =
        |kind, now, expected| proof::Access::authorize(&headers, expected, kind, now).is_ok();
    assert!(valid(Kind::Exams, 123, Some(&token)));
    assert!(!valid(Kind::Timetable, 123, Some(&token)));
    assert!(!valid(Kind::Exams, 123, Some("other")));
    assert!(!valid(Kind::Exams, 123, None));
    assert!(!valid(Kind::Exams, 122, Some(&token)));
    assert!(!valid(Kind::Exams, 134, Some(&token)));
    assert!(ensure_local_data_auth(&headers, Some(&token)).is_err());
}

fn db(state: &HttpState) -> PathBuf {
    state.ports.paths.db_path().unwrap()
}

fn fixture() -> (tempfile::TempDir, HttpState) {
    let temp = tempfile::tempdir().expect("临时目录");
    let mut client = HbutClient::new_unhydrated().expect("创建无会话测试客户端");
    client.user_info = Some(crate::UserInfo {
        student_id: "fixture".to_owned(),
        ..Default::default()
    });
    let state = HttpState::new(
        Arc::new(RwLock::new(client)),
        None,
        Arc::from("unrelated"),
        Some(Arc::from("ab".repeat(32))),
        Arc::new(CorePorts::for_testing(temp.path())),
        Vec::new(),
    );
    assert!(db(&state).starts_with(temp.path()));
    crate::db::init_db(db(&state)).expect("初始化测试库");
    (temp, state)
}

async fn serve(state: HttpState) -> std::net::SocketAddr {
    let router = crate::http_server::build_service_router(state, false);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    addr
}

fn seed(state: &HttpState, table: &str, key: &str, payload: Value) {
    crate::db::save_cache(db(state), table, key, &payload).unwrap();
}

#[tokio::test]
async fn local_agenda_requires_local_token_login_and_read_only_requests() {
    let (_temp, state) = fixture();
    let addr = serve(state.clone()).await;
    let http = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    let auth = format!("LocalToken {}", state.local_agent_token.as_deref().unwrap());
    for path in ["/local/exams", "/local/timetable"] {
        let url = format!("http://{addr}{path}");
        for value in ["", "LocalToken wrong", "Bearer unrelated"] {
            let response = http
                .get(&url)
                .header("authorization", value)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(
                response.json::<Value>().await.unwrap(),
                json!({"error":"LOCAL_TOKEN_INVALID"})
            );
        }
        let get = || http.get(&url).header("authorization", &auth);
        assert_eq!(
            get()
                .header("origin", "https://other.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
        assert!(!http
            .post(&url)
            .header("authorization", &auth)
            .send()
            .await
            .unwrap()
            .status()
            .is_success());
        let empty = get().send().await.unwrap();
        assert_eq!(empty.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            empty.json::<Value>().await.unwrap(),
            json!({"error":"NO_LOCAL_DATA"})
        );
    }
    let url = format!("http://{addr}/local/exams");
    state.client.write().await.user_info.as_mut().unwrap().role =
        crate::domain::auth::IdentityRole::Teacher;
    assert_eq!(
        http.get(&url)
            .header("authorization", &auth)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    state.client.write().await.user_info = None;
    let response = http
        .get(&url)
        .header("authorization", &auth)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        response.json::<Value>().await.unwrap(),
        json!({"error":"NOT_LOGGED_IN"})
    );
}

#[tokio::test]
async fn local_exams_only_return_the_active_accounts_allowed_fields() {
    let (_temp, state) = fixture();
    let own = json!({
        "success": true, "sync_time": "2026-12-05T08:20:00+08:00",
        "data": [{"course_name":"测试课程", "date":"2026-12-28", "start_time":"08:00",
            "end_time":"10:00", "seat_number":"private", "location":"测试教室", "other":"secret"}]
    });
    seed(&state, "exams_cache", "fixture:current", own);
    seed(
        &state,
        "exams_cache",
        "other:current",
        json!({"success":true, "data":[{"course_name":"其他账号"}]}),
    );
    let before = crate::db::get_cache(&db(&state), "exams_cache", "fixture:current").unwrap();
    let addr = serve(state.clone()).await;
    let response = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap()
        .get(format!("http://{addr}/local/exams?student_id=other"))
        .header(
            "authorization",
            format!("LocalToken {}", state.local_agent_token.as_deref().unwrap()),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = response.json::<Value>().await.unwrap();
    assert_eq!(
        body["data"],
        json!({
            "success":true,"sync_time":"2026-12-05T08:20:00+08:00","meta":{"semester":null},"offline":false,
            "data":[{"course_name":"测试课程","date":"2026-12-28","start_time":"08:00","end_time":"10:00","location":"测试教室"}]
        })
    );
    assert_eq!(
        crate::db::get_cache(&db(&state), "exams_cache", "fixture:current").unwrap(),
        before
    );
}

#[test]
fn term_snapshots_use_original_times_and_a_new_empty_result_is_authoritative() {
    let (_temp, state) = fixture();
    let today = NaiveDate::from_ymd_opt(2026, 8, 29).unwrap();
    let load = |kind| {
        cached_agenda(&db(&state), "fixture", kind, today)
            .unwrap()
            .unwrap()
    };
    let early = "2026-08-29T02:00:00+08:00";
    let later = "2026-08-29T00:00:00Z";
    let payload = |name: &str, stamp: &str| {
        json!({
            "success":true, "meta":{"semester":"2026-2027-1"}, "sync_time":stamp, "data":[{"name": name}]
        })
    };
    seed(&state, "schedule_cache", "fixture", payload("旧课", early));
    seed(
        &state,
        "schedule_cache",
        "fixture:2026-2027-1",
        payload("新课", later),
    );
    assert_eq!(load(Kind::Timetable)["data"][0]["name"], "新课");
    seed(
        &state,
        "exams_cache",
        "fixture:current",
        json!({"success":true,"sync_time":early,"data":[{"course_name":"已取消"}]}),
    );
    seed(
        &state,
        "exams_cache",
        "fixture:2026-2027-1",
        json!({"success":true,"sync_time":later,"data":[]}),
    );
    let exams = load(Kind::Exams);
    assert_eq!(exams["data"], json!([]));
    assert_eq!(exams["meta"]["semester"], "2026-2027-1");
    seed(
        &state,
        "exams_cache",
        "fixture:current",
        json!({"success":true,"sync_time":"2026-08-29T01:30:00Z","data":[{"course_name":"新排考"}]}),
    );
    assert_eq!(load(Kind::Exams)["data"][0]["course_name"], "新排考");
    assert!(cached_agenda(&db(&state), "other", Kind::Exams, today)
        .unwrap()
        .is_none());
}

#[test]
fn an_expired_default_term_does_not_hide_new_data_or_create_missing_databases() {
    let (temp, state) = fixture();
    let today = NaiveDate::from_ymd_opt(2026, 10, 5).unwrap();
    let missing = temp.path().join("absent.db");
    assert!(cached_agenda(&missing, "fixture", Kind::Exams, today).is_err());
    assert!(!missing.exists());
    seed(
        &state,
        "schedule_cache",
        "fixture",
        json!({
            "success":true, "meta":{"semester":"2025-2026-2","end_date":"2026-07-05"}, "data":[]
        }),
    );
    seed(
        &state,
        "schedule_cache",
        "fixture:2026-2027-1",
        json!({
            "success":true, "meta":{"semester":"2026-2027-1"}, "data":[{"name":"本学期"}]
        }),
    );
    seed(
        &state,
        "exams_cache",
        "fixture:",
        json!({"success":true,"data":[{"course_name":"旧缓存"}]}),
    );
    let load = |kind| {
        cached_agenda(&db(&state), "fixture", kind, today)
            .unwrap()
            .unwrap()
    };
    assert_eq!(load(Kind::Timetable)["data"][0]["name"], "本学期");
    assert_eq!(load(Kind::Exams)["data"][0]["course_name"], "旧缓存");
    seed(
        &state,
        "exams_cache",
        "fixture:2026-2027-1",
        json!({"success":true,"data":[]}),
    );
    assert_eq!(load(Kind::Exams)["data"], json!([]));
}

#[test]
fn corrupt_timetable_is_not_an_empty_schedule_and_does_not_hide_exams() {
    let (_temp, state) = fixture();
    let today = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
    seed(
        &state,
        "schedule_cache",
        "fixture",
        json!({"success":false}),
    );
    seed(
        &state,
        "exams_cache",
        "fixture:current",
        json!({"success":true,"data":[{"course_name":"测试排考"}]}),
    );
    assert!(cached_agenda(&db(&state), "fixture", Kind::Timetable, today).is_err());
    let result = cached_agenda(&db(&state), "fixture", Kind::Exams, today)
        .unwrap()
        .unwrap();
    assert_eq!(result["data"][0]["course_name"], "测试排考");
}

/// 在隔离数据库、随机回环端口与独立 MCP 子进程间验证真正的请求和响应。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "需要先在 tools/mini-hbut-mcp 执行 npm ci 和 npm run build"]
async fn mcp_native_smoke() {
    let (temp, state) = fixture();
    let file = temp.path().join("fixture-token");
    std::fs::write(&file, state.local_agent_token.as_deref().unwrap()).unwrap();
    seed(
        &state,
        "schedule_cache",
        "fixture",
        json!({
            "success":true, "meta":{"semester":"2026-2027-1","start_date":"2026-08-31","total_weeks":20},
            "data":[{"name":"离线模拟课","period":1,"djs":2,"weekday":1,"weeks":[2],"teacher":"private",
                "class_name":"private","location":"private"}]
        }),
    );
    seed(
        &state,
        "exams_cache",
        "fixture:current",
        json!({
            "success":true, "data":[{"course_name":"离线模拟考","date":"2026-09-10","start_time":"08:30",
                "end_time":"10:30","seat_number":"private","location":"private"}]
        }),
    );
    let addr = serve(state).await;
    let status = std::process::Command::new("node")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools/mini-hbut-mcp"))
        .arg("test/native-smoke.mjs")
        .env("HBUT_LOCAL_AGENT_TOKEN_PATH", file)
        .env("HBUT_HTTP_BRIDGE_PORT", addr.port().to_string())
        .status()
        .expect("需安装 Node.js");
    assert!(status.success());
}
