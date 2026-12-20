use super::*;
use serde_json::json;
use tokio::sync::RwLock;

fn fixture() -> (tempfile::TempDir, ElectricityReadService) {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("meters.db");
    db::init_db(&path).unwrap();
    let mut client = HbutClient::new().unwrap();
    client.last_username = Some("a".into());
    client.set_electricity_token("fixture".into());
    let context = ApplicationContext::new(Arc::new(RwLock::new(client)), path);
    (tmp, ElectricityReadService::new(context))
}

fn reading(value: Value) -> Value {
    json!({"success": true, "resultData": {"templateList": [{"code": "quantity", "value": value}]}})
}

fn failed() -> Result<Value, ApplicationError> {
    Err(ApplicationError::network("offline"))
}

#[tokio::test]
async fn two_meter_transports_need_no_exclusive_lock_or_network_probe_when_warm() {
    let (_tmp, service) = fixture();
    let handle = service.context.client_handle();
    let shared = handle.read().await;
    let scope = service.scope(Some("a")).await.unwrap();
    let both = async {
        tokio::join!(
            service.transport(&scope, None),
            service.transport(&scope, None)
        )
    };
    let pair = tokio::time::timeout(std::time::Duration::from_secs(2), both)
        .await
        .unwrap();
    let (first, second) = (pair.0.unwrap(), pair.1.unwrap());
    assert!(MeterTransport::cached(&shared, Some(&first.token)).is_none());
    drop(shared);
    // Holding both HTTP transports across a slow I/O phase does not delay other pages.
    assert!(handle.try_write().is_ok());
    assert!(first.token == second.token);
}

#[tokio::test]
async fn old_room_and_old_login_cannot_write_or_fall_back_to_another_scope() {
    let (_tmp, service) = fixture();
    assert!(service.scope(Some("b")).await.is_err());
    let before = service.scope(Some("a")).await.unwrap();
    let payload = json!({"room": "one"});
    let handle = service.context.client_handle();
    let mut next = HbutClient::new().unwrap();
    next.last_username = Some("a".into());
    *handle.write().await = next;
    assert!(service.check(&before).await.is_err());
    assert!(service
        .finish(&before, &payload, Ok(reading(json!(9))))
        .await
        .is_err());
    assert!(service.transport(&before, None).await.is_err());
    let after = service.scope(Some("a")).await.unwrap();
    assert!(service.finish(&after, &payload, failed()).await.is_err());
}

#[tokio::test]
async fn only_an_exact_successful_reading_survives_offline() {
    let (_tmp, service) = fixture();
    let scope = service.scope(None).await.unwrap();
    let payload = json!({"room": "one", "level": "1"});
    let live = service
        .finish(&scope, &payload, Ok(reading(json!("0.00"))))
        .await
        .unwrap();
    assert_ne!(live["offline"], true);
    for invalid in [
        reading(Value::Null),
        reading(json!("NaN")),
        json!({"success": false}),
    ] {
        service.finish(&scope, &payload, Ok(invalid)).await.unwrap();
    }
    let cached = service.finish(&scope, &payload, failed()).await.unwrap();
    assert_eq!(cached["offline"], true);
    assert_eq!(cached["resultData"]["templateList"][0]["value"], "0.00");
    assert!(service
        .finish(&scope, &json!({"room":"two","level":"1"}), failed())
        .await
        .is_err());
    assert!(service
        .finish(&scope, &payload, Err(changed()))
        .await
        .is_err());
    service.context.client_handle().write().await.last_username = Some("b".into());
    let other = service.scope(None).await.unwrap();
    assert!(service.finish(&other, &payload, failed()).await.is_err());
}

#[test]
fn token_recovery_is_reserved_for_auth_failures() {
    assert!(rejected_token(&Ok(
        json!({"success": false, "message":"Token expired"})
    )));
    assert!(!rejected_token(&Ok(
        json!({"success": false, "message":"no room"})
    )));
    assert!(!rejected_token(&Ok(
        json!({"success": true, "message":"token"})
    )));
}

#[tokio::test]
async fn newer_room_choices_supersede_pending_bindings_but_read_only_retries_do_not() {
    let (_tmp, service) = fixture();
    let mut first = service.scope(None).await.unwrap();
    first.begin_trend(true);
    let guard = first.binding_guard().await;
    let mut read = service.scope(None).await.unwrap();
    read.begin_trend(false);
    assert!(service.check(&first).await.is_ok());
    let mut next = service.scope(None).await.unwrap();
    next.begin_trend(true);
    assert!(service.check(&first).await.is_err());
    assert!(service.check(&read).await.is_err());
    assert!(next.selections.binding.try_lock().is_err());
    drop(guard);
    assert!(next.selections.binding.try_lock().is_ok());
    assert!(service.check(&next).await.is_ok());
}
