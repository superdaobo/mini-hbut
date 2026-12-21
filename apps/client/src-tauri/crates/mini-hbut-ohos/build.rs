fn main() {
    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_ENV");
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("ohos") {
        // 链接 OpenHarmony NDK sysroot 内置的 ArkUI/ACE Node-API 共享库（libace_napi.z.so）
        println!("cargo:rustc-link-lib=dylib=ace_napi.z");
    }
}
