//! 离线发布前检查。只读构建产物和公钥，在临时目录走完真实安装和确认流程。
use hbut_hotfix::{Build, Store};
use std::{env, fs, path::Path};

fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let [platform, version, base, out, next] = args.as_slice() else {
        panic!("参数应为 <平台> <安装版本> <基准 dist> <发布根目录> <新 dist 或撤回时的 ->");
    };
    let base = Path::new(base);
    let paths: Vec<_> = fs::read_dir(base.join("assets"))
        .unwrap()
        .map(|e| format!("/assets/{}", e.unwrap().file_name().to_str().unwrap()))
        .collect();
    let key = env::var("MINI_HBUT_HOTFIX_PUBLIC_KEY").expect("未提供安装包公钥");
    let build = Build::new(platform, version, paths.iter().map(String::as_str), &key)
        .expect("构建或公钥不匹配");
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
