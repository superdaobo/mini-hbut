//! 学情票据和维度结果仅在同一账号、同一 HTTP 会话内复用。
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::{Duration, Instant};

use reqwest::cookie::Jar;
use serde_json::Value;

use crate::http_client::HbutClient;

const TTL: Duration = Duration::from_secs(300);
const MAX_ENTRIES: usize = 128;

#[derive(Hash, Eq, PartialEq)]
struct Key {
    owner: String,
    course: String,
    class: String,
    cpi: String,
    dimension: String,
}

struct Entry {
    session: Weak<Jar>,
    at: Instant,
    value: Value,
}

static CACHE: LazyLock<Mutex<HashMap<Key, Entry>>> = LazyLock::new(Mutex::default);

pub(super) struct Slot {
    key: Key,
    session: Weak<Jar>,
}

impl Slot {
    pub(super) fn for_course(
        client: &HbutClient,
        course: &str,
        class: &str,
        cpi: &str,
        dimension: &str,
    ) -> Self {
        Self::new(
            client.active_account_id().unwrap_or_default(),
            &client.cookie_jar,
            course,
            class,
            cpi,
            dimension,
        )
    }

    fn new(
        owner: &str,
        jar: &Arc<Jar>,
        course: &str,
        class: &str,
        cpi: &str,
        dimension: &str,
    ) -> Self {
        Self {
            key: Key {
                owner: owner.into(),
                course: course.into(),
                class: class.into(),
                cpi: cpi.into(),
                dimension: dimension.into(),
            },
            session: Arc::downgrade(jar),
        }
    }

    pub(super) fn get(&self) -> Option<Value> {
        let cache = CACHE.lock().ok()?;
        let entry = cache.get(&self.key)?;
        (entry.at.elapsed() < TTL
            && entry.session.ptr_eq(&self.session)
            && self.session.strong_count() > 0)
            .then(|| entry.value.clone())
    }

    pub(super) fn put(self, value: Value) {
        if self.key.owner.is_empty() || self.session.strong_count() == 0 {
            return;
        }
        let Ok(mut cache) = CACHE.lock() else { return };
        cache.retain(|_, entry| entry.at.elapsed() < TTL && entry.session.strong_count() > 0);
        if cache.len() >= MAX_ENTRIES && !cache.contains_key(&self.key) {
            cache.retain(|_, entry| entry.session.ptr_eq(&self.session));
            if cache.len() >= MAX_ENTRIES {
                // 仅在超过上限时选择最旧项，不给每次读取增加 LRU 写入。
                if let Some(oldest) = cache.values().map(|entry| entry.at).min() {
                    cache.retain(|_, entry| entry.at != oldest);
                }
            }
        }
        cache.insert(
            self.key,
            Entry {
                session: self.session,
                at: Instant::now(),
                value,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_and_stats_never_cross_sessions_or_enrollments() {
        let jar = Arc::new(Jar::default());
        let slot = |owner: &str, jar: &Arc<Jar>, cpi: &str, dim: &str| {
            Slot::new(owner, jar, "course", "class", cpi, dim)
        };
        for kind in ["enc", "score"] {
            slot("a", &jar, "1", kind).put(Value::from(7));
            assert_eq!(slot("a", &jar, "1", kind).get(), Some(Value::from(7)));
            assert!(slot("b", &jar, "1", kind).get().is_none());
            assert!(slot("a", &jar, "2", kind).get().is_none());
            assert!(slot("a", &Arc::new(Jar::default()), "1", kind)
                .get()
                .is_none());
        }
        slot("", &jar, "1", "score").put(Value::from(8));
        assert!(slot("", &jar, "1", "score").get().is_none());
        let prior = slot("a", &jar, "1", "score");
        drop(jar);
        assert!(prior.get().is_none());
    }
}
