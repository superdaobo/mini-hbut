use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ed25519_dalek::{Signer, SigningKey};
use hbut_hotfix::Build;
use serde_json::json;
use sha2::{Digest, Sha256};
use wiremock::{
    matchers::{method, path},
    Mock, MockServer, ResponseTemplate,
};

fn client() -> Client {
    Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap()
}

#[tokio::test]
async fn redirects_missing_truncated_and_oversized_responses_are_not_accepted_as_updates() {
    let server = MockServer::start().await;
    for (name, response) in [
        ("missing", ResponseTemplate::new(404)),
        (
            "redirect",
            ResponseTemplate::new(302).insert_header("Location", "/other"),
        ),
        (
            "oversized",
            ResponseTemplate::new(200).set_body_bytes(b"abcde"),
        ),
        ("partial", ResponseTemplate::new(206).set_body_bytes(b"ab")),
    ] {
        Mock::given(method("GET"))
            .and(path(format!("/{name}")))
            .respond_with(response)
            .mount(&server)
            .await;
        let got = get(&client(), &format!("{}/{name}", server.uri()), 4).await;
        if name == "missing" {
            assert_eq!(got, Ok(None));
        } else {
            assert_eq!(got, Err(()));
        }
    }
    assert_eq!(server.received_requests().await.unwrap().len(), 4);
}

fn fixture(dir: &std::path::Path, body: &[u8]) -> (Store, String, serde_json::Value) {
    let signing = SigningKey::from_bytes(&rand::random());
    let key = B64.encode(signing.verifying_key().as_bytes());
    let name = "/assets/index-AAAAAAAA.js";
    let build = Build::new("android-aarch64", "1.5.0", [name], &key).unwrap();
    let digest = format!("{:x}", Sha256::digest(body));
    let payload = serde_json::to_vec(&json!({
        "platform":"android-aarch64","version":"1.5.0","seq":3,"action":"apply",
        "size":body.len(),"base":format!("{:x}", Sha256::digest(name.as_bytes())),
        "sha256":digest,"output_sha256":digest
    }))
    .unwrap();
    let signature = signing.sign(&[b"mini-hbut-shell-v1\n".as_slice(), &payload].concat());
    let manifest = json!({
        "payload": B64.encode(payload), "signature":B64.encode(signature.to_bytes())
    });
    (Store::new(build, dir), digest, manifest)
}

async fn serve(
    server: &MockServer,
    prefix: &str,
    manifest: &serde_json::Value,
    digest: &str,
    body: &[u8],
) {
    Mock::given(path(format!("{prefix}/latest.json")))
        .respond_with(ResponseTemplate::new(200).set_body_json(manifest))
        .mount(server)
        .await;
    Mock::given(path(format!("{prefix}/{digest}.bin")))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(body))
        .mount(server)
        .await;
}

#[tokio::test]
async fn damaged_downloads_retry_the_backup_in_the_same_check() {
    let dir = tempfile::tempdir().unwrap();
    let body = b"mock";
    let (store, digest, manifest) = fixture(dir.path(), body);
    let primary = MockServer::start().await;
    let backup = MockServer::start().await;
    let prefix = format!("/{}", store.directory());
    let client = client();
    serve(&backup, &prefix, &manifest, &digest, body).await;
    for damaged in [b"moc".as_slice(), b"m0ck"] {
        primary.reset().await;
        serve(&primary, &prefix, &manifest, &digest, damaged).await;
        let (release, data) = fetch_from(&store, &client, &[&primary.uri(), &backup.uri()])
            .await
            .unwrap()
            .unwrap();
        assert_eq!(release.sequence(), 3);
        assert_eq!(data, body);
        assert_eq!(primary.received_requests().await.unwrap().len(), 2);
        assert!(fetch_from(&store, &client, &[&primary.uri()])
            .await
            .is_err());
    }
    assert_eq!(backup.received_requests().await.unwrap().len(), 4);
}

#[tokio::test]
async fn only_a_valid_manifest_can_select_the_bounded_download_on_the_same_origin() {
    let dir = tempfile::tempdir().unwrap();
    let body = b"mock";
    let (store, digest, manifest) = fixture(dir.path(), body);
    let server = MockServer::start().await;
    let prefix = format!("/{}", store.directory());
    let client = client();
    Mock::given(method("GET"))
        .and(path(format!("{prefix}/latest.json")))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"url":"https://example.invalid/"})),
        )
        .mount(&server)
        .await;
    assert!(from_origin(&store, &client, &server.uri()).await.is_err());
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
    server.reset().await;
    serve(&server, &prefix, &manifest, &digest, body).await;
    let (release, data) = from_origin(&store, &client, &server.uri())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(release.sequence(), 3);
    assert_eq!(data, body);
    let requests = server.received_requests().await.unwrap();
    assert_eq!(requests.len(), 2);
    for req in requests {
        assert!(req.url.query().is_none());
        assert!(req.headers.get("authorization").is_none());
        assert!(req.headers.get("cookie").is_none());
    }
}
