use super::*;
use std::cell::RefCell;

const SELECTED: &str = "101-7--254-102";
const PRIOR: &str = "101-7--254-101";

struct Mock {
    calls: RefCell<Vec<(String, Value)>>,
    respond: fn(&str, &Value) -> Option<Value>,
}

impl Mock {
    fn new(respond: fn(&str, &Value) -> Option<Value>) -> Self {
        Self {
            calls: RefCell::default(),
            respond,
        }
    }

    fn methods(&self) -> Vec<String> {
        self.calls
            .borrow()
            .iter()
            .map(|(name, _)| name.clone())
            .collect()
    }
}

impl Gateway for Mock {
    async fn post(&self, method: &str, fields: Value) -> Option<Value> {
        let response = (self.respond)(method, &fields);
        self.calls.borrow_mut().push((method.to_owned(), fields));
        response
    }
}

fn query(update: bool) -> Query {
    Query::selection(
        Some(vec![
            "101".into(),
            "7".into(),
            "merged_1_254_255".into(),
            SELECTED.into(),
        ]),
        Some(SELECTED.into()),
        None,
        Some("102房间".into()),
        update,
        true,
    )
    .unwrap()
}

fn index(room: &str) -> Value {
    json!({"body":{"roomverify":room,
        "weekuselist":[{"daydate":"10-25","dayuse":1}],
        "monthuselist":[{"month":"2026-10","monthuse":22}]
    }})
}

#[tokio::test]
async fn restore_uses_one_index_and_no_binding_write_or_tree_scan() {
    let gateway = Mock::new(|method, fields| match method {
        "getbindroom" => Some(json!({"body":{"roomverify":PRIOR}})),
        "h5_getstuindexpage" => {
            assert_eq!(fields["roomverify"], SELECTED);
            Some(index(SELECTED))
        }
        _ => panic!("unexpected call {method}"),
    });
    let query = query(false);
    let bound = binding(&gateway, &query).await;
    let usage = read_room(&gateway, &query, &bound)
        .await
        .unwrap()
        .into_response("", true);
    assert_eq!(gateway.methods(), ["getbindroom", "h5_getstuindexpage"]);
    assert_eq!(usage["points"][0]["value"], 1);
    assert_eq!(usage["month_points"][0]["value"], 22);
    assert!(usage["open_url"].is_null());
    assert_eq!(usage["meter_verified"], true);
}

#[tokio::test]
async fn explicit_change_writes_the_selected_meter_only_once() {
    let gateway = Mock::new(|method, fields| match method {
        "getbindroom" => Some(json!({"body":{"roomverify":PRIOR}})),
        "setbindroom" => {
            assert_eq!(fields["roomverify"], SELECTED);
            Some(
                serde_json::from_str(include_str!(
                    "../../../../../tests/fixtures/swae_setbindroom_ok.json"
                ))
                .unwrap(),
            )
        }
        _ => panic!("unexpected call"),
    });
    let bound = binding(&gateway, &query(true)).await;
    assert!(bound.updated);
    assert_eq!(bound.room, SELECTED);
    assert_eq!(gateway.methods(), ["getbindroom", "setbindroom"]);
    let same = Mock::new(|_, _| Some(json!({"body":{"roomverify":SELECTED}})));
    assert!(!binding(&same, &query(true)).await.updated);
    assert_eq!(same.methods(), ["getbindroom"]);
}

#[tokio::test]
async fn failed_write_keeps_requested_read_and_never_binds_an_alternate_meter() {
    let gateway = Mock::new(|method, fields| match method {
        "getbindroom" => Some(json!({"body":{"roomverify":PRIOR}})),
        "setbindroom" => Some(json!({"ret":1,"msg":"未成功"})),
        "h5_getstuindexpage" if fields["roomverify"] == "ac" => Some(index("ac")),
        _ => None,
    });
    let mut query = query(true);
    query.alt = "ac".to_owned();
    let bound = binding(&gateway, &query).await;
    assert!(bound.unconfirmed);
    assert_eq!(bound.room, PRIOR);
    let selected = read_room(&gateway, &query, &bound).await.unwrap();
    assert_eq!(selected.room, "ac");
    assert_eq!(
        gateway
            .methods()
            .iter()
            .filter(|name| *name == "setbindroom")
            .count(),
        1
    );
    assert!(!gateway
        .calls
        .borrow()
        .iter()
        .any(|(_, v)| v["roomverify"] == PRIOR));
}

