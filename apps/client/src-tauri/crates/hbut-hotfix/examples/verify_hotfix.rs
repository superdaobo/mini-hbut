//! 整包发布时记录基准，离线签发时在临时目录走完真实安装和确认流程。
use hbut_hotfix::{Build, Store};
use std::{env, fs, path::Path};

fn identify(base: &Path, platform: &str, version: &str, key: &str) -> Build {
    assert!(base.join("index.html").is_file(), "缺少基准入口");
    let paths: Vec<_> = fs::read_dir(base.join("assets"))
        .unwrap()
        .map(|e| format!("/assets/{}", e.unwrap().file_name().to_str().unwrap()))
        .collect();
    Build::new(platform, version, paths.iter().map(String::as_str), key).expect("构建或公钥不匹配")
}

fn record(base: &Path, platform: &str, key: &str) {
    let host = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read(host.join("tauri.conf.json")).unwrap()).unwrap();
    let version = config["version"].as_str().expect("缺少安装包版本");
    let build = identify(base, platform, version, key);
    // 在构建机提前发现误用模块公钥。客户端仍独立按实际 TRUSTED_KEYS 拒绝该配置。
    let registry =
        fs::read_to_string(host.join("crates/mini-hbut-core/src/modules/module_manifest.rs"))
            .unwrap();
    assert!(!registry.contains(key), "主界面不能复用微模块签名密钥");
    let receipt = serde_json::json!({"directory":build.directory(), "public_key":key});
    fs::write(
        base.parent().unwrap().join("hotfix-base.json"),
        serde_json::to_vec_pretty(&receipt).unwrap(),
    )
    .expect("记录发布基准失败");
    println!("已记录 {}", build.directory());
}

fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let key = env::var("MINI_HBUT_HOTFIX_PUBLIC_KEY").expect("未提供安装包公钥");
    if let [action, platform, base] = args.as_slice() {
        assert_eq!(action, "record");
        return record(Path::new(base), platform, &key);
    }
    let [platform, version, base, out, next] = args.as_slice() else {
        panic!("参数应为 <平台> <安装版本> <基准 dist> <发布根目录> <新 dist 或撤回时的 ->");
    };
    let base = Path::new(base);
    let build = identify(base, platform, version, &key);
    let feed = Path::new(out).join(build.directory());
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::new(build, tmp.path());
    let builtin = |name: &str| fs::read(base.join(name.trim_start_matches('/'))).ok();
    let release = store
        .candidate(&fs::read(feed.join("latest.json")).unwrap())
        .expect("清单验签失败");
    let data = release
        .filename()
        .map(|name| fs::read(feed.join(name)).unwrap())
        .unwrap_or_default();
    store
        .stage(&release, &data, &builtin)
        .expect("补丁重建或完整性校验失败");
    let boot = store.boot(&builtin).unwrap();
    if next == "-" {
        assert!(release.filename().is_none() && boot.overlay.is_none());
        println!("撤回校验通过");
        return;
    }
    let seq = boot.sequence.expect("未进入试运行");
    let overlay = boot.overlay.unwrap();
    let next = Path::new(next);
    let mut all = vec!["/index.html".to_owned()];
    for entry in fs::read_dir(next.join("assets")).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_file() {
            all.push(format!("/assets/{}", entry.file_name().to_str().unwrap()));
        }
    }
    for name in &all {
        let bytes = overlay
            .get(name)
            .map(Vec::from)
            .or_else(|| builtin(name))
            .expect("重建资源缺失");
        assert_eq!(
            bytes,
            fs::read(next.join(&name[1..])).unwrap(),
            "重建不一致: {name}"
        );
    }
    store.confirm(seq).unwrap();
    let normal = store.boot(&builtin).unwrap();
    assert_eq!(normal.sequence, Some(seq));
    assert!(!normal.needs_confirmation);
    println!("补丁 {seq} 通过，{} 项入口与资源逐字节一致", all.len());
}
