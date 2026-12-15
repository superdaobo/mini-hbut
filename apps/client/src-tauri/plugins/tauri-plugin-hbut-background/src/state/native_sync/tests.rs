use super::*;
use crate::dto::{now_rfc3339, BackgroundSource, RunSummary, BG_SCHEMA_VERSION};
use crate::store::BackgroundStore;
use std::sync::Mutex;

#[derive(Default)]
struct Runner {
    events: Mutex<Vec<String>>,
    fail: Option<&'static str>,
}
impl Runner {
    fn call(&self, action: &str) -> Option<Result<(), String>> {
        self.events.lock().unwrap().push(action.into());
        Some(if self.fail == Some(action) {
            Err("test failure".into())
        } else {
            Ok(())
        })
    }
}
impl NativeRunner for Runner {
    fn run_native(&self, _: &Option<String>, _: bool) -> Option<RunSummary> {
        None
    }
    fn clear_context_native(&self, scope: &str) -> Option<Result<(), String>> {
        self.call(&format!("clear:{scope}"))
    }
    fn sync_context_native(&self, json: &str) -> Option<Result<(), String>> {
        let parsed: BackgroundContext = serde_json::from_str(json).unwrap();
        self.call(&format!("sync:{}", parsed.scope))
    }
    fn configure_native(&self, _: &str) -> Option<Result<(), String>> {
        self.call("configure")
    }
    fn disable_native(&self, _: bool) -> Option<Result<(), String>> {
        self.call("stop")
    }
}
fn state() -> (tempfile::TempDir, PluginState) {
    let dir = tempfile::tempdir().unwrap();
    let store = BackgroundStore::new(dir.path().into()).unwrap();
    (
        dir,
        PluginState::load(
            store,
            BackgroundPlatform::Android,
            BackgroundSource::Android,
        ),
    )
}
fn context(id: &str) -> BackgroundContext {
    BackgroundContext {
        schema: BG_SCHEMA_VERSION,
        scope: id.into(),
        business: vec!["grades".into()],
        updated_at: now_rfc3339(),
    }
}
fn config() -> BackgroundConfig {
    BackgroundConfig {
        enabled: true,
        business: vec!["grades".into()],
        interval_minutes: Some(30),
        ..Default::default()
    }
}

#[test]
fn logout_with_implicit_scope_survives_unscoped_config_and_reload() {
    let (_dir, state) = state();
    let runner = Runner::default();
    state.sync_with_native(&context("a"), &runner).unwrap();
    state.configure_with_native(&config(), &runner).unwrap();
    assert_eq!(state.get_state().scope.as_deref(), Some("a"));
    let store = state.lock().store.clone();
    let state = PluginState::load(
        store.clone(),
        BackgroundPlatform::Android,
        BackgroundSource::Android,
    );
    assert!(state.clear_with_native(&None, &runner).unwrap().cleared);
    assert!(!state.clear_with_native(&None, &runner).unwrap().cleared);
    assert!(!store.load_config().enabled);
    assert!(store.load_context().is_none());
    assert!(store.load_state().unwrap().scope.is_none());
    assert_eq!(
        *runner.events.lock().unwrap(),
        ["sync:a", "configure", "stop", "clear:a"]
    );
}

#[test]
fn malformed_changes_leave_previous_context_intact_and_switch_stops_old_work_first() {
    let (_dir, state) = state();
    let runner = Runner::default();
    assert!(state.configure_with_native(&config(), &runner).is_err());
    state.sync_with_native(&context("a"), &runner).unwrap();
    state.configure_with_native(&config(), &runner).unwrap();
    assert!(state.sync_with_native(&context(" "), &runner).is_err());
    assert!(state
        .sync_with_native(
            &BackgroundContext {
                schema: 100,
                ..context("b")
            },
            &runner
        )
        .is_err());
    assert!(state
        .configure_with_native(
            &BackgroundConfig {
                scope: Some("b".into()),
                ..config()
            },
            &runner
        )
        .is_err());
    assert_eq!(state.current_scope().as_deref(), Some("a"));
    state.sync_with_native(&context("b"), &runner).unwrap();
    assert!(!state.get_state().enabled);
    assert_eq!(state.current_scope().as_deref(), Some("b"));
    assert_eq!(
        *runner.events.lock().unwrap(),
        ["sync:a", "configure", "stop", "clear:a", "sync:b"]
    );
}

#[test]
fn failing_native_clear_is_retried_before_next_login() {
    let (_dir, state) = state();
    let mut runner = Runner {
        fail: Some("clear:a"),
        ..Runner::default()
    };
    state.sync_with_native(&context("a"), &runner).unwrap();
    assert!(state.clear_with_native(&None, &runner).is_err());
    assert!(state.current_scope().is_none());
    assert!(state.sync_with_native(&context("b"), &runner).is_err());
    assert!(state.current_scope().is_none());
    runner.fail = None;
    state.sync_with_native(&context("b"), &runner).unwrap();
    assert_eq!(
        *runner.events.lock().unwrap(),
        ["sync:a", "clear:a", "stop", "clear:a", "stop", "clear:a", "sync:b"]
    );
    state.clear_with_native(&Some("a".into()), &runner).unwrap();
    assert_eq!(state.current_scope().as_deref(), Some("b"));
}

#[test]
fn failed_native_updates_cannot_report_enabled_or_keep_partial_context() {
    let (_dir, state) = state();
    let mut runner = Runner {
        fail: Some("sync:a"),
        ..Runner::default()
    };
    assert!(state.sync_with_native(&context("a"), &runner).is_err());
    assert!(state.current_scope().is_none());
    runner.fail = Some("configure");
    state.sync_with_native(&context("b"), &runner).unwrap();
    assert!(state.configure_with_native(&config(), &runner).is_err());
    assert!(!state.get_state().enabled);
    assert!(!state.lock().store.load_config().enabled);
    assert_eq!(
        *runner.events.lock().unwrap(),
        ["sync:a", "clear:a", "sync:b", "configure", "stop"]
    );
}
