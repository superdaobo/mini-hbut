//! 本地环回假网关、临时内存密钥、合成报告。永不访问操作系统账号或真实学校网关。
use super::{
    local_shell, same_account, sign,
    upload::{destination, http, submit, Bundle, Failure},
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine as _,
};
use mini_hbut_core::identity::device_key::DeviceKey;
use mini_hbut_core::school_verify::flow::SCHOOL_VERIFY_ORIGIN;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use wiremock::{
    matchers::{method, path},
    Mock, MockServer, Request, ResponseTemplate,
};

const STUDENT: &str = "2510999999";
const GZ: &[u8] = &[
    31, 139, 8, 0, 0, 0, 0, 0, 2, 255, 171, 174, 229, 2, 0, 6, 176, 161, 221, 3, 0, 0, 0,
];
fn bundle() -> Bundle {
    Bundle::new(
        r#"{"user_message":"合成测试"}"#.into(),
        Some(GZ.to_vec()),
        None,
    )
    .unwrap()
}
#[test]
fn login_requires_current_matching_non_demo_account() {
    assert!(same_account(true, Some(STUDENT), STUDENT));
    for (active, ram, stored) in [
        (false, Some(STUDENT), STUDENT),
        (true, None, STUDENT),
        (true, Some(STUDENT), "2510999998"),
        (true, Some("2026000001"), "2026000001"),
        (true, Some("reviewer"), "reviewer"),
    ] {
        assert!(!same_account(active, ram, stored));
    }
}
#[test]
fn base_and_webview_are_both_pinned() {
    for remote in [
        "https://example.invalid",
        "http://localhost/path",
        "http://u:p@127.0.0.1:80/",
        "http://localhost:8888/?q=1",
        "https://localhost",
        "http://localhost.example.invalid",
    ] {
        assert_eq!(
            destination(Some(remote), false).unwrap(),
            SCHOOL_VERIFY_ORIGIN
        );
        assert!(destination(Some(remote), true).is_err());
    }
    assert_eq!(
        destination(Some("http://127.0.0.1:39800/"), true).unwrap(),
        "http://127.0.0.1:39800"
    );
    let url = "tauri://localhost/".parse().unwrap();
    assert!(local_shell("main", &url, false));
    assert!(!local_shell("embedded", &url, true));
    let remote = "https://example.invalid".parse().unwrap();
    assert!(!local_shell("main", &remote, true));
    let dev = "http://localhost:5173/".parse().unwrap();
    assert!(local_shell("main", &dev, true));
    assert!(!local_shell("main", &dev, false));
}
#[test]
fn payload_limits_and_digest_are_checked_before_network() {
    assert!(Bundle::new("{}".into(), None, Some(STANDARD.encode(GZ))).is_ok());
    assert!(Bundle::new("{}".into(), Some(GZ.to_vec()), Some(String::new())).is_err());
    assert!(Bundle::new("not-json".into(), Some(GZ.to_vec()), None).is_err());
    assert_eq!(
        Bundle::new("{}".into(), Some(vec![0; 1_048_577]), None)
            .err()
            .unwrap()
            .status,
        413
    );
    assert_eq!(
        Bundle::new(
            r#"{"bundle_sha256":"wrong"}"#.into(),
            Some(GZ.to_vec()),
            None
        )
        .err()
        .unwrap()
        .code,
        "BUNDLE_SHA_MISMATCH"
    );
    assert_eq!(
        Bundle::new(
            json!({"user_message":"测".repeat(2001)}).to_string(),
            Some(GZ.to_vec()),
            None
        )
        .err()
        .unwrap()
        .code,
        "MESSAGE_TOO_LONG"
    );
}
const NONCE: &str = "11111111111111111111111111111111";
const NEXT: &str = "22222222222222222222222222222222";
const UPLOAD: &str = "/school/diagnostic-logs";
fn ok() -> ResponseTemplate {
    ResponseTemplate::new(200)
        .set_body_json(json!({"ok":true,"report_no":"R-TEST","report_id":9,"duplicate":false}))
}
fn reject(code: &str) -> ResponseTemplate {
    ResponseTemplate::new(403)
        .set_body_json(json!({"ok":false,"code":code,"message":"do-not-reflect"}))
}
async fn nonce(server: &MockServer, change: bool) {
    let seen = AtomicUsize::new(0);
    Mock::given(method("POST"))
        .and(path(format!("{UPLOAD}/nonce")))
        .respond_with(move |_: &Request| {
            let i = seen.fetch_add(1, Ordering::Relaxed);
            ResponseTemplate::new(200)
                .set_body_json(json!({"ok":true,"nonce":if i==0||!change {NONCE}else{NEXT}}))
        })
        .mount(server)
        .await;
}
#[tokio::test]
async fn binding_runs_once_reissues_nonce_and_posts_a_verifiable_proof() {
    let server = MockServer::start().await;
    nonce(&server, true).await;
    let posts = AtomicUsize::new(0);
    Mock::given(method("POST"))
        .and(path(UPLOAD))
        .respond_with(move |_: &Request| {
            if posts.fetch_add(1, Ordering::Relaxed) == 0 {
                reject("DIAG_BINDING_REQUIRED")
            } else {
                ok()
            }
        })
        .mount(&server)
        .await;
    let key = DeviceKey::generate();
    let base = server.uri();
    let verified = AtomicUsize::new(0);
    use mini_hbut_core::school_verify::flow::{VerifyInput, NONCE_PATH, VERIFY_PATH};
    Mock::given(method("POST"))
        .and(path(NONCE_PATH))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"ok":true,"nonce":"33333333333333333333333333333333"})),
        )
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path(VERIFY_PATH))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"ok":true,"status":"verified","casdoor":"pending"})),
        )
        .expect(1)
        .mount(&server)
        .await;
    let school = VerifyInput {
        student_id: STUDENT.into(),
        student_name: "测试".into(),
        campus_cookie: String::new(),
    };
    let client = http(&base).unwrap();
    let result = submit(
        &client,
        &base,
        &bundle(),
        &key,
        STUDENT,
        true,
        || async { true },
        || async {
            verified.fetch_add(1, Ordering::Relaxed);
            super::upload::bind(&client, &base, &key, &school).await
        },
    )
    .await
    .unwrap();
    assert_eq!(verified.load(Ordering::Relaxed), 1);
    assert_eq!(result["report_no"], "R-TEST");
    assert_eq!(result["auth_via"], "school_verify");
    let requests = server.received_requests().await.unwrap();
    assert_eq!(requests.len(), 6);
    for (i, n) in [(1, NONCE), (5, NEXT)] {
        let req = &requests[i];
        let h = |name: &str| req.headers.get(name).unwrap().to_str().unwrap().to_owned();
        assert_eq!(h("X-Diag-Nonce"), n);
        assert_eq!(h("X-Diag-Alg"), "ed25519");
        assert_eq!(h("X-Diag-Student-Id"), STUDENT);
        let jwk = h("X-Diag-Public-Key-Jwk");
        let kh = sign::sha(jwk.as_bytes());
        assert_eq!(h("X-Diag-Key-Hash"), kh);
        let canonical = format!(
            "diag-upload-v1|{}|{STUDENT}|{kh}|{n}|{}|{}",
            h("X-Diag-Device-Id"),
            h("X-Diag-Ts"),
            sign::sha(GZ)
        );
        let sig: [u8; 64] = URL_SAFE_NO_PAD
            .decode(h("X-Diag-Signature"))
            .unwrap()
            .try_into()
            .unwrap();
        let public: Value = serde_json::from_str(&jwk).unwrap();
        DeviceKey::verify_with_public_key(
            public["x"].as_str().unwrap(),
            canonical.as_bytes(),
            &sig,
        )
        .unwrap();
        let body = String::from_utf8_lossy(&req.body);
        assert!(body.contains(r#"name="bundle""#) && body.contains(r#"name="meta""#));
        assert!(body.contains("合成测试"));
        assert!(req.body.windows(GZ.len()).any(|part| part == GZ));
    }
}
#[tokio::test]
async fn school_binding_accepts_pending_and_failed_casdoor_without_an_identity_profile() {
    use mini_hbut_core::school_verify::flow::{VerifyInput, NONCE_PATH, VERIFY_PATH};
    for casdoor in ["pending", "failed"] {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(json!({"ok":true,"nonce":NONCE})),
            )
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(method("POST")).and(path(VERIFY_PATH)).respond_with(ResponseTemplate::new(200).set_body_json(json!({"ok":true,"status":"verified","casdoor":casdoor,"casdoor_profile_synced":false}))).expect(1).mount(&server).await;
        let base = server.uri();
        super::upload::bind(
            &http(&base).unwrap(),
            &base,
            &DeviceKey::generate(),
            &VerifyInput {
                student_id: STUDENT.into(),
                student_name: "测试".into(),
                campus_cookie: String::new(),
            },
        )
        .await
        .unwrap();
        let req = server.received_requests().await.unwrap();
        assert!(req[1]
            .body_json::<Value>()
            .unwrap()
            .get("campus_cookie")
            .is_none());
    }
}
#[tokio::test]
async fn only_binding_required_retries_never_twice_or_with_reused_nonce() {
    for (code, auto, change, v, p, expect) in [
        (
            "DIAG_BINDING_REQUIRED",
            false,
            true,
            0,
            1,
            "DIAG_BINDING_REQUIRED",
        ),
        (
            "DIAG_DEVICE_REVOKED",
            true,
            true,
            0,
            1,
            "DIAG_DEVICE_REVOKED",
        ),
        (
            "DIAG_BINDING_REQUIRED",
            true,
            true,
            1,
            2,
            "DIAG_BINDING_REQUIRED",
        ),
        (
            "DIAG_BINDING_REQUIRED",
            true,
            false,
            1,
            1,
            "DIAG_AUTH_FAILED",
        ),
    ] {
        let server = MockServer::start().await;
        nonce(&server, change).await;
        Mock::given(method("POST"))
            .and(path(UPLOAD))
            .respond_with(reject(code))
            .expect(p)
            .mount(&server)
            .await;
        let tries = AtomicUsize::new(0);
        let url = server.uri();
        let e = submit(
            &http(&url).unwrap(),
            &url,
            &bundle(),
            &DeviceKey::generate(),
            STUDENT,
            auto,
            || async { true },
            || async {
                tries.fetch_add(1, Ordering::Relaxed);
                Ok(())
            },
        )
        .await
        .unwrap_err();
        assert_eq!(e.code, expect);
        assert_eq!(tries.load(Ordering::Relaxed), v);
        assert!(!e.json().to_string().contains("do-not-reflect"));
    }
}
#[tokio::test]
async fn account_switch_after_nonce_aborts_post() {
    let server = MockServer::start().await;
    nonce(&server, false).await;
    let seen = AtomicUsize::new(0);
    let url = server.uri();
    let e = submit(
        &http(&url).unwrap(),
        &url,
        &bundle(),
        &DeviceKey::generate(),
        STUDENT,
        true,
        || async { seen.fetch_add(1, Ordering::Relaxed) == 0 },
        || async { panic!("不该补核验") },
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, "DIAG_NO_LOCAL_LOGIN");
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
}
#[tokio::test]
async fn bound_device_returns_duplicate_without_verification() {
    let server = MockServer::start().await;
    nonce(&server, false).await;
    Mock::given(method("POST"))
        .and(path(UPLOAD))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(
                json!({"ok":true,"report_no":"R-SAME","report_id":5,"duplicate":true}),
            ),
        )
        .mount(&server)
        .await;
    let url = server.uri();
    let r = submit(
        &http(&url).unwrap(),
        &url,
        &bundle(),
        &DeviceKey::generate(),
        STUDENT,
        true,
        || async { true },
        || async { Err(Failure::no_session()) },
    )
    .await
    .unwrap();
    assert_eq!(r["duplicate"], true);
    assert_eq!(r["auth_via"], "existing_binding");
}
#[tokio::test]
async fn redirects_do_not_forward_signed_multipart() {
    let server = MockServer::start().await;
    nonce(&server, false).await;
    let other = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(UPLOAD))
        .respond_with(ResponseTemplate::new(307).insert_header("Location", other.uri().as_str()))
        .mount(&server)
        .await;
    let url = server.uri();
    let e = submit(
        &http(&url).unwrap(),
        &url,
        &bundle(),
        &DeviceKey::generate(),
        STUDENT,
        true,
        || async { true },
        || async { Err(Failure::no_session()) },
    )
    .await
    .unwrap_err();
    assert_eq!(e.status, 307);
    assert!(other.received_requests().await.unwrap().is_empty());
}