#[tokio::test]
async fn aliases_are_looked_up_only_on_the_selected_floor() {
    let gateway = Mock::new(|method, fields| match method {
        "getroomlist" => {
            assert_eq!(
                *fields,
                json!({"areaid":"101","buildingid":"7","floorid":"254"})
            );
            Some(json!({"body":{"roomlist":[
                {"label":"1102房间","roomverify":"wrong"},
                {"label":"102房间","roomverify":"other","buildingid":"8"},
                {"label":"102房间","roomverify":"canonical"}
            ]}}))
        }
        "h5_getstuindexpage" if fields["roomverify"] == "canonical" => Some(index("canonical")),
        "h5_getstuindexpage" => Some(index(PRIOR)),
        _ => panic!("unexpected call {method}"),
    });
    let room = read_room(&gateway, &query(false), &Binding::default())
        .await
        .unwrap();
    assert_eq!(room.room, "canonical");
    let path = query(false).path.unwrap();
    assert_eq!(path.level, "254");
    let ambiguous = [
        json!({"name":"102","value":"one"}),
        json!({"name":"102","value":"two"}),
    ];
    assert!(path.resolve(&ambiguous, "102房间").is_none());
}

#[test]
fn unverified_or_inconsistent_writes_are_not_reported_as_success() {
    for reply in [
        json!({"ret":0,"body":{"ret":1}}),
        json!({"ret":1,"msg":"not successful"}),
        json!({"ret":0,"body":{"roomverify":PRIOR}}),
        json!({"msg":"未成功"}),
    ] {
        assert!(!apply_room_selection(SELECTED, "102", PRIOR, Some(&reply)).bound_updated);
    }
    assert!(Query::selection(Some(vec!["x".into()]), None, None, None, true, false).is_err());
    let ids = vec!["a".into(), "b".into(), "1".into(), SELECTED.into()];
    assert!(Query::selection(Some(ids), Some(PRIOR.into()), None, None, true, false).is_err());
    assert!(
        !Query::selection(None, Some(SELECTED.into()), None, None, true, false)
            .unwrap()
            .update_binding
    );
}

#[tokio::test]
async fn incomplete_readings_do_not_combine_different_modules() {
    let gateway = Mock::new(|method, _| {
        if method != "h5_getstuindexpage" {
            return None;
        }
        Some(json!({"body":{"modlist":[
            {"roomverify":SELECTED,"weekuselist":[{"dayuse":0}]},
            {"roomverify":PRIOR,"monthuselist":[{"monthuse":50}]}
        ]}}))
    });
    let data = fetch_usage_for_room(&gateway, SELECTED)
        .await
        .unwrap()
        .into_response("one", true);
    assert_eq!(data["points"][0]["value"], 0);
    assert_eq!(data["month_points"], json!([]));
}

#[test]
fn snapshots_retain_zeroes_and_offline_flags() {
    let data = json!({"success":true,"offline":true,"resultData":{"templateList":[
        {"code":"quantity","value":0}
    ]}});
    let result = snapshot(&data, &query(false)).unwrap();
    assert_eq!(result["offline"], true);
    assert_eq!(result["quantity"], 0);
    assert_eq!(result["balance"], Value::Null);
}

#[tokio::test]
async fn an_identified_index_can_contain_an_unnamed_meter() {
    let source = Mock::new(|_, _| {
        Some(json!({"body": {
            "roomverify":SELECTED, "modlist":[
                {"roomverify":PRIOR, "weekuselist":[{"dayuse":90}]},
                {"weekuselist":[{"dayuse":1}], "monthuselist":[{"monthuse":4}]}
            ]
        }}))
    });
    let data = fetch_usage_for_room(&source, SELECTED)
        .await
        .unwrap()
        .into_response("", true);
    assert_eq!(data["points"][0]["value"], 1);
    assert_eq!(data["meter_verified"], false);
    assert_eq!(source.methods().len(), 1);
}

