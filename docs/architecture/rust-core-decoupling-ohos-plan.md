# Mini-HBUT 端侧 Rust 核心解耦与鸿蒙（HarmonyOS NEXT）前置适配执行计划（Phase 1）

> - **仓库**：`superdaobo/mini-hbut`
> - **上级总纲**：[#1456](https://github.com/superdaobo/mini-hbut/issues/1456)（端侧核心解耦、安装包体积、安全存储、高可靠通知与多端转场）
> - **本阶段子 Epic**：[#1477](https://github.com/superdaobo/mini-hbut/issues/1477)（已通过 GitHub GraphQL Sub-issues 挂载于 `#1456` 下）
> - **执行 Sub-issues**：[#1478](https://github.com/superdaobo/mini-hbut/issues/1478) · [#1479](https://github.com/superdaobo/mini-hbut/issues/1479) · [#1480](https://github.com/superdaobo/mini-hbut/issues/1480) · [#1481](https://github.com/superdaobo/mini-hbut/issues/1481) · [#1482](https://github.com/superdaobo/mini-hbut/issues/1482) · [#1483](https://github.com/superdaobo/mini-hbut/issues/1483) · [#1484](https://github.com/superdaobo/mini-hbut/issues/1484)
> - **文档状态**：**Phase 1 架构治理已落地验收（含诚实分层 OHOS 交叉编译记录，完整 `.so` 链接待装有 OpenHarmony NDK 的环境补跑）**

---

## 一、目标、范围与不可越线的硬边界

### 1.1 阶段目标

完成 Mini-HBUT 端侧约 11 万行 Rust 业务后端与 Tauri 宿主的物理隔离，抽离零 Tauri 依赖的核心业务库 `mini-hbut-core`，同步剥离 `http_server` 本地桥接对 `tauri::AppHandle` 的强耦合、收口前端业务层残余 `@tauri-apps/*` 直接引用并预留 `harmony` 运行时适配位，最终验证核心库与最小桥接层可针对 `aarch64-unknown-linux-ohos` 完成交叉编译，同时保证现有五端（Windows / macOS / Linux / Android / iOS）零性能损耗、零功能回归、零 CI 路径破坏。

### 1.2 范围边界

| 维度 | 本阶段包含（In Scope） | 本阶段不包含（Out of Scope，留待 Phase 2+） |
| :--- | :--- | :--- |
| **Rust 后端** | 清理 OHOS 条件编译与多余 C 依赖；消除 `tauri::async_runtime` 与 `HBUT_DB_PATH` 隐式全局耦合；抽离 4 组平台边界 Trait；拆分零 Tauri 依赖 `mini-hbut-core`；解耦 `http_server` 的 `AppHandle` 依赖；建立最小非 Tauri 统一命令分发与 `aarch64-unknown-linux-ohos` 交叉编译验证 | ArkTS 原生宿主工程（`apps/harmony/`）与 UI 页面；鸿蒙 `FormExtensionAbility` 桌面卡片、`WorkScheduler` 后台任务、`Asset Store Kit` 实机接入；鸿蒙商店打包上架 |
| **前端代码** | 收口业务/工具层残余 7 个直接 `import '@tauri-apps/*'` 文件至 `apps/client/src/platform/`；扩展 `RuntimePlatform` 预留 `'harmony'` 及单元测试 | 修改现有页面 UI/交互逻辑；改动 `/app-demo` 演示数据或官网 `website-next/`（仅同步因源码迁移受影响的技术文档路径） |
| **服务端契约** | 保持与 `identity-platform` 既有 schema 100% 兼容 | 不修改 `identity-platform` 生产数据库迁移（`devices.platform` 枚举扩展留待 Phase 2） |

### 1.3 八条不可越线的硬边界

1. **保持 `apps/client/src-tauri/Cargo.toml` 为 Workspace 根**：绝不在仓库根目录新建 Cargo Workspace，保证 `apps/client/src-tauri/target/` 产物路径与 `.github/workflows/{ci,dev-build,release,ios-testflight}.yml` 全部脚本零改动、零破坏。
2. **Tauri 五端保持零性能损耗直调**：Tauri 壳的 `#[tauri::command]` 必须继续以原生 Rust 强类型方式直接调用 `mini-hbut-core` 函数，**禁止**让五端绕道走鸿蒙专用的 JSON 字符串统一分发器（保持现有 `lto = "fat"` + `codegen-units = 1` 跨 crate 内联无额外开销）。
3. **1 Implementation Issue = 1 独立 PR**：每个 Sub-issue 对应单一可独立审查、独立验证、独立回滚的 PR，PR 正文末尾包含唯一一条 `Closes #<number>`。
4. **工作区隔离**：所有执行均基于最新 `origin/main` 拉出全新干净 `git worktree` 与独立分支作业，绝不污染主工作区未提交修改。
5. **精确透传 Cargo features**：`hbut-helper/Cargo.toml` 必须将 `mobile-full`、`mobile-slim`、`bridge` 严格透传至 `mini-hbut-core`，严禁把桌面或 `mobile-full` 依赖漏编进 Android / iOS 安装包（受 `docs/size-baseline.json` 保护）。
6. **守住 `keyring` 三桌面原生后端门禁（#670）**：Windows（`windows-native`）、macOS（`apple-native`）、Linux（`sync-secret-service`）的 `cargo tree -i keyring` 断言与跨实例 roundtrip 单测必须全绿，严禁静默退化为 mock 存储。
7. **遵守服务端 `devices.platform` 枚举契约**：`identity-platform/core/migrations/0001_initial.sql:69-70` 约束为 `CHECK (platform IN ('windows', 'macos', 'linux', 'android', 'ios', 'unknown'))`。Phase 1 下 `target_env = "ohos"` 须排除桌面 `"linux"` 并落在合法值 `"unknown"`，禁止提前发送未迁移的新字符串导致生产入库失败。
8. **诚实汇报工具链状态**：严禁在缺少 OpenHarmony NDK 的环境中假称已链接产出 `.so`，必须明确区分 `cargo tree` / 纯 Rust `cargo check` / 宿主机无 Tauri 冒烟测试与含 C/ASM（`ring`、`rusqlite`）完整 NDK 链接验证状态。

---

## 二、GitHub Issue 链全景与交付进度

### 2.1 子任务交付总览

| 序号 | Issue | 标题 | 交付 PR | 合入主干 | 状态 |
| :---: | :---: | :--- | :---: | :---: | :---: |
| S1 | [#1478](https://github.com/superdaobo/mini-hbut/issues/1478) | `[Rust][OHOS] 清理 Cargo 交叉编译依赖阻塞与 linux/ohos 条件编译误命中` | [#1485](https://github.com/superdaobo/mini-hbut/pull/1485) | `f01689212` | `DONE` |
| S7 | [#1479](https://github.com/superdaobo/mini-hbut/issues/1479) | `[Frontend][Platform] 收口业务层残余 @tauri-apps/* 直接依赖并预留 HarmonyOS 运行时适配位` | [#1486](https://github.com/superdaobo/mini-hbut/pull/1486) | `1859ebbfc` | `DONE` |
| S2 | [#1480](https://github.com/superdaobo/mini-hbut/issues/1480) | `[Rust][Core] 消除核心层对 tauri::async_runtime 与 HBUT_DB_PATH 隐式全局路径的耦合` | [#1487](https://github.com/superdaobo/mini-hbut/pull/1487) | `e5c5a5960` | `DONE` |
| S3 | [#1481](https://github.com/superdaobo/mini-hbut/issues/1481) | `[Rust][Core] 抽象端侧运行时路径、安全密钥与宿主桥接边界` | [#1488](https://github.com/superdaobo/mini-hbut/pull/1488) | `5f1f2d4d3` | `DONE` |
| S4 | [#1482](https://github.com/superdaobo/mini-hbut/issues/1482) | `[Rust][Core] 抽离零 Tauri 依赖的核心业务 crate（mini-hbut-core）并保障五端零回归` | [#1489](https://github.com/superdaobo/mini-hbut/pull/1489)（配套测试路径修复 [#1491](https://github.com/superdaobo/mini-hbut/pull/1491)） | `d4f1b2229` / `608cefb1b` | `DONE` |
| S5 | [#1483](https://github.com/superdaobo/mini-hbut/issues/1483) | `[Rust][Bridge] 剥离 http_server 本地桥接核心对 tauri::AppHandle 的强依赖` | [#1490](https://github.com/superdaobo/mini-hbut/pull/1490) | `0772cf2b0` | `DONE` |
| S6 | [#1484](https://github.com/superdaobo/mini-hbut/issues/1484) | `[Rust][OHOS][CI] 建立 aarch64-unknown-linux-ohos 交叉编译验证、最小 NAPI 桥接冒烟与五端全量回归门禁` | 本次 PR | 待合入 | `IN_PROGRESS` |

### 2.2 依赖关系 DAG

```text
Wave 1:   #1478 (Cargo/OHOS 门控) ─────────┐             #1479 (前端平台桥收口 & harmony 占位)
                                           │                        │
Wave 2:                      ┌─────────────┴─────────────┐          │
                             ▼                           ▼          │
                   #1480 (去 async_runtime/DB env)  #1481 (4 组边界) │
                             └─────────────┬─────────────┘          │
                                           ▼                        │
Wave 3:                          #1482 (抽离 mini-hbut-core)        │
                                           │                        │
Wave 4:                                    ├──→ #1483 (http_server) │
                                           │            │           │
Wave 5:                                    └────────────┴───────────┴──→ #1484 (OHOS 交叉编译 + 防回流 + 五端验收)
```

---

## 三、核心技术架构蓝图（实际落地结构）

### 3.1 当前 Cargo Workspace 布局

继续以 `apps/client/src-tauri/Cargo.toml` 为唯一 Workspace 根（保留全部既有成员与 `target/` 路径）：

```text
apps/client/src-tauri/
├── Cargo.toml                           # [workspace] 根 + Tauri 薄壳包 hbut-helper
├── Cargo.lock                           # 统一锁文件（保持路径不变）
├── build.rs                             # Tauri AppManifest 命令清单（319 条命令不变）
├── capabilities/                        # Tauri v2 ACL 授权（不变）
├── src/                                 # Tauri 薄壳：lib.rs、transport/tauri/*、http_server/*（仅 tauri_host.rs 接触 AppHandle）
├── plugins/
│   └── tauri-plugin-hbut-background/    # 既有移动后台插件（不变）
└── crates/
    ├── hbut-domain/                     # 共享纯领域模型（既有，已通过 aarch64-unknown-linux-ohos cargo check）
    ├── hbut-android-runtime/            # Android KeyStore 原生运行时（既有，保留零退化）
    ├── mini-hbut-core/                  # 【#1482 新增】纯 Rust 业务内核（215 个 .rs 文件，零 tauri / tauri-plugin-* 依赖）
    │   ├── Cargo.toml                   # features: mobile-full / mobile-slim / bridge / testing（精确透传）
    │   └── src/
    │       ├── lib.rs
    │       ├── ports/                   # 4 组平台抽象 Trait（RuntimePaths / SecretStore / HostBridge / ModuleHost）+ 测试替身
    │       ├── context.rs               # CoreContext（显式持有 db_path / ports）
    │       ├── dispatch.rs              # 【#1484 新增】非 Tauri 宿主专用统一 JSON 命令分发器（hbut-helper 零调用）
    │       ├── http_client/             # 零耦合教务/校园网/超星/图书馆/一码通协议客户端
    │       ├── application/             # 业务用例服务层（AuthService / AcademicReadService / ScheduleService 等）
    │       ├── infrastructure/db/       # SQLite 显式路径连接管理、迁移与全部 repositories
    │       ├── grade/                   # GradeService（成绩域统一服务）
    │       ├── identity/                # 设备密钥逻辑、OIDC PKCE、RS256 验签（去 tauri 命令壳）
    │       ├── school_verify/           # 学号核验核心协议（去 tauri 命令壳）
    │       ├── modules/                 # 纯业务模块（一码通/体育场馆 SM2/AI/天气/校内消息/超星签到解码等）
    │       ├── utils/                   # 含 ics.rs 等共享纯工具（架构守卫第 5 项新唯一定义源）
    │       └── parser.rs / secret_envelope.rs / semester_catalog.rs / qxzkb_options.rs / runtime_log.rs
    └── mini-hbut-ohos/                  # 【#1484 新增】面向 aarch64-unknown-linux-ohos 的极薄桥接骨架
        ├── Cargo.toml                   # crate-type = ["cdylib", "rlib"]，零 tauri* 依赖
        └── src/lib.rs                   # init_core / invoke_command + C ABI 导出符号 + 宿主机无 Tauri 冒烟测试
```

### 3.2 四组平台抽象 Trait 契约（#1481）

核心业务统一通过 `CoreContext` / `CorePorts` 持有以下 4 个零 Tauri 依赖的 Trait 对象（`Arc<dyn ... + Send + Sync>`）：

- `RuntimePaths`：`app_data_dir` / `app_cache_dir` / `db_path` / `export_dir`
- `SecretStore`：`get_secret` / `set_secret` / `delete_secret` / `is_persistent_backend`（桌面三端走 `OsKeyringSecretStore` 实盘持久化，Android 保持 `hbut-android-runtime` KeyStore 兼容，测试提供 `InMemorySecretStore` / `FailingSecretStore`，OHOS Phase 1 诚实声明非持久化占位待 Phase 2 接入 HUKS）
- `HostBridge`：`open_external_url` / `send_local_notification` / `schedule_local_notification` / `write_widget_snapshot` / `emit_event`
- `ModuleHost`：`module_cache_root`

### 3.3 OHOS 交叉编译 4 项精准排雷实际落地（#1478 & #1484）

| 排雷项 | 实际落地状态 |
| :--- | :--- |
| **1. `target_os = "linux"` 误命中** | `Cargo.toml` 桌面段与 Linux `keyring` 段及全量 8 个 Rust 源文件均已补充 `not(target_env = "ohos")`；`identity/models.rs` 中 OHOS 落入合法值 `"unknown"`（严格遵守 `0001_initial.sql` CHECK 约束）。 |
| **2. `zip` 去除无用 C 依赖** | 保留并锁定 `zip = { version = "9.0.5", default-features = false, features = ["deflate-flate2-zlib-rs"] }`，`zstd-sys`、`libbz2-rs-sys` 与 `zopfli` 均已清零。 |
| **3. `tokio-tungstenite` 根证书** | 已由 `rustls-tls-native-roots` 切换为 `rustls-tls-webpki-roots`（且仅 `mobile-full` 启用，不进入 `mobile-slim` / OHOS 默认构建）。 |
| **4. `ring` & `rusqlite(bundled)` OHOS NDK 链接** | 见下方第七章诚实分层验收结果与可复现 OpenHarmony NDK 工具链前置命令。 |

---

## 四、持续防回流架构与 CI 门禁矩阵（#1484 已固化）

1. **`.github/workflows/ci.yml`（`test-rust` job）**：
   - 独立运行 `cargo test --locked -p hbut-domain`、`cargo test --locked -p mini-hbut-core --lib` 与 `cargo test --locked -p mini-hbut-ohos --lib`；
   - 断言 `cargo tree -p mini-hbut-core -e normal` 与 `cargo tree -p mini-hbut-ohos -e normal` 绝对不含任何 `tauri*` 依赖；
   - 断言 `apps/client/src-tauri/src/` 中对 `mini_hbut_core::dispatch` / `CoreDispatcher` 的引用数为 `0`（守住五端强类型直调零损耗红线）；
   - 安装 `aarch64-unknown-linux-ohos` target，执行 `cargo check --locked -p hbut-domain --target aarch64-unknown-linux-ohos`，并断言 `mini-hbut-core` 与 `mini-hbut-ohos` 的 OHOS 依赖树绝对不含 `tauri*`、`xcap`、`notify-rust`、`rfd`、`sync-secret-service`；
   - 三桌面 OS（Linux `sync-secret-service`、macOS `apple-native`、Windows `windows-native`）继续全量执行 `#670` `keyring` 原生后端断言与测试。
2. **`apps/client/scripts/check_arch_guards.mjs`**：
   - 第 5 项已升级指向 `src-tauri/crates/mini-hbut-core/src/utils/ics.rs` 为唯一定义源并断言旧文件不存在；
   - 新增第 9 项：扫描 `apps/client/src/`（排除 `src/platform/` 与测试文件）强制断言 `@tauri-apps/*` 直接引用数为 `0`；
   - 新增第 10 项：扫描 `apps/client/src-tauri/src/` 强制断言零调用 `mini_hbut_core::dispatch` / `CoreDispatcher`。

---

## 五、OpenHarmony NDK 工具链前置与实测分层验收记录（#1484 诚实记录）

### 5.1 宿主机环境探测与分层验证实测结果

- **实测宿主机环境**：Windows 11 (`x86_64-pc-windows-msvc`)、`rustc 1.92.0 (ded5c06cf 2025-12-08)`、`cargo 1.92.0 (344c4567c 2025-10-21)`；已安装 `aarch64-unknown-linux-ohos` rustup target。
- **OpenHarmony NDK 探测结论**：当前宿主机未设置 `OHOS_NDK_HOME` / `DEVECO_SDK_HOME` / `HARMONY_NDK`，`PATH` 中未找到 `aarch64-unknown-linux-ohos-clang`，常规目录中未检测到 OpenHarmony SDK Native LLVM。

| 分层 | 验证项与实跑命令 | 真实退出码 | 实测结果与诚实说明 |
| :--- | :--- | :---: | :--- |
| **Layer 1 · OHOS 依赖树纯净化** | `cargo tree --manifest-path apps/client/src-tauri/Cargo.toml -p mini-hbut-core --target aarch64-unknown-linux-ohos -e normal` 与 `-p mini-hbut-ohos` | `0` | ✅ 通过（`mini-hbut-core`: 565 包 / 0 禁用项；`mini-hbut-ohos`: 569 包 / 0 禁用项；`keyring v3.6.3 []`，零 `tauri*`/`xcap`/`notify-rust`/`rfd`/`sync-secret-service`） |
| **Layer 2 · 纯 Rust OHOS 交叉检查** | `cargo check --manifest-path apps/client/src-tauri/Cargo.toml -p hbut-domain --target aarch64-unknown-linux-ohos` | `0` | ✅ 通过（7.93s），验证 `aarch64-unknown-linux-ohos` std 与纯 Rust 领域层交叉编译链路畅通 |
| **Layer 3 · 宿主机无 Tauri 独立单测与 C ABI 冒烟** | 无前端 `dist` 下执行 `cargo test -p mini-hbut-core --lib` 与 `cargo test -p mini-hbut-ohos --lib` | `0` | ✅ 通过（`mini-hbut-core`: 1050 passed / 0 failed；`mini-hbut-ohos`: 2 passed / 0 failed，覆盖 `init_core`、`invoke_command`、SQLite 缓存、凭据存储及 `mini_hbut_ohos_*` C ABI 导出与空指针防御） |
| **Layer 4 · 含 C/ASM（`ring` + `libsqlite3-sys`）的 OHOS 交叉编译与 `.so` 链接** | `cargo check -p mini-hbut-core --target aarch64-unknown-linux-ohos` 与 `cargo check -p mini-hbut-ohos --target aarch64-unknown-linux-ohos` | `101`（无 NDK 宿主机） | ⏳ **未产出 `.so`（诚实记录，不伪造通过）**：全部纯 Rust crate 顺利进入 `Checking`，仅 `ring v0.17.14` 与 `libsqlite3-sys v0.39.1` 在 `build.rs` 调用 `cc-rs` 编译 C/ASM 目标代码时因宿主机未安装 OpenHarmony NDK 返回 `ToolNotFound: failed to find tool "cc"`。需在安装 OpenHarmony SDK（Native LLVM + sysroot）的环境按 5.2 节命令补跑链接并产出 `libmini_hbut_ohos.so`。 |

### 5.2 在装有 OpenHarmony NDK 的环境中复现完整 `.so` 交叉编译与链接

1. **前置依赖**：
   - Rust 工具链（`>= 1.85`，已验证 `1.92.0`）及目标标准库：
     ```bash
     rustup target add aarch64-unknown-linux-ohos
     ```
   - OpenHarmony SDK Native 工具链（来自 DevEco Studio SDK 或 OpenHarmony 公共仓 `ohos-sdk` Linux/Windows/macOS 发行包，包含 `native/llvm/bin/clang`、`llvm-ar` 与 `native/sysroot`），假设解压于 `$OHOS_NDK_HOME`。

2. **创建封装脚本并配置目标 C 编译器 / 链接器（Linux / macOS 示例）**：
   ```bash
   export OHOS_NDK_HOME="/path/to/ohos-sdk/native"
   export OHOS_LLVM="$OHOS_NDK_HOME/llvm/bin"
   export OHOS_SYSROOT="$OHOS_NDK_HOME/sysroot"

   cat > /tmp/ohos-aarch64-clang <<EOF
   #!/usr/bin/env bash
   exec "$OHOS_LLVM/clang" --target=aarch64-linux-ohos --sysroot="$OHOS_SYSROOT" "\$@"
   EOF
   chmod +x /tmp/ohos-aarch64-clang

   export CC_aarch64_unknown_linux_ohos="/tmp/ohos-aarch64-clang"
   export CXX_aarch64_unknown_linux_ohos="/tmp/ohos-aarch64-clang"
   export AR_aarch64_unknown_linux_ohos="$OHOS_LLVM/llvm-ar"
   export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER="/tmp/ohos-aarch64-clang"
   ```
   > 若在 Windows 宿主机交叉构建，将上述包装器写为 `.cmd`（调用 `%OHOS_NDK_HOME%\llvm\bin\clang.exe --target=aarch64-linux-ohos --sysroot=%OHOS_NDK_HOME%\sysroot %*`）并设置相同 4 个环境变量即可；亦可直接使用社区维护的 `ohrs` / `cargo-ohos` 工具自动注入相同变量。

3. **执行含 `ring` 与 `rusqlite(bundled)` 的完整编译与 `.so` 产出**：
   ```bash
   cargo check --manifest-path apps/client/src-tauri/Cargo.toml -p mini-hbut-core --target aarch64-unknown-linux-ohos
   cargo build --release --manifest-path apps/client/src-tauri/Cargo.toml -p mini-hbut-ohos --target aarch64-unknown-linux-ohos
   # 预期产物路径（未改动 Workspace 根 target 约定）：
   # apps/client/src-tauri/target/aarch64-unknown-linux-ohos/release/libmini_hbut_ohos.so
   ```

---

## 六、风险评估与回滚方案

| 风险项 | 影响等级 | 预防措施 | 回滚方案 |
| :--- | :---: | :--- | :--- |
| `crates/mini-hbut-core` 抽离导致 Android/iOS 移动包体积越界 | 高 | 精确透传 `mobile-slim` / `mobile-full` / `bridge` 特性，实测验证 `aarch64-linux-android` 下 `mobile-slim,bridge`（372 包，无 `tokio-tungstenite`/`qrcode`）与 `mobile-full`（376 包）精确裁剪 | 每个 Sub-issue 均为独立 squash PR，按倒序 `git revert` 单 PR 即可 100% 恢复原结构 |
| 桌面三端 `keyring` 静默退化为 mock（#670） | 高 | 所有 Rust PR 强制跑通 Linux (`sync-secret-service`) / macOS (`apple-native`) / Windows (`windows-native`) 三端 CI 断言 | 发现任一平台断言失败即阻断合并 |
| 未来代码向 `mini-hbut-core` 回流 `tauri*` 或向前端业务层回流 `@tauri-apps/*` | 中 | 已在 `.github/workflows/ci.yml` 与 `apps/client/scripts/check_arch_guards.mjs` 固化永久机械门禁 | PR 阶段自动拦截 |
| 无 OpenHarmony NDK 宿主机无法链接 `.so` | 中 | 按第 5 章分层如实记录验证状态，并提供 5.2 节精确可复现 NDK 链接命令供有 NDK 环境独立补跑 | 绝不伪造 `.so` 产出或弱化任何门禁断言 |