/// Optional inter-repository contract. Only a numeric synthetic loopback port is accepted.
/// The gateway fixture provides a public reverse-verification vector; no OS keyring is used.
#[tokio::test]
#[ignore = "run via the gateway tests/test_wave2_integration.py with a loopback fixture"]
async fn wave2_loopback_upload() {
    use mini_hbut_core::school_verify::flow::VerifyInput;
    let port: u16 = std::env::var("MH_INT_LOOPBACK_PORT")
        .unwrap()
        .parse()
        .unwrap();
    let base = format!("http://127.0.0.1:{port}");
    let data: Value =
        serde_json::from_str(&std::env::var("MH_INT_PUBLIC_FIXTURE").unwrap()).unwrap();
    let signature: [u8; 64] = URL_SAFE_NO_PAD
        .decode(data["signature"].as_str().unwrap())
        .unwrap()
        .try_into()
        .unwrap();
    let compact = data["jwk"].as_str().unwrap();
    let jwk: Value = serde_json::from_str(compact).unwrap();
    assert_eq!(sign::sha(compact.as_bytes()), data["key_hash"]);
    let canonical = format!(
        "diag-upload-v1|int-device|9900000101|{}|{}|12|{}",
        data["key_hash"].as_str().unwrap(),
        "1".repeat(32),
        sign::sha(b"reverse-contract")
    );
    assert_eq!(data["canonical"], canonical);
    DeviceKey::verify_with_public_key(jwk["x"].as_str().unwrap(), canonical.as_bytes(), &signature)
        .unwrap();
    let input = VerifyInput {
        student_id: "9900000101".into(),
        student_name: "端点同学".into(),
        campus_cookie: "JSESSIONID=LOCAL_FIXTURE_ONLY; route=fixture".into(),
    };
    let key = DeviceKey::generate();
    let client = http(&base).unwrap();
    let bundle = Bundle::new(
        data["meta"].to_string(),
        None,
        Some(data["gzip"].as_str().unwrap().to_owned()),
    )
    .unwrap();
    let submit_once = || {
        submit(
            &client,
            &base,
            &bundle,
            &key,
            &input.student_id,
            true,
            || async { true },
            || super::upload::bind(&client, &base, &key, &input),
        )
    };
    let first = submit_once().await.unwrap();
    assert_eq!(first["auth_via"], "school_verify");
    assert_eq!(first["duplicate"], false);
    let second = submit_once().await.unwrap();
    assert_eq!(second["auth_via"], "existing_binding");
    assert_eq!(second["duplicate"], true);
    assert_eq!(first["report_no"], second["report_no"]);
    println!("WP_INT_RECEIPT={}", first["report_no"].as_str().unwrap());
}
