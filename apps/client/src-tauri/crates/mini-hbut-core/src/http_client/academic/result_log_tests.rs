use crate::{http_client::HbutClient, runtime_log};
use serde_json::json;
use wiremock::{
    matchers::{method, path},
    Mock, MockServer, ResponseTemplate,
};

/// Real parsers and request paths, synthetic HTTP responses confined to loopback.
#[tokio::test]
async fn three_academic_fetches_emit_correlated_success_and_failure_without_body() {
    let _serial = runtime_log::TEST_SERIAL.lock().await;
    const TRACE: &str = "abcdef0123456789abcdef0123456789";
    const TERM: Option<&str> = Some("2026-2027-1");
    let client = HbutClient::for_test();
    let good = MockServer::start().await;
    for (verb, p, body) in [
        ("POST","/admin/xsd/xsdcjcx/xsdQueryXscjList",json!({"ret":0,"results":[]}).to_string()),
        ("GET","/admin/xsd/kwglXsdKscx/ajaxXsksList",json!({"ret":0,"results":[]}).to_string()),
        ("GET","/admin/xsd/pkgl/xskb/queryKbForXsd",r#"<input id="xhid" value="fixture-current"><script src="/admin/xsd/pkgl/xskb/sdpkkbList"></script>"#.to_owned()),
        ("GET","/admin/xsd/pkgl/xskb/sdpkkbList",json!({"ret":0,"data":[{"kcmc":"fixture-course","xingqi":1,"djc":1}]}).to_string())
    ] {
        Mock::given(method(verb)).and(path(p)).respond_with(ResponseTemplate::new(200).set_body_string(body)).expect(1).mount(&good).await;
    }
    let bad = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(503).set_body_string("PRIVATE-RESPONSE-FIXTURE"))
        .mount(&bad)
        .await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(200).set_body_string("PRIVATE-RESPONSE-FIXTURE"))
        .mount(&bad)
        .await;
    runtime_log::with_academic_trace(Some(TRACE.to_owned()), async {
        assert!(client
            .fetch_grades_from(&good.uri())
            .await
            .unwrap()
            .is_empty());
        assert!(client
            .fetch_exams_from(&good.uri(), TERM)
            .await
            .unwrap()
            .is_empty());
        assert_eq!(
            client
                .fetch_schedule_from(&good.uri(), TERM)
                .await
                .unwrap()
                .0
                .len(),
            1
        );
        assert!(client.fetch_grades_from(&bad.uri()).await.is_err());
        assert!(client.fetch_exams_from(&bad.uri(), TERM).await.is_err());
        assert!(client.fetch_schedule_from(&bad.uri(), TERM).await.is_err());
    })
    .await;
    let logs = runtime_log::diagnostic_snapshot(3000).0;
    for (action, count, expected_error) in [
        ("fetch_grades", 0, "PARSE_FAILED"),
        ("fetch_exams", 0, "HTTP_STATUS"),
        ("fetch_schedule", 1, "HTTP_STATUS"),
    ] {
        let rows: Vec<_> = logs
            .iter()
            .filter(|r| r.trace_id.as_deref() == Some(TRACE) && r.action.as_deref() == Some(action))
            .collect();
        assert_eq!(
            rows.iter()
                .map(|x| x.phase.as_deref().unwrap())
                .collect::<Vec<_>>(),
            ["start", "success", "start", "failure"]
        );
        assert_eq!(rows[1].data.as_ref().unwrap()["count"], count);
        assert!(rows[1].duration_ms.is_some() && rows[3].duration_ms.is_some());
        assert_eq!(rows[3].error_code.as_deref(), Some(expected_error));
        assert!(!rows[3]
            .diagnostic_v1()
            .to_string()
            .contains("PRIVATE-RESPONSE-FIXTURE"));
    }
}
