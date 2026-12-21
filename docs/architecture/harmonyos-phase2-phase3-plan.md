# Mini-HBUT 鸿蒙（HarmonyOS NEXT）Phase 2 & Phase 3 工程实施与自动化验收实证

> - **仓库**：`superdaobo/mini-hbut`
> - **上级总纲**：[#1456](https://github.com/superdaobo/mini-hbut/issues/1456)
> - **Phase 1 子 Epic**：[#1477](https://github.com/superdaobo/mini-hbut/issues/1477)（全部 8 个子单 `#1478`–`#1484` + `#1493` 均已合入关闭，满足关闭条件）
> - **Phase 2 子 Epic（鸿蒙 MVP / AGC 邀测基线）**：[#1494](https://github.com/superdaobo/mini-hbut/issues/1494)（`#1496`、`#1497`、`#1499`、`#1500`、`#1501` 全部合入关闭，满足关闭条件）
> - **Phase 3 子 Epic（原生加固 / 商店合规 / 上架准备）**：[#1495](https://github.com/superdaobo/mini-hbut/issues/1495)（自动化 4 单 `#1498`、`#1502`、`#1503`、`#1504` 已完成闭环；人工外部资质与发布门禁单 **`#1505`** 保持 `OPEN` 交由维护者线下推进）

---

## 一、全链路目标与自动 / 人工停机边界

本计划承接已完成并合入 `main` 的 Phase 1（`mini-hbut-core` 零 Tauri 物理隔离与前端 `harmony` 适配骨架），明确划分为两条隔离边界：

1. **自动化工程闭环（共 10 个独立 Issue = 10 个独立 squash PR + 1 个 Checkpoint 3 跨模块修缮 PR）**：
   - **Phase 1 收尾（1 单）**：`#1493`（迁移 `scripts/check_release.mjs` 至 `website-next/`，旧 `website/` 零修改）。
   - **Phase 2 鸿蒙 MVP（5 单）**：`#1496`（OHOS NDK 云端 `.so` CI）→ `#1497`（分域高频核心命令全接线）→ `#1499`（异步 NAPI + 进程内内存态 `tower::ServiceExt::oneshot` Scheme 路由转发）→ `#1500`（`apps/harmony/` ArkTS Stage 薄壳 + `$rawfile` 离线加载 + `minihbut-app://localhost` + `window.__MINIHBUT_OHOS__` JSBridge）→ `#1501`（`Asset Store Kit` + `HUKS` 硬件级安全凭据）。
   - **Phase 3 原生与商店合规（4 单）**：`#1498`（`VITE_HARMONY_STORE_BUILD=1` 全会话编译期合规裁剪 + 首启隐私拦截与数据彻底清空）→ `#1502`（3 类 `FormExtensionAbility` 桌面卡片 + `minihbut://` 深链冷/热启动安全路由）→ `#1503`（`reminderAgentManager` 代理提醒 + `WorkSchedulerExtensionAbility` 直调 `.so` 后台巡检 + 免宽权 Picker 导出 + `resources/dark` 与折叠屏/大屏 UX）→ `#1504`（鸿蒙商店合规构建与静态上架自检 CI + `docs/harmony-store/` 全套 Runbook + 全端回归）。
2. **人工外部资质与发布门禁（停机边界 — `#1505`）**：
   - **`#1505`** 涉及维护者真实身份证实名认证、免费软著/电子版权、云服务商工信部 APP 变更备案新增 HarmonyOS 平台、AGC Release `.p12`/`.cer`/`.p7b` 签名、本地 DevEco Studio `.app` 打包、真机安装与 AGC 邀测/云测试及正式提审，严格保持 `OPEN` 由维护者亲自完成，绝不伪造。

---

## 二、已冻结架构约定

| 维度 | 冻结约定 | 落盘守护位置 |
| :--- | :--- | :--- |
| **鸿蒙包名（`bundleName`）** | `com.hbut.mini` | `apps/harmony/AppScope/app.json5`、`scripts/verify_harmony_project.mjs` |
| **ArkWeb 安全离线 Scheme** | `minihbut-app://localhost`（`WebSchemeHandler` + `$rawfile('web/...')`，零明文 `127.0.0.1:4399` 端口） | `apps/harmony/entry/src/main/ets/bridge/SchemeRouter.ets` |
| **前端 ↔ ArkTS 全局桥** | `window.__MINIHBUT_OHOS__`（22 个标准方法 1:1 契约校验） | `JsBridgeProxy.ets`、`apps/client/src/platform/{types,adapters/harmony}.ts` |
| **OpenHarmony NDK 编译** | GitHub Actions Ubuntu Runner 自动经官方 SHA256 校验下载缓存 OpenHarmony `5.0.1-Release` Native NDK，实编链接含 `ring` + `libsqlite3-sys` 的 AArch64 `libmini_hbut_ohos.so` | `scripts/build_ohos_so.sh`、`.github/workflows/ohos-ndk-build.yml`、`.github/workflows/harmony-store-ci.yml` |
| **五端零性能损耗红线** | `apps/client/src-tauri/src/` 保持 **0 引用** `mini_hbut_core::dispatch`，Workspace 根维持 `apps/client/src-tauri/Cargo.toml` | `apps/client/scripts/check_arch_guards.mjs` 第 10 项、`.github/workflows/ci.yml` |
| **旧目录与服务端契约** | `website/` 与 `identity-platform/` 生产迁移 **0 行修改** | 全阶段 `git diff` 零变更校验 |
| **密钥与构建缓存防护** | `.gitignore` + `secret-guard` + `verify_harmony_project.mjs` + `verify_harmony_store_compliance.mjs` 四重拦截 `.p12`/`.csr`/`.cer`/`.p7b`/`.jks`/`.keystore` 及签名口令 | `.gitignore`、`scripts/guard_sensitive_uploads.mjs` |
| **商店全会话合规（零 AB 面）** | `VITE_HARMONY_STORE_BUILD=1` 全会话禁用自更新/热更新/远程模块/小游戏/AI 对话/UGC 论坛/管理面板/赞助码，物理剔除 8 个高风险视图 | `apps/client/vite.config.ts`、`app_store_policy.ts`、`scripts/verify_harmony_store_compliance.mjs` |

---

## 三、全 10 单自动化交付与云端 CI 实证总表

| 阶段 | Issue | 交付内容摘要 | 交付 PR | 主干提交 | 关键云端 CI 绿灯实证 |
| :---: | :---: | :--- | :---: | :---: | :--- |
| P1 收尾 | [#1493](https://github.com/superdaobo/mini-hbut/issues/1493) | 迁移 `scripts/check_release.mjs` 与 `release-readiness.yml` 至 `website-next/`（旧 `website/` 零改动） | [#1506](https://github.com/superdaobo/mini-hbut/pull/1506) | `0d75dad18` | `CI` `50707744606` / `Sync Website` `50708228954` |
| P2-1 | [#1496](https://github.com/superdaobo/mini-hbut/issues/1496) | `scripts/build_ohos_so.sh` + `.github/workflows/ohos-ndk-build.yml` 云端真编验真 `libmini_hbut_ohos.so` | [#1507](https://github.com/superdaobo/mini-hbut/pull/1507) | `7fa1f5df6` | `OHOS NDK` `50711530061` & `50712135384` |
| P2-2 | [#1497](https://github.com/superdaobo/mini-hbut/issues/1497) | 分域重构 `mini-hbut-core/src/dispatch/` 覆盖 114+ 高频校园核心业务命令与 41 条 `UNSUPPORTED_ON_HARMONY` | [#1508](https://github.com/superdaobo/mini-hbut/pull/1508) | `ad1135363` | `OHOS NDK` `50716003722` / 三桌面 `CI` `50716003767` |
| P2-3 | [#1499](https://github.com/superdaobo/mini-hbut/issues/1499) | `mini-hbut-ohos` 异步 NAPI (`libace_napi.z.so`) + `InMemorySchemeBridge` (`tower::oneshot`，零 TCP 端口) | [#1509](https://github.com/superdaobo/mini-hbut/pull/1509) | `3fb73b66e` | `OHOS NDK` `50722493075`（5 符号验真） / `CI` `50722493059` |
| P2-4 | [#1500](https://github.com/superdaobo/mini-hbut/issues/1500) | `apps/harmony/` Stage 薄壳工程、`SchemeRouter`、`JsBridgeProxy`、`sync_harmony_assets.mjs` 与密钥门禁 | [#1510](https://github.com/superdaobo/mini-hbut/pull/1510) | `4094a934e` | `CI` `50725501406` / `CodeQL` `50725501487` |
| P2-5 | [#1501](https://github.com/superdaobo/mini-hbut/issues/1501) | `HardwareSecretStore` (`@kit.AssetStoreKit` 分片存储) + `HuksKeyGuard` (`@kit.UniversalKeystoreKit`) 替换内存占位 | [#1511](https://github.com/superdaobo/mini-hbut/pull/1511) | `41494bec2` | `OHOS NDK` `50727603977` / 三桌面 `CI` `50727604099` |
| P3-1 | [#1498](https://github.com/superdaobo/mini-hbut/issues/1498) | `VITE_HARMONY_STORE_BUILD=1` 全会话合规裁剪（8 视图物理剔除）+ 首启隐私拦截与 `wipeAllLocalUserData()` | [#1512](https://github.com/superdaobo/mini-hbut/pull/1512) | `c0a22a890` | `CI` `50731516288` / `build-and-smoke` `50731516282` |
| P3-2 | [#1502](https://github.com/superdaobo/mini-hbut/issues/1502) | 3 类 `FormExtensionAbility` 桌面卡片（今日课程/电费/考试）+ `minihbut://` 冷/热启动深链安全路由 | [#1513](https://github.com/superdaobo/mini-hbut/pull/1513) | `01a6d38e6` | `OHOS NDK` `50735867347` / 三桌面 `CI` `50735867282` |
| P3-3 | [#1503](https://github.com/superdaobo/mini-hbut/issues/1503) | `reminderAgentManager` 代理提醒 + `WorkScheduler` 后台直调 `.so` 巡检 + Picker 导出 + 深色/大屏 UX + `harmony-bridge` 按需分包 | [#1514](https://github.com/superdaobo/mini-hbut/pull/1514) | `42cbe7b1f` | `OHOS NDK` `50740262175` / `CI` `50740262172` / `build-and-smoke` `50740262161` |
| CP3 修缮 | 跨模块审计 | 补齐注销清空联动 `WorkScheduler` 与多 scope 代理提醒队列，放行 `source=reminder` 代理提醒深链 | [#1515](https://github.com/superdaobo/mini-hbut/pull/1515) | `6fd9f2cd7` | `CI` `50745041067` / `CodeQL` `50745040932` |
| P3-4 | [#1504](https://github.com/superdaobo/mini-hbut/issues/1504) | `scripts/verify_harmony_store_compliance.mjs` + `.github/workflows/harmony-store-ci.yml` + `docs/harmony-store/` 全套 Runbook + 全端回归 | [#1516](https://github.com/superdaobo/mini-hbut/pull/1516) | 见 `main` 记录 | `HarmonyOS Store Compliance CI` `50748165700`（`libmini_hbut_ohos.so` 8,221,632 B + 9/9 合规门禁全绿） |

---

## 四、诚实验证边界与外部依赖说明

1. **`.so` 真编 vs `.hap`/`.app` 签名打包边界**：
   - `libmini_hbut_ohos.so`（含 `ring` + `libsqlite3-sys` + NAPI 异步桥接 + 内存态 Scheme 路由）已在 GitHub Actions Ubuntu Runner 上经 OpenHarmony `5.0.1-Release` Native NDK（SHA256 校验）多次真实编译链接并通过 `file`/`llvm-readelf` ELF AArch64 与导出符号验真。
   - OpenHarmony Command Line Tools（`hvigorw`）官方分发需华为开发者账号登录鉴权，无免登录公网直链；因此无 CLT 的本地宿主机与免登录 CI Runner 通过 `verify_harmony_project.mjs` + `verify_harmony_store_compliance.mjs` 完成静态上架合规门禁，并将已同步完备的 `harmony-store-ready-project` 归档，正式 `.hap` / `.app` 编译签名与真机/AGC 云测试按 `docs/harmony-store/AGC_CLOUD_TEST_CHECKLIST.md` 在维护者本地 DevEco Studio 5.0+ 环境执行（对应 `#1505`）。
2. **`audit:dependencies` 外部独立漏洞说明**：
   - `scripts/check_release.mjs` 中全部客户端检查、Rust Release check 与 `website-next` 5 步官网门禁（`verify:docs` / `test:docs` / `test:budget` / `typecheck` / `build`）均已 100% 绿灯；若 `audit:dependencies` 步骤因现网独立 `vite(critical)` 漏洞公告告警，属非本次鸿蒙工程改动引入的外部依赖问题（不越界改动只读 `website/` 或无关锁文件）。
3. **全量可逆回滚方案**：
   - 以上 10 个业务 Issue 与 1 个审计修缮均以独立原子 squash PR 合入 `main`，任意模块均支持按倒序 `git revert` 无损回滚，零影响 Windows / macOS / Linux / Android / iOS 五端发布线。
