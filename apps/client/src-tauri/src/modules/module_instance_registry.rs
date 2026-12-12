//! 受控请求只认宿主登记的授权。每次登记产生新快照，即使实例名重用也不会复活旧请求。

use super::module_session_fetch::{lookup_capability, ModuleFetchError, ModuleFetchRequest};
use reqwest::cookie::Jar;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak};

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
pub struct ModuleInstance {
    #[serde(alias = "instanceId")]
    pub instance_id: String,
    #[serde(default, alias = "frameUrl")]
    pub frame_url: String,
    /// 仅用于安卓直开已签名页面，授权成功后不保留原始清单。
    #[serde(default, alias = "remoteManifest")]
    pub remote_manifest: Option<serde_json::Value>,
    /// 打开实例时的账号作用域（学号/身份键）。
    #[serde(default, alias = "accountScope")]
    pub account_scope: String,
    /// 允许的能力 id 集合（空 = 不允许任何受控请求）。
    #[serde(default)]
    pub capabilities: Vec<String>,
    /// 模块标识（用于登记时回读缓存清单重新验签）。
    #[serde(default, alias = "moduleId")]
    pub module_id: String,
    /// 模块渠道与版本：用于在登记时回读缓存清单重新验签（前端不可信）。
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub version: String,
}

pub(crate) struct Grant {
    instance: ModuleInstance,
    // 登录/退出/换号会更换 Cookie Jar。弱引用不会让旧会话继续存活。
    session: Weak<Jar>,
}

impl Grant {
    fn matches_session(&self, account: &str, session: &Arc<Jar>) -> bool {
        !account.is_empty()
            && self.instance.account_scope == account
            && self.session.ptr_eq(&Arc::downgrade(session))
    }
}

#[derive(Default)]
pub(crate) struct Registry(Mutex<HashMap<String, Arc<Grant>>>);

pub(crate) fn registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(Registry::default)
}

