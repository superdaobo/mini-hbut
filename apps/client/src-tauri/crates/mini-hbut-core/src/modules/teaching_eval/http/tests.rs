use super::super::Survey;
use super::*;
use serde_json::{json, Value};
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn test_api(origin: &str) -> Api<'_> {
    Api {
        http: Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .build()
            .unwrap(),
        origin,
    }
}

fn survey(id: u64) -> Value {
    json!({
        "questionnaireId": id, "title":"示例教学评价", "questionnaireType":2,
        "startTime":"2026/01/01 08:00", "endTime":"2026/01/10 19:00",
        "evaluateObjType":9, "granterType":1, "alreadyType":12, "sendType":0,
        "questionnaireStatus":0,"hasFinished":0,"isStopSend":0,
        "submitCount":1,"totalGrantCount":2,"unexpected":"sensitive"
    })
}

fn page(count: usize, rows: Value) -> Value {
    json!({"status":true,"data":{"list":rows,"count":count}})
}

async fn mock_page(server: &MockServer, index: &str, body: Value) {
    Mock::given(method("GET"))
        .and(path(LIST))
        .and(header("Referer", REFERER))
        .and(query_param("pageIndex", index))
        .and(query_param("pageSize", "50"))
        .and(query_param("semesterId", "-1"))
        .and(query_param("sort", "2"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .expect(1)
        .mount(server)
        .await;
}

#[tokio::test]
async fn retrieves_every_page_then_projects_only_the_selected_surveys_progress() {
    let server = MockServer::start().await;
    let id = 9007199254740993;
    mock_page(&server, "1", page(2, json!([survey(1)]))).await;
    mock_page(&server, "2", page(2, json!([survey(id)]))).await;
    Mock::given(method("GET"))
        .and(path(TARGETS))
        .and(query_param("pageIndex","1"))
        .and(query_param("questionnaireId","9007199254740993"))
        .respond_with(ResponseTemplate::new(200).set_body_json(page(2, json!([
            {"grantId":21,"submitStatus":1,"alreadyObject":{"courseName":"示例课程","teacherName":"示例教师","courseSuggestion":"sensitive"}},
            {"grantId":22,"submitStatus":2,"score":"sensitive","alreadyObject":{"alreadyName":"示例对象","isAudit":1}}
        ]))))
        .expect(1).mount(&server).await;
    let result = test_api(&server.uri()).query(Some(id)).await.unwrap();
    let data = json!(result);
    assert_eq!(data["items"][1]["id"], "9007199254740993");
    assert_eq!(data["items"][1]["submit_count"], 1);
    assert_eq!(data["items"][1]["has_finished"], 0);
    assert_eq!(data["items"][1]["questionnaire_status"], 0);
    assert_eq!(data["items"][1]["end_time"], "2026/01/10 19:00");
    assert_eq!(data["detail"]["eval_id"], "9007199254740993");
    let targets = &data["detail"]["targets"];
    assert_eq!(targets[0]["submit_status"], 1);
    assert_eq!(targets[0]["already_object"]["course_name"], "示例课程");
    assert_eq!(targets[1]["already_object"]["is_audit"], 1);
    let encoded = data.to_string();
    for private in [
        "sensitive",
        "grant_id",
        "grantId",
        "score",
        "courseSuggestion",
    ] {
        assert!(!encoded.contains(private));
    }
    assert_eq!(server.received_requests().await.unwrap().len(), 3);
}

#[tokio::test]
async fn no_detail_request_when_the_selected_id_is_not_in_my_list() {
    let server = MockServer::start().await;
    mock_page(&server, "1", page(1, json!([survey(1)]))).await;
    assert_eq!(
        test_api(&server.uri()).query(Some(2)).await.err(),
        Some(EvalError::NotFound)
    );
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
}

#[tokio::test]
async fn empty_lists_require_an_explicit_success_and_zero_count() {
    let server = MockServer::start().await;
    mock_page(&server, "1", page(0, json!([]))).await;
    let result = test_api(&server.uri()).query(None).await.unwrap();
    assert_eq!(json!(result), json!({"items":[]}));
    for body in [
        json!({"data":{"count":0, "list":[]}}),
        json!({"status":false,"data":{"count":0, "list":[]}}),
        json!({"status":true,"data":{"list":[]}}),
        json!({"status":true,"data":{"count":0}}),
        json!({"status":true,"data":null}),
        page(1, json!([{"questionnaireId":1}])),
    ] {
        assert_eq!(
            parse_page::<Survey>(&serde_json::to_vec(&body).unwrap()).err(),
            Some(EvalError::InvalidResponse)
        );
    }
}

#[tokio::test]
async fn missing_duplicate_changed_or_oversized_pages_cannot_look_complete() {
    for (first, second) in [
        (page(1, json!([])), None),
        (page(0, json!([survey(3)])), None),
        (page(1, json!([survey(0)])), None),
        (page(1, json!([{"questionnaireId":1, "title":" "}])), None),
        (page(1001, json!([survey(1)])), None),
        (
            page(2, json!([survey(1)])),
            Some(page(2, json!([survey(1)]))),
        ),
        (
            page(2, json!([survey(1)])),
            Some(page(3, json!([survey(2)]))),
        ),
    ] {
        let server = MockServer::start().await;
        mock_page(&server, "1", first).await;
        if let Some(next) = second {
            mock_page(&server, "2", next).await;
        }
        assert_eq!(
            test_api(&server.uri()).query(None).await.err(),
            Some(EvalError::InvalidResponse)
        );
    }
}

#[tokio::test]
async fn login_pages_forbidden_and_network_failures_are_not_empty_states() {
    for (template, expected) in [
        (
            ResponseTemplate::new(302).insert_header("Location", "/login"),
            EvalError::NeedLogin,
        ),
        (ResponseTemplate::new(401), EvalError::NeedLogin),
        (ResponseTemplate::new(403), EvalError::Denied),
        (ResponseTemplate::new(503), EvalError::Unavailable),
        (
            ResponseTemplate::new(200).set_body_string("请登录后操作"),
            EvalError::NeedLogin,
        ),
        (
            ResponseTemplate::new(200).set_body_string("<html>系统维护</html>"),
            EvalError::InvalidResponse,
        ),
        (
            ResponseTemplate::new(200).set_body_json(json!({"status":false,"msg":"无权限"})),
            EvalError::Denied,
        ),
        (
            ResponseTemplate::new(200).set_body_string("x".repeat(MAX_BYTES + 1)),
            EvalError::InvalidResponse,
        ),
    ] {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path(LIST))
            .respond_with(template)
            .expect(1)
            .mount(&server)
            .await;
        assert_eq!(
            test_api(&server.uri()).query(None).await.err(),
            Some(expected)
        );
        assert_eq!(server.received_requests().await.unwrap().len(), 1);
    }
}
