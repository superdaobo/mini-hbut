use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::RwLock;

use crate::http_client::HbutClient;
use crate::ports::SecretStore;

#[derive(Clone)]
pub struct ApplicationContext {
    client: Arc<RwLock<HbutClient>>,
    db_path: PathBuf,
    secrets: Option<Arc<dyn SecretStore>>,
}

impl ApplicationContext {
    pub fn new(client: Arc<RwLock<HbutClient>>, db_path: impl AsRef<Path>) -> Self {
        Self {
            client,
            db_path: db_path.as_ref().to_path_buf(),
            secrets: None,
        }
    }

    /// 绑定显式 `SecretStore`（非 Tauri 宿主如鸿蒙/无头测试用于隔离宿主机 OS keyring）。
    pub fn with_secret_store(mut self, secrets: Arc<dyn SecretStore>) -> Self {
        self.secrets = Some(secrets);
        self
    }

    pub fn client_handle(&self) -> Arc<RwLock<HbutClient>> {
        self.client.clone()
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// 返回显式注入的 `SecretStore`（缺省时由调用方回落至默认安全存储边界）。
    pub fn secret_store(&self) -> Option<&Arc<dyn SecretStore>> {
        self.secrets.as_ref()
    }

    /// Clone the client while holding the read guard only for the clone.
    /// Any following network await occurs after the guard has been dropped.
    pub async fn client_snapshot(&self) -> HbutClient {
        clone_under_read_lock(&self.client).await
    }
}

async fn clone_under_read_lock<T: Clone>(value: &RwLock<T>) -> T {
    value.read().await.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn snapshot_releases_read_lock_before_external_await() {
        let value = Arc::new(RwLock::new(String::from("before")));
        let snapshot = clone_under_read_lock(&value).await;
        let writer_value = value.clone();
        let writer = tokio::spawn(async move {
            let mut guard = writer_value.write().await;
            *guard = String::from("after");
        });
        tokio::time::timeout(Duration::from_millis(250), writer)
            .await
            .expect("writer must not be blocked by a leaked read guard")
            .expect("writer task");
        assert_eq!(snapshot, "before");
        assert_eq!(&*value.read().await, "after");
    }
}
