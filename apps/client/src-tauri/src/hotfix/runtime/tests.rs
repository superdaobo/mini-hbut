use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::{env, fs, path::PathBuf};
use tauri::{WebviewUrl, WebviewWindowBuilder};

// 即使忽略交互测试，加载测试程序时仍需 WebView2 依赖的 Common Controls v6 清单。
#[cfg(target_env = "msvc")]
#[link(name = "resource")]
extern "C" {}

#[test]
fn ordinary_module_keys_cannot_update_the_shell() {
    let context = tauri::generate_context!();
    for key in crate::modules::module_manifest::TRUSTED_KEYS {
        assert!(bind_build(&context, key.public_key_b64).is_none());
    }
}

/// 手动集成测试。使用打包的真实前端与 WebView2，只挂载一个本地命令和临时数据目录。
/// 运行前设置 HBUT_HOTFIX_TEST_FEED 和 MINI_HBUT_HOTFIX_PUBLIC_KEY，构建时使用对应基准 dist。
#[test]
#[ignore = "需要 Windows WebView2 和匹配当前内置资源的离线签名补丁"]
fn signed_webview_boot() {
    let feed = PathBuf::from(env::var("HBUT_HOTFIX_TEST_FEED").unwrap());
    let expect_failure = env::var_os("HBUT_HOTFIX_TEST_BLANK").is_some();
    let mut context = tauri::generate_context!();
    let build = bind_build(&context, &env::var("MINI_HBUT_HOTFIX_PUBLIC_KEY").unwrap()).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::new(build, tmp.path());
    let feed = feed.join(store.directory());
    let manifest = fs::read(feed.join("latest.json")).expect("请检查编入的基准资源和清单路径");
    let release = store.candidate(&manifest).unwrap();
    let data = fs::read(feed.join(release.filename().unwrap())).unwrap();
    let seq = release.sequence();
    let builtin = |path: &str| {
        context
            .assets
            .get(&AssetKey::from(path))
            .map(Cow::into_owned)
    };
    store
        .stage(&release, &data, &builtin)
        .expect("真实 Tauri 资源重建失败");

    context.config_mut().identifier = "com.hbut.hotfix-check".to_owned();
    context.config_mut().app.windows.clear();
    context.config_mut().app.security.csp = Some(tauri::utils::config::Csp::Policy(
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ipc: http://ipc.localhost; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'none'".to_owned()
    ));
    let temp_browser = tmp.path().join("webview");
    let rendered = Arc::new(AtomicBool::new(false));
    let observed = rendered.clone();
    let staged = store.clone();
    let (builder, context) = attach(Builder::default().any_thread(), context, move |_| {
        Some(staged)
    });
    let app = builder
        .invoke_handler(tauri::generate_handler![crate::hotfix::shell_hotfix])
        .setup(move |app| {
            let session = app.state::<Arc<Session>>().inner().clone();
            assert_eq!(session.trial(), Some(seq));
            let painted = observed.clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Mini-HBUT UI test")
                .inner_size(420.0, 760.0)
                .visible(false)
                .data_directory(temp_browser)
                .initialization_script(r#"
                  const probe = window.setInterval(() => {
                    const view = document.querySelector('#app main.app-shell .view-transition-root > *');
                    if (view?.childElementCount && view.getBoundingClientRect().height > 0 &&
                        !document.querySelector('#native-splash, #app .splash-root, #app .view-error-boundary')) {
                      window.clearInterval(probe);
                      document.title = 'hbut-test-first-view';
                    }
                  }, 80);
                "#)
                .on_document_title_changed(move |_, title| {
                    if title == "hbut-test-first-view" {
                        painted.store(true, Ordering::Release);
                    }
                })
                .build()?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                for _ in 0..120 {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    if session.trial().is_none() && observed.load(Ordering::Acquire) {
                        break;
                    }
                }
                handle.exit(0);
            });
            Ok(())
        })
        .build(context)
        .unwrap();
    assert_eq!(app.run_return(|_, _| {}), 0);
    assert!(rendered.load(Ordering::Acquire), "切换后没有出现正常视图");
    let result = store.status().unwrap();
    if expect_failure {
        assert_eq!(result.failed, Some(seq));
        assert!(store.boot(&|_: &str| None).unwrap().overlay.is_none());
    } else {
        assert_eq!(result.confirmed, Some(seq));
        assert_eq!(result.failed, None);
    }
}