#[tokio::test]
async fn empty_index_placeholders_allow_only_matching_readable_history() {
    let source = Mock::new(|method, fields| {
        assert_eq!(fields["roomverify"], SELECTED);
        match method {
            "h5_getstuindexpage" => Some(json!({"roomverify":SELECTED, "body": {
                "weekuselist":[{"dayuse":null}], "monthuselist":[{"monthuse":"--"}]
            }})),
            "h5_getweekuselist" => Some(json!({"roomverify":PRIOR, "body":[{"dayuse":23}]})),
            "getweekuselist" => {
                Some(json!({"body":{"data":{"roomverify":PRIOR, "list":[{"value":98}]}}}))
            }
            "h5_getdayuselist" => Some(json!({"body":{"list":[{"room_verify":PRIOR,"dayuse":1}]}})),
            "getdayuselist" => {
                Some(json!({"data":{"dayUseList":[{"dayDate":"10-25","dayUse":0}]}}))
            }
            "h5_getmonthuselist" => Some(json!({"monthuselist":[{"value":-1}]})),
            "getmonthuselist" => {
                Some(json!({"body":{"monthUseList":[{"yearMonth":202610,"monthUse":22}]}}))
            }
            _ => panic!("unexpected call {method}"),
        }
    });
    let Some(usage) = fetch_usage_for_room(&source, SELECTED).await else {
        panic!("missing requested history");
    };
    let data = usage.into_response("", true);
    assert_eq!(data["points"][0]["value"], 0);
    assert_eq!(data["month_points"][0]["value"], 22);
    assert_eq!(data["month_points"][0]["label"], "2026.10");
    assert_eq!(data["meter_verified"], true);
    assert_eq!(source.methods().len(), 7);
}

#[tokio::test]
async fn a_malformed_list_does_not_shadow_valid_rows_or_a_better_module() {
    let source = Mock::new(|method, _| {
        assert_eq!(method, "h5_getstuindexpage");
        Some(json!({"roomverify":SELECTED,"modList":[
            {"roomverify":SELECTED,"weekuselist":[{"dayuse":"--"}], "dayUseList":[{"dayUse":1}], "monthUseList":[{"monthUse":2}]},
            {"roomverify":SELECTED,"weekuselist":[{"roomVerify":PRIOR,"dayuse":33}], "monthuselist":[{"value":null}]}
        ]}))
    });
    let Some(usage) = fetch_usage_for_room(&source, SELECTED).await else {
        panic!("missing requested history");
    };
    let data = usage.into_response("", true);
    assert_eq!(data["points"][0]["value"], 1);
    assert_eq!(data["month_points"][0]["value"], 2);
    assert_eq!(source.methods().len(), 1);
}

#[tokio::test]
async fn without_index_only_explicitly_identified_direct_readings_are_accepted() {
    let source = Mock::new(|method, fields| {
        assert_eq!(fields["roomverify"], "room");
        match method {
            "h5_getstuindexpage" => None,
            "h5_getweekuselist" => Some(json!([{"dayuse":12}])),
            "h5_getmonthuselist" => Some(json!({"roomVerify":"room", "body":[{"monthuse":0}]})),
            _ => panic!("unexpected call {method}"),
        }
    });
    let Some(usage) = fetch_usage_for_room(&source, "room").await else {
        panic!("missing requested history");
    };
    let data = usage.into_response("", true);
    assert_eq!(data["points"], json!([]));
    assert_eq!(data["month_points"][0]["value"], 0);
    assert_eq!(source.methods().len(), 3);
}

#[tokio::test]
async fn explicit_mismatch_does_not_trigger_direct_reads() {
    let source = Mock::new(|method, _| {
        assert_eq!(method, "h5_getstuindexpage");
        Some(index(PRIOR))
    });
    assert!(fetch_usage_for_room(&source, "room").await.is_none());
    assert_eq!(source.methods().len(), 1);
}
