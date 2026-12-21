# Mini-HBUT HarmonyOS NEXT（Stage 模型）原生薄壳工程

本目录为 Mini-HBUT 的纯血鸿蒙（HarmonyOS NEXT API 12+ / Stage 模型）原生应用工程，采用 **ArkTS + ArkWeb 离线 `$rawfile` + Rust 异步 NAPI (`libmini_hbut_ohos.so`)** 架构：

- **包名（`bundleName`）**：`com.hbut.mini`（可在 `AppScope/app.json5` 按需覆写）
- **自定义安全 Scheme**：`minihbut-app://localhost`（由 `WebSchemeHandler` 拦截，静态资源离线直读 `$rawfile('web/...')`，本地桥接路径经 `dispatchSchemeRequest` 内存直通 Rust `InMemorySchemeBridge`，**零明文 `127.0.0.1:4399` 端口**）
- **全局 JSBridge**：`window.__MINIHBUT_OHOS__`（完整对齐 `apps/client/src/platform/adapters/harmony.ts` 与 `native.ts`）
- **硬件级安全凭据**：`entry/src/main/ets/security/HardwareSecretStore.ets`（`@kit.AssetStoreKit` 同步关键资产 + 超长载荷自动分片）与 `HuksKeyGuard.ets`（`@kit.UniversalKeystoreKit` HUKS TEE 根密钥守护），启动期先于 `initCore` 注册为持久化 `SecretStore`，零明文落盘
- **原生桌面服务卡片（`FormExtensionAbility`）**：`entry/src/main/ets/form/EntryFormAbility.ets` + `resources/base/profile/form_config.json` 声明今日课程（`TodayScheduleCard`）、宿舍电费（`ElectricityCard`）与近期考试（`ExamCountdownCard`）3 类 ArkUI 卡片，支持 `resources/dark` 深浅色自适应与空态兜底，由 `WidgetSnapshotStore`（`@kit.ArkData` Preferences + `@kit.FormKit` `formProvider.updateForm`）承接 Rust `write_widget_snapshot` 主动刷新
- **`minihbut://` 深链冷/热启动唤醒**：`module.json5` 单例模式（`launchType: "singleton"`）注册 7 个白名单 host 的 `skills.uris`；`DeepLinkRouter.ets` 负责白名单与防注入校验，经 `EntryAbility.onCreate` / `onNewWant` 与 `window.__MINIHBUT_OHOS__.consumePendingDeepLinks` / `harmony://deep-link` 事件对接前端 `apps/client/src/platform/deep_link.ts`
- **代理提醒与后台静默巡检（`reminderAgentManager` + `WorkScheduler`）**：`ReminderNotificationService.ets` 接入 `@kit.NotificationKit` 动态授权与 `@kit.BackgroundTasksKit` 代理提醒（强杀可触达 + 点击跳转 `targetView`）；`BackgroundSyncWorkAbility.ets` 注册 `WorkSchedulerExtensionAbility`，在系统网络与电量约束下直调 `libmini_hbut_ohos.so` 执行成绩/考试/低电静默巡检
- **免宽权文件导出与深色/大屏 UX 适配**：`FileExportService.ets` 通过 `DocumentViewPicker` / `photoAccessHelper` 免存储宽权保存 ICS/JSON/图片；`WindowMetricsAdapter.ets` 与 `resources/dark/` 自动同步浅/深色状态栏反差色、四向挖孔避让与折叠屏/平板响应式断点
- **最小权限声明**：`entry/src/main/module.json5` 仅声明 `ohos.permission.INTERNET` 与 `ohos.permission.PUBLISH_AGENT_REMINDER`（零宽存储/定位/通讯录权限）

## 1. 同步前端离线产物与 Rust `.so`

在仓库根目录执行：

```bash
# 仅同步已构建好的 apps/client/dist（无本机 OHOS NDK 时加 --allow-missing-so）
node scripts/sync_harmony_assets.mjs --allow-missing-so

# 一键构建前端并同步指定云端/本地产出的 libmini_hbut_ohos.so
node scripts/sync_harmony_assets.mjs --build --so-path /path/to/libmini_hbut_ohos.so
```

同步产物目录（均已加入根目录 `.gitignore`，切勿提交）：
- `apps/harmony/entry/src/main/resources/rawfile/web/`：Vue 3 离线静态资源
- `apps/harmony/entry/libs/arm64-v8a/libmini_hbut_ohos.so`：OpenHarmony AArch64 原生共享库（可由 GitHub Actions `OpenHarmony NDK Build` 工作流 artifact 下载或经 `scripts/build_ohos_so.sh` 本地交叉编译）

## 2. 工程静态结构与鸿蒙商店上架合规校验

```bash
# Stage 模型结构、权限最小化、卡片/深链、NAPI 与安全凭据校验
node scripts/verify_harmony_project.mjs

# 华为应用市场（VITE_HARMONY_STORE_BUILD=1）全套静态上架合规自检
node scripts/sync_harmony_assets.mjs --harmony-store --allow-missing-so
node scripts/verify_harmony_store_compliance.mjs --allow-missing-so
```

- 云端全链路自动化工作流：`.github/workflows/harmony-store-ci.yml`（串联前端合规编译、OpenHarmony NDK `.so` 编译验真、资源同步与 `--require-so` 静态上架自检，并归档 `harmony-store-ready-project`）
- 华为应用市场上架全套手册：`docs/harmony-store/`（`APP_REVIEW_NOTES.md`、`PRIVACY_DATA_MAP.md`、`AGC_CLOUD_TEST_CHECKLIST.md`、`ICP_FILING_CERT_GUIDE.md`）

## 3. 使用 DevEco Studio / `hvigorw` 打包（本地/签名环境）

> **验证边界说明**：OpenHarmony Command Line Tools（`hvigorw`）官方分发需华为开发者账号鉴权，当前仓库无 CLT 的本地/免登录 CI 环境通过 `scripts/verify_harmony_project.mjs` 与 `OpenHarmony NDK Build`（真编 `libmini_hbut_ohos.so`）完成静态与原生层验收；正式 `.hap` / `.app` 编译与签名需在已安装 DevEco Studio 5.0+（HarmonyOS NEXT API 12+ SDK）的环境中执行：

1. 使用 DevEco Studio 打开 `apps/harmony/`；
2. 完成 `sync_harmony_assets.mjs` 同步前端资源与 `libmini_hbut_ohos.so`；
3. 在 DevEco Studio 中配置本地签名（**签名证书 `.p12`/`.csr`/`.cer`/`.p7b` 严禁提交入库**，已由 `.gitignore` 与 `secret-guard` 双重拦阻）；
4. 执行 `hvigorw assembleHap --mode module -p product=default -p buildMode=debug --no-daemon` 构建未签名/调试 `.hap`，或在 Release 阶段构建签名 `.app`。
