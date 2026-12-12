//! Shared mechanics for the two independent loopback listeners. A late shutdown
//! from an older generation must never take the active listener's stop handle.
use std::net::SocketAddr;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Default)]
struct Instance {
    generation: u64,
    shutdown: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
pub(super) struct Listener {
    pub(super) recovery: tokio::sync::Mutex<()>,
    instance: Mutex<Instance>,
}

impl Listener {
    fn current(&self) -> std::sync::MutexGuard<'_, Instance> {
        self.instance
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(super) fn next(&self, only_initial: bool) -> Option<u64> {
        let mut state = self.current();
        if only_initial && state.generation != 0 {
            return None;
        }
        state.generation += 1;
        state.shutdown = None;
        Some(state.generation)
    }

    pub(super) fn listening(&self) -> bool {
        self.current()
            .shutdown
            .as_ref()
            .is_some_and(|sender| !sender.is_closed())
    }

    pub(super) fn register(&self, generation: u64) -> Option<oneshot::Receiver<()>> {
        let mut state = self.current();
        if state.generation != generation {
            return None;
        }
        let (tx, rx) = oneshot::channel();
        state.shutdown = Some(tx);
        Some(rx)
    }

    pub(super) fn finish(&self, generation: u64) {
        let mut state = self.current();
        if state.generation == generation {
            state.shutdown = None;
        }
    }

    pub(super) async fn stop(&self) {
        let tx = self.current().shutdown.take();
        if let Some(tx) = tx {
            let _ = tx.send(());
            // Give axum a chance to release the port, not an unbounded wait for open streams.
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }
}

pub(super) async fn probe(addr: SocketAddr, path: &str, timeout_ms: u64) -> bool {
    static CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            // Always check a new connection after resume. Don't reuse sockets from a prior generation.
            .pool_max_idle_per_host(0)
            .build()
            .ok()
    });
    let Some(client) = CLIENT.as_ref() else {
        return false;
    };
    client
        .head(format!("http://{addr}{path}"))
        .timeout(Duration::from_millis(timeout_ms))
        .send()
        .await
        .is_ok_and(|resp| resp.status().is_success())
}

pub(super) async fn wait_ready<F, Fut>(interval: u64, attempts: u32, check: F) -> bool
where
    F: Fn() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    // A hung service must not consume a full connection timeout on every iteration.
    let budget = Duration::from_millis(interval * u64::from(attempts) + 250);
    tokio::time::timeout(budget, async {
        for _ in 0..attempts {
            tokio::time::sleep(Duration::from_millis(interval)).await;
            if check().await {
                return true;
            }
        }
        false
    })
    .await
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn delayed_shutdown_cannot_clobber_new_generation() {
        let server = Listener::default();
        let first = server.next(true).unwrap();
        assert!(server.next(true).is_none());
        let old = server.register(first).unwrap();
        let second = server.next(false).unwrap();
        let mut live = server.register(second).unwrap();
        assert!(old.await.is_err());
        assert!(server.register(first).is_none());
        server.finish(first);
        assert!(server.listening());
        assert!(matches!(
            live.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        server.stop().await;
        assert!(live.await.is_ok());
        assert!(!server.listening());
    }

    #[tokio::test]
    async fn readiness_is_bounded_even_for_stalled_sockets() {
        let result = tokio::time::timeout(
            Duration::from_secs(3),
            wait_ready(1, 2, std::future::pending),
        )
        .await;
        assert_eq!(result.ok(), Some(false));
        assert!(wait_ready(1, 2, || async { true }).await);
    }

    #[tokio::test]
    async fn health_probes_are_independent_and_do_not_follow_redirects() {
        use axum::{response::Redirect, routing::get, Router};
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = socket.local_addr().unwrap();
        let app = Router::new()
            .route("/ok", get(|| async { "ok" }))
            .route("/redirect", get(|| async { Redirect::temporary("/ok") }));
        let server = tokio::spawn(async move {
            axum::serve(socket, app).await.unwrap();
        });
        assert!(probe(addr, "/ok", 1500).await);
        assert!(!probe(addr, "/redirect", 1500).await);
        assert!(!probe(addr, "/absent", 1500).await);
        server.abort();
    }
}
