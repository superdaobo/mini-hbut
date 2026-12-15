use super::*;
use wiremock::matchers::{body_string_contains, header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn sample() -> Filters<'static> {
    Filters {
        semester: "2026-2027-1",
        week: 8,
        weekday: 2,
        periods: "1,2",
        campus: "1",
        building: "24",
    }
}

fn room(id: &str) -> Value {
    json!({"id":id,"jsmc":format!("示例-{id}"),"jxldm":"24","jxlmc":"3号教学楼","xqdm":"1","jyzt":"1"})
}

fn page(n: usize, id: &str) -> Value {
    json!({"ret":0,"total":"2","page":n,"totalPages":2,"results":[room(id)]})
}

#[tokio::test]
async fn current_week_uses_the_calendar_and_keeps_invalid_terms_off_the_network() {
    use chrono::{Datelike, Days, Local};
    let server = MockServer::start().await;
    let client = Client::builder().no_proxy().build().unwrap();
    let today = Local::now().date_naive();
    let monday = today - Days::new(today.weekday().num_days_from_monday().into());
    let calendar = json!([
        {"zc":1,"monday":(monday - Days::new(7)).to_string(),"sunday":(monday - Days::new(1)).to_string()},
        {"zc":2,"monday":monday.to_string(),"sunday":(monday + Days::new(6)).to_string()},
    ]);
    Mock::given(method("GET"))
        .and(path("/admin/xsd/jcsj/xlgl/getData/2026-2027-1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(calendar))
        .expect(1)
        .mount(&server)
        .await;
    assert_eq!(
        current_week(&client, &server.uri(), "2026-2027-1").await,
        Ok(2)
    );
    assert_eq!(
        current_week(&client, &server.uri(), "unknown").await,
        Err(QueryError::Rejected)
    );
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
}

#[test]
fn building_menu_uses_real_options_and_refuses_ambiguous_aliases() {
    let html = r#"<select name="other"><option value="32">3号教学楼</option></select>
        <select id="jxldm"><option value="">全部</option><option disabled value="4">四教</option>
        <option value="24">3号教学楼</option><option value="24">3号教学楼</option>
        <option value="25">工 &amp; 艺</option></select>"#;
    let mut options = parse_buildings(html).unwrap();
    assert_eq!(options.len(), 2);
    assert_eq!(building_code(&options, "三 教").as_deref(), Some("24"));
    assert_eq!(building_code(&options, "13教"), None);
    assert_eq!(options[1]["name"], "工 & 艺");
    options.push(json!({"code":"45","name":"3教"}));
    assert_eq!(building_code(&options, "三号楼"), None);
    assert_eq!(
        parse_buildings("<html></html>"),
        Err(QueryError::Unexpected)
    );
}

#[test]
fn only_complete_consistent_pages_are_accepted() {
    let mut grid = Grid::default();
    assert!(!grid
        .append(1, &sample(), &page(1, "a").to_string())
        .unwrap());
    assert!(grid
        .append(2, &sample(), &page(2, "b").to_string())
        .unwrap());
    assert_eq!(grid.rows.len(), 2);
    let empty = json!({"ret":"0","total":0,"totalPages":0,"page":"1","results":[]});
    assert!(Grid::default()
        .append(1, &sample(), &empty.to_string())
        .unwrap());
    for invalid in [
        json!({}),
        json!([]),
        json!({"success":true,"data":[]}),
        json!({"ret":0,"total":0,"totalPages":0,"page":1}),
        json!({"ret":0,"total":0,"totalPages":0,"page":1,"results":{}}),
        json!({"ret":"not-a-number","total":0,"totalPages":0,"page":1,"results":[]}),
        json!({"ret":0,"total":"1.2","totalPages":1,"page":1,"results":[room("a")]}),
        json!({"ret":0,"total":2,"totalPages":1,"page":1,"results":[room("a")]}),
        json!({"ret":0,"total":1,"totalPages":1,"page":1,"results":[{}]}),
        json!({"ret":0,"total":1,"totalPages":1,"page":1,"results":[]}),
        json!({"ret":0,"total":0,"totalPages":1,"page":1,"results":[],"success":false}),
        json!({"ret":1,"total":0,"totalPages":1,"page":1,"results":[]}),
    ] {
        assert!(
            Grid::default()
                .append(1, &sample(), &invalid.to_string())
                .is_err(),
            "{invalid}"
        );
    }
}

#[test]
fn duplicate_page_or_wrong_scope_cannot_become_empty_or_free() {
    for invalid in [page(1, "b"), page(2, "a"), {
        let mut wrong = page(2, "b");
        wrong["total"] = json!(3);
        wrong
    }] {
        let mut grid = Grid::default();
        grid.append(1, &sample(), &page(1, "a").to_string())
            .unwrap();
        assert_eq!(
            grid.append(2, &sample(), &invalid.to_string()),
            Err(QueryError::Unexpected)
        );
    }
    for (key, value) in [("id", ""), ("jxldm", "2"), ("xqdm", "2"), ("jsmc", " ")] {
        let mut wrong = page(1, "a");
        wrong["results"][0][key] = json!(value);
        assert_eq!(
            Grid::default().append(1, &sample(), &wrong.to_string()),
            Err(QueryError::Unexpected)
        );
    }
}

#[tokio::test]
async fn student_requests_use_student_menu_and_follow_jqgrid_page_numbers() {
    let server = MockServer::start().await;
    let base = server.uri();
    Mock::given(method("GET"))
        .and(path("/admin/xsd/pkgl/kjscx/kjscx"))
        .respond_with(
            ResponseTemplate::new(200).set_body_string(
                r#"<select name="jxldm"><option value="24">3号楼</option></select>"#,
            ),
        )
        .expect(1)
        .mount(&server)
        .await;
    for (n, id) in [(1, "a"), (2, "b")] {
        Mock::given(method("POST"))
            .and(path("/admin/xsd/pkgl/kjscx/getKxjscx"))
            .and(query_param("gridtype", "jqgrid"))
            .and(header("Referer", format!("{base}{PAGE_PATH}")))
            .and(body_string_contains("xnxq=2026-2027-1"))
            .and(body_string_contains("xqdm=1"))
            .and(body_string_contains("jxldm=24"))
            .and(body_string_contains("zcStr=8"))
            .and(body_string_contains("xqStr=2"))
            .and(body_string_contains("jcStr=1%2C2"))
            .and(body_string_contains(format!("page.pn={n}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(page(n, id)))
            .expect(1)
            .mount(&server)
            .await;
    }
    let client = Client::builder().no_proxy().build().unwrap();
    let options = buildings(&client, &base).await.unwrap();
    assert_eq!(building_code(&options, "三教").as_deref(), Some("24"));
    let list = rooms(&client, &base, &sample()).await.unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[1]["id"], "b");
}

#[tokio::test]
async fn later_pages_merge_in_order_and_one_failed_page_discards_the_partial_list() {
    let client = Client::builder().no_proxy().build().unwrap();
    for failed in [false, true] {
        let server = MockServer::start().await;
        for n in 1..=3 {
            let mut data = page(n, &n.to_string());
            data["total"] = json!(3);
            data["totalPages"] = json!(3);
            let response = if n == 3 && failed {
                ResponseTemplate::new(403).set_delay(std::time::Duration::from_millis(15))
            } else {
                ResponseTemplate::new(200).set_body_json(data).set_delay(
                    std::time::Duration::from_millis(if n == 2 { 60 } else { 0 }),
                )
            };
            Mock::given(method("POST"))
                .and(path(QUERY_PATH))
                .and(body_string_contains(format!("page.pn={n}")))
                .respond_with(response)
                .expect(1)
                .mount(&server)
                .await;
        }
        let result = rooms(&client, &server.uri(), &sample()).await;
        if failed {
            assert_eq!(result, Err(QueryError::Denied));
        } else {
            assert_eq!(result.unwrap(), vec![room("1"), room("2"), room("3")]);
        }
    }
}

#[tokio::test]
async fn errors_are_classified_without_exposing_the_server_body() {
    let client = Client::builder().no_proxy().build().unwrap();
    for (status, body, expected) in [
        (400, "wrong query", QueryError::Rejected),
        (401, "login", QueryError::Denied),
        (403, "no permission", QueryError::Denied),
        (200, "<form id='pwdEncryptSalt'>", QueryError::Login),
        (200, "<html>bad</html>", QueryError::Unexpected),
        (503, "maintenance", QueryError::Unavailable),
    ] {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path(QUERY_PATH))
            .respond_with(
                ResponseTemplate::new(status).set_body_string(format!("{body} fixture-private")),
            )
            .expect(1)
            .mount(&server)
            .await;
        let error = rooms(&client, &server.uri(), &sample()).await.unwrap_err();
        assert_eq!(error, expected);
        assert!(!error.payload().to_string().contains("fixture-private"));
    }
}
