# Android 端侧存储回归

这是单独的离线测试 APK。包名为 `com.hbut.mini.vaulttest`，无网络权限，只使用两个固定合成账号。测试载入与应用共用的 AndroidVault、JNI 运行时、设备身份和数据库模块。业务 APK 不打包此 Activity 或测试动态库。

## 构建

在 `apps/client/` 执行。先按客户端的 Android 构建说明准备 JDK、SDK、NDK、Rust arm64 目标和链接器，设好 `JAVA_HOME`、`ANDROID_HOME`。打包脚本默认使用 API 35、build-tools 36.0.0 和 Gradle 缓存的 AndroidX annotation-jvm。如有需要，用 `--api`、`--build-tools`、`--annotations`、`--lib` 指定本地版本或文件。

```sh
cargo build --manifest-path src-tauri/Cargo.toml --release --locked --example android_storage_probe --target aarch64-linux-android --no-default-features --features mobile-slim,bridge
python scripts/ci/package_android_storage_probe.py --out vault-probe-unsigned.apk
```

`--out` 必须是新文件。用本机专用调试证书签名。不要使用发布证书或把密钥写进仓库。将下文的 `$SERIAL` 设为专用测试模拟器编号，`$TEST_KEYSTORE` 指向调试证书。安装前确认目标为测试环境并关闭网络。

```sh
apksigner sign --ks "$TEST_KEYSTORE" --out vault-probe.apk vault-probe-unsigned.apk
apksigner verify --verbose vault-probe.apk
adb -s "$SERIAL" install -t vault-probe.apk
adb -s "$SERIAL" shell am start -W -n com.hbut.mini.vaulttest/.VaultProbe --ei phase 1
```

## 分三次冷启动

等待 Activity 显示 `Stage 1 PASS`，再执行下面两行。看到 `Stage 2 PASS` 后再执行一次这两行，将末尾的 2 改为 3。每次都要先停止进程，避免复用内存状态。

```sh
adb -s "$SERIAL" shell am force-stop com.hbut.mini.vaulttest
adb -s "$SERIAL" shell am start -W -n com.hbut.mini.vaulttest/.VaultProbe --ei phase 2
```

| 阶段 | 验证内容 |
| --- | --- |
| 1 | 写入两套会话和凭据，检查数据库密文、账号密钥不同、Ed25519 签验和长 OIDC 记录。调换槽位后解密必须失败。 |
| 2 | 重新校验公钥指纹、签验、会话与凭据。删除两套记录和设备身份。 |
| 3 | 再启动进程，确认设备身份、会话、账号密钥及凭据均已移除。 |

失败时只记录阶段、返回码和耗时。1–3 表示初始化或参数错误，10–54 见 `examples/android_storage_probe.rs`，90–92 分别代表动态库、槽位绑定和提供方检查。耗时包含动态库加载。硬件标识仅为此设备对 Android Keystore 包装密钥的报告，不能证明 Ed25519 私钥运算在硬件内完成。测试结束后可用 `adb -s "$SERIAL" uninstall com.hbut.mini.vaulttest` 移除测试包。
