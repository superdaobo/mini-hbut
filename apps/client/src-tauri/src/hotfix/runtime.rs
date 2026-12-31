use super::{download, Action, Report};
use hbut_hotfix::{Boot, Build, Builtin, Error, Store};
use std::{
    borrow::Cow,
    sync::{Arc, RwLock},
    time::Duration,
};
use tauri::{
    utils::assets::{AssetKey, AssetsIter, CspHash},
    Assets, Builder, Context, Manager, Webview, Wry,
};

struct Source(Box<dyn Assets<Wry>>);

impl Builtin for Source {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        self.0.get(&AssetKey::from(path)).map(Cow::into_owned)
    }
}

struct Provider {
    source: Arc<Source>,
    live: Arc<RwLock<Boot>>,
}

impl Assets<Wry> for Provider {
    fn setup(&self, app: &tauri::App<Wry>) {
        self.source.0.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if let Some(bytes) = self
            .live
            .read()
            .ok()
            .and_then(|live| live.overlay.as_ref()?.get(key.as_ref()).map(Vec::from))
        {
            return Some(Cow::Owned(bytes));
        }
        self.source.0.get(key)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.source.0.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.source.0.csp_hashes(html_path)
    }
}

struct Session {
    store: Store,
    source: Arc<Source>,
    live: Arc<RwLock<Boot>>,
    checking: tokio::sync::Mutex<()>,
}

impl Session {
    fn trial(&self) -> Option<u64> {
        let live = self.live.read().ok()?;
        live.sequence.filter(|_| live.needs_confirmation)
    }

    fn confirm(&self) -> Result<(), &'static str> {
        let mut current = self.live.write().map_err(|_| "HOTFIX_STATE")?;
        if let Some(seq) = current.sequence.filter(|_| current.needs_confirmation) {
            self.store.confirm(seq).map_err(|_| "HOTFIX_CONFIRM")?;
            current.needs_confirmation = false;
        }
        Ok(())
    }

    fn timeout(&self, seq: u64) -> bool {
        let Ok(mut current) = self.live.write() else {
            return false;
        };
        if current.sequence != Some(seq) || !current.needs_confirmation {
            return false;
        }
        // 即使此时磁盘空间耗尽，当前进程也可立即退回安装包。
        *current = self
            .store
            .timeout(seq, self.source.as_ref())
            .unwrap_or_default();
        true
    }

    fn report(&self, unavailable: bool) -> Result<Report, &'static str> {
        let live = self.live.read().map_err(|_| "HOTFIX_STATE")?;
        let saved = self.store.status().map_err(|_| "HOTFIX_STATE")?;
        Ok(Report {
            active: live.sequence,
            pending: saved.pending,
            failed: saved.failed,
            revoked: live.sequence.is_some()
                && !live.needs_confirmation
                && saved.confirmed.is_none()
                && saved.pending.is_none(),
            unavailable,
        })
    }

    async fn check(self: &Arc<Self>) -> Result<(), ()> {
        let Ok(_guard) = self.checking.try_lock() else {
            return Ok(());
        };
        if self.trial().is_some() {
            return Ok(());
        }
        if let Some((release, data)) = download::fetch(&self.store).await? {
            let session = self.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                session
                    .store
                    .stage(&release, &data, session.source.as_ref())
            })
            .await
            .map_err(|_| ())?;
            match result {
                Ok(_) | Err(Error::Stale | Error::Busy) => (),
                Err(_) => return Err(()),
            }
        }
        Ok(())
    }
}

pub(super) async fn dispatch(
    webview: Webview,
    action: Action,
) -> Result<Option<Report>, &'static str> {
    let Some(session) = webview
        .try_state::<Arc<Session>>()
        .map(|s| s.inner().clone())
    else {
        return Ok(None);
    };
    match action {
        Action::Confirm => {
            if session.trial().is_some() {
                tauri::async_runtime::spawn_blocking(move || session.confirm())
                    .await
                    .map_err(|_| "HOTFIX_CONFIRM")??;
            }
            Ok(None)
        }
        Action::Check => {
            let unavailable = session.check().await.is_err();
            session.report(unavailable).map(Some)
        }
    }
}

fn watch_startup(webview: Webview) {
    if webview.label() != "main" {
        return;
    }
    let Some(session) = webview
        .try_state::<Arc<Session>>()
        .map(|s| s.inner().clone())
    else {
        return;
    };
    let Some(seq) = session.trial() else { return };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        if tauri::async_runtime::spawn_blocking(move || session.timeout(seq))
            .await
            .unwrap_or(false)
        {
            let _ = webview.reload();
        }
    });
}

fn direct_build(context: &Context<Wry>) -> Option<Build> {
    // 双重编译期门禁。常规本地构建、调试版和应用市场包不注册主界面替换能力。
    if !cfg!(all(feature = "custom-protocol", not(debug_assertions)))
        || option_env!("VITE_DIRECT_HOTFIX") != Some("1")
        || option_env!("VITE_APP_STORE_BUILD") == Some("1")
        || option_env!("VITE_HARMONY_STORE_BUILD") == Some("1")
        || option_env!("VITE_WEBSITE_DEMO") == Some("1")
    {
        return None;
    }
    let key = option_env!("MINI_HBUT_HOTFIX_PUBLIC_KEY")?;
    bind_build(context, key)
}

fn bind_build(context: &Context<Wry>, key: &str) -> Option<Build> {
    // 普通模块发布者及其公开的测试密钥没有替换主界面的权限。
    if crate::modules::module_manifest::TRUSTED_KEYS
        .iter()
        .any(|k| k.public_key_b64 == key)
    {
        return None;
    }
    let target = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    let names: Vec<_> = context.assets.iter().map(|(path, _)| path).collect();
    Build::new(
        &target,
        &context.package_info().version.to_string(),
        names.iter().map(|name| name.as_ref()),
        key,
    )
    .ok()
}

pub(crate) fn install(
    builder: Builder<Wry>,
    context: Context<Wry>,
) -> (Builder<Wry>, Context<Wry>) {
    let Some(build) = direct_build(&context) else {
        return (builder, context);
    };
    attach(builder, context, move |app| {
        let root = app.path().app_local_data_dir().ok()?;
        Some(Store::new(build, &root.join("shell-hotfix")))
    })
}

fn attach(
    builder: Builder<Wry>,
    mut context: Context<Wry>,
    resolve: impl FnOnce(&tauri::AppHandle) -> Option<Store> + Send + 'static,
) -> (Builder<Wry>, Context<Wry>) {
    let source = Arc::new(Source(context.assets));
    let live = Arc::new(RwLock::new(Boot::default()));
    context.assets = Box::new(Provider {
        source: source.clone(),
        live: live.clone(),
    });
    // Tauri 插件 setup 在主窗口创建前运行；Assets::setup 本身晚于首次导航，不能在那时选槽。
    let plugin = tauri::plugin::Builder::<Wry>::new("hbut-shell-hotfix")
        .setup(move |app, _| {
            let Some(store) = resolve(app) else {
                return Ok(());
            };
            let Ok(boot) = store.boot(source.as_ref()) else {
                return Ok(());
            };
            if let Ok(mut current) = live.write() {
                *current = boot;
            }
            app.manage(Arc::new(Session {
                store,
                source,
                live,
                checking: tokio::sync::Mutex::new(()),
            }));
            Ok(())
        })
        .on_webview_ready(watch_startup)
        .build();
    (builder.plugin(plugin), context)
}

#[cfg(all(test, windows))]
mod tests;