impl Registry {
    fn entries(&self) -> MutexGuard<'_, HashMap<String, Arc<Grant>>> {
        self.0.lock().unwrap_or_else(|err| err.into_inner())
    }

    pub(crate) fn register(
        &self,
        mut instance: ModuleInstance,
        verified_permissions: Option<&[String]>,
        account: &str,
        session: &Arc<Jar>,
    ) -> Result<(), ModuleFetchError> {
        instance.instance_id = instance.instance_id.trim().to_owned();
        let mut entries = self.entries();
        // 重新登记失败时也要撤销旧授权。
        entries.remove(&instance.instance_id);
        let declared = verified_permissions.ok_or(ModuleFetchError::NotTrusted)?;
        if instance.instance_id.is_empty()
            || account.is_empty()
            || instance.account_scope != account
        {
            return Err(ModuleFetchError::AccountSwitched);
        }
        // 只能取交集。空选择表示用户未同意任何能力。
        instance
            .capabilities
            .retain(|cap| declared.contains(cap) && lookup_capability(cap).is_some());
        if instance.capabilities.is_empty() {
            return Ok(());
        }
        entries.insert(
            instance.instance_id.clone(),
            Arc::new(Grant {
                instance,
                session: Arc::downgrade(session),
            }),
        );
        Ok(())
    }

    pub(crate) fn authorize(
        &self,
        request: &ModuleFetchRequest,
        account: &str,
        session: &Arc<Jar>,
    ) -> Result<Arc<Grant>, ModuleFetchError> {
        let grant = self
            .entries()
            .get(request.instance_id.trim())
            .cloned()
            .ok_or(ModuleFetchError::CapabilityDenied)?;
        if request.account_scope != account || !grant.matches_session(account, session) {
            return Err(ModuleFetchError::AccountSwitched);
        }
        if !grant
            .instance
            .capabilities
            .iter()
            .any(|id| id == request.capability.trim())
        {
            return Err(ModuleFetchError::CapabilityDenied);
        }
        Ok(grant)
    }

    pub(crate) fn ensure_current(
        &self,
        grant: &Arc<Grant>,
        account: &str,
        session: &Arc<Jar>,
    ) -> Result<(), ModuleFetchError> {
        if !grant.matches_session(account, session) {
            return Err(ModuleFetchError::AccountSwitched);
        }
        if !self
            .entries()
            .get(&grant.instance.instance_id)
            .is_some_and(|item| Arc::ptr_eq(item, grant))
        {
            return Err(ModuleFetchError::CapabilityDenied);
        }
        Ok(())
    }

    pub(crate) fn unregister(&self, instance_id: &str) {
        self.entries().remove(instance_id.trim());
    }

    pub(crate) fn clear(&self) {
        self.entries().clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const IP: &str = "school.portal_client_ip";
    const PAGE: &str = "school.portal_page_view";
    const USER: &str = "test-owner";

    fn instance(caps: &[&str]) -> ModuleInstance {
        ModuleInstance {
            instance_id: "inst_a".into(),
            frame_url: "https://example.test/demo".into(),
            remote_manifest: None,
            account_scope: USER.into(),
            capabilities: caps.iter().map(|cap| cap.to_string()).collect(),
            module_id: "demo".into(),
            channel: "main".into(),
            version: "1.0.0".into(),
        }
    }

    fn request(cap: &str) -> ModuleFetchRequest {
        ModuleFetchRequest {
            instance_id: "inst_a".into(),
            account_scope: USER.into(),
            capability: cap.into(),
            request_id: "r1".into(),
            query: Default::default(),
            form: Default::default(),
            timeout_ms: None,
        }
    }

    #[test]
    fn signed_permissions_are_a_ceiling_not_an_implicit_grant() {
        let registry = Registry::default();
        let jar = Arc::new(Jar::default());
        let signed = [IP.to_owned(), PAGE.to_owned()];
        let can = |cap| registry.authorize(&request(cap), USER, &jar).is_ok();
        assert!(!can(IP));
        registry
            .register(instance(&[IP]), Some(&signed), USER, &jar)
            .unwrap();
        assert!(can(IP));
        assert!(!can(PAGE));
        registry
            .register(instance(&[IP, PAGE]), Some(&signed[1..]), USER, &jar)
            .unwrap();
        assert!(!can(IP));
        assert!(can(PAGE));
        registry
            .register(instance(&[]), Some(&signed), USER, &jar)
            .unwrap();
        assert!(!can(IP) && !can(PAGE));
    }

    #[test]
    fn missing_manifest_revokes_old_instance() {
        let registry = Registry::default();
        let jar = Arc::new(Jar::default());
        registry
            .register(instance(&[IP]), Some(&[IP.into()]), USER, &jar)
            .unwrap();
        assert_eq!(
            registry.register(instance(&[IP]), None, USER, &jar),
            Err(ModuleFetchError::NotTrusted)
        );
        assert!(registry.authorize(&request(IP), USER, &jar).is_err());
    }

    #[test]
    fn caller_instance_and_current_session_must_match() {
        let registry = Registry::default();
        let jar = Arc::new(Jar::default());
        let next = Arc::new(Jar::default());
        let signed = [IP.to_owned()];
        for account in ["", "other"] {
            assert!(registry
                .register(instance(&[IP]), Some(&signed), account, &jar)
                .is_err());
        }
        registry
            .register(instance(&[IP]), Some(&signed), USER, &jar)
            .unwrap();
        let grant = registry.authorize(&request(IP), USER, &jar).unwrap();
        for account in ["", "other"] {
            let mut req = request(IP);
            req.account_scope = account.into();
            assert!(registry.authorize(&req, USER, &jar).is_err());
            assert!(registry.authorize(&req, account, &jar).is_err());
            assert!(registry.ensure_current(&grant, account, &jar).is_err());
        }
        assert!(registry.authorize(&request(IP), USER, &next).is_err());
        assert!(registry.ensure_current(&grant, USER, &next).is_err());
    }

    #[test]
    fn revocation_or_same_id_registration_invalidates_in_flight_results() {
        let registry = Registry::default();
        let jar = Arc::new(Jar::default());
        let start = || {
            registry
                .register(instance(&[IP]), Some(&[IP.into()]), USER, &jar)
                .unwrap();
            registry.authorize(&request(IP), USER, &jar).unwrap()
        };
        let pending = start();
        assert!(registry.ensure_current(&pending, USER, &jar).is_ok());
        let second = start();
        assert!(registry.ensure_current(&pending, USER, &jar).is_err());
        registry.unregister("inst_a");
        assert!(registry.ensure_current(&second, USER, &jar).is_err());
        let third = start();
        registry.clear();
        assert!(registry.ensure_current(&third, USER, &jar).is_err());
    }
}
