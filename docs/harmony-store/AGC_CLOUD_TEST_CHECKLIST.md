# 华为 AGC 6 大类云测试自检与签名打包操作清单（Mini-HBUT HarmonyOS NEXT）

> 本文档面向维护者在本地 DevEco Studio 5.0+ 打包签名、发起 AGC 邀请测试、运行 AGC 云测试（兼容性 / 稳定性 / 性能 / 功耗 / UX / 安全隐私）及正式提交审核前执行逐项自检。

---

## 一、自动化前置门禁（本地与 GitHub Actions）

在本地签名打包 `.hap` / `.app` 之前，确保仓库最新 `main` 满足以下全部自动化绿灯：

```bash
# 1. 前端合规构建 + 同步（CI 中同时传入云端 NDK 产出的 libmini_hbut_ohos.so）
node scripts/sync_harmony_assets.mjs --harmony-store --so-path /path/to/libmini_hbut_ohos.so

# 2. 鸿蒙商店静态上架合规全套自检（CI 中强制 --require-so）
node scripts/verify_harmony_store_compliance.mjs --require-so

# 3. 敏感密钥与证书防泄漏自检
node scripts/guard_sensitive_uploads.mjs self-test
```

云端快捷入口：在 GitHub Actions 手动或自动运行 **`HarmonyOS Store Compliance CI`**（`.github/workflows/harmony-store-ci.yml`），直接下载最新绿灯 Run 产出的 **`harmony-store-ready-project`** Artifact，内部已包含：
- `VITE_HARMONY_STORE_BUILD=1` 离线构建后的 `apps/harmony/entry/src/main/resources/rawfile/web/`；
- 经 OpenHarmony `5.0.1-Release` NDK 真编并验真的 `apps/harmony/entry/libs/arm64-v8a/libmini_hbut_ohos.so`；
- `harmony-store-compliance-report.md` 与 `ohos-so-inspect.txt`。

---

## 二、DevEco Studio 5.0+ 本地签名与打包步骤

> **安全红线**：`.p12`、`.csr`、`.cer`、`.p7b`、签名口令与 `signingConfigs` 仅允许保存在维护者本地加密存储中，**严禁提交进 Git 仓库**（已由 `.gitignore`、`secret-guard` 与 `verify_harmony_project.mjs` 三重拦截）。

1. 安装 **DevEco Studio 5.0+**（配套 HarmonyOS NEXT API 12+ SDK / `hvigorw`）。
2. 将 `harmony-store-ready-project` 中的同步资源放入本地工作目录 `apps/harmony/`（或本地执行 `sync_harmony_assets.mjs --harmony-store --so-path ...`）。
3. 使用 DevEco Studio 打开 `apps/harmony/`：
   - **邀请测试 / 真机调试**：在 *File → Project Structure → Signing Configs* 配置 Debug/邀测 Profile，执行：
     ```bash
     hvigorw assembleHap --mode module -p product=default -p buildMode=debug --no-daemon
     ```
   - **AGC 正式发布 / 云测试上架包**：配置 AGC Release `.p12` + `.cer` + `.p7b` 签名后，执行：
     ```bash
     hvigorw assembleApp --mode project -p product=default -p buildMode=release --no-daemon
     ```
4. 确认最终产物为 `arm64-v8a` 单架构包，且不包含调试日志输出或测试证书。

---

## 三、AGC 6 大类云测试逐项自检清单

### 1. 兼容性测试（Compatibility）
- [ ] **应用包体与 ABI**：`entry/build-profile.json5` 仅配置 `abiFilters: ["arm64-v8a"]`，`libmini_hbut_ohos.so` 为 `ELF 64-bit LSB shared object, ARM aarch64` 且 `NEEDED` 仅依赖系统库（`libace_napi.z.so` / `libtime_service_ndk.so` / `libc.so`）。
- [ ] **多设备形态**：手机直板、折叠屏（展开/折叠动态切换 `windowSizeChange`）、平板横竖屏切换无白屏、无元素重叠或截断（`WindowMetricsAdapter.ets` + `orientation: "auto_rotation_restricted"`）。
- [ ] **安装/卸载/覆盖升级**：冷安装、覆盖安装后 `Asset Store Kit` 凭据保持可读，卸载后 `IS_PERSISTENT = false` 自动销毁关键资产无残留。

### 2. 稳定性测试（Stability）
- [ ] **无 Crash / AppFreeze**：`libmini_hbut_ohos.so` 所有 NAPI 命令均在 4 线程 Tokio 后台池异步返回 Promise（绝不阻塞 ArkUI 主线程）并包有 `FutureExt::catch_unwind`；宿主回调带 5s 防死锁超时。
- [ ] **弱网与断网兜底**：开启飞行模式启动应用，ArkWeb 从 `$rawfile('web/...')` 经 `minihbut-app://localhost` 100% 本地秒开无白屏，演示账号 `reviewer` / `Test2026` 完全离线可用。
- [ ] **侧滑返回不误退**：`Index.ets` `onBackPress()` 先协调前端关闭抽屉/弹窗与返回子页，首页 1.5s 内二次返回再退出。

### 3. 性能测试（Performance）
- [ ] **冷启动耗时**：本地 `$rawfile` 离线加载 + `harmony-bridge` 按需分包，首屏无远程脚本阻塞（`index.html` 零外链 `<script>`）。
- [ ] **无主线程同步重 IO**：除 `Asset Store Kit` 短凭据读写外，全部业务查询与 SQLite/网络操作走异步 NAPI 线程池。
- [ ] **内存占用**：`SchemeRouter` 对 POST 请求体设置 4 MiB 硬上限，防止异常大载荷导致 OOM。

### 4. 功耗测试（Power）
- [ ] **后台节制**：`BackgroundSyncWorkAbility`（`WorkSchedulerExtensionAbility`）强制要求联网（`NETWORK_TYPE_ANY`）、电量健康（`BATTERY_STATUS_OKAY`）且最小间隔 ≥ 20 分钟；未登录或注销后立即 `stopWork` 停止唤醒。
- [ ] **代理提醒省电**：课前/考试提醒托管给系统 `reminderAgentManager`，无需应用常驻后台保活。
- [ ] **无高频定位唤醒**：本包不申请位置权限，无后台持续 GPS 轮询。

### 5. UX 规范与原生体验（UX & Design）
- [ ] **深浅色系统跟随**：`resources/base/element/color.json` 与 `resources/dark/element/color.json` 令牌 1:1 完整对齐；`EntryAbility.onConfigurationUpdate` 联动 `WindowMetricsAdapter` 自动反转状态栏文字颜色（深色背景亮字、浅色背景暗字）。
- [ ] **挖孔屏与底部手势条避让**：`WindowMetricsAdapter` 实时监听 `TYPE_SYSTEM` / `TYPE_NAVIGATION_INDICATOR` / `TYPE_CUTOUT` 四向避让并注入 CSS 安全区变量。
- [ ] **3 类桌面服务卡片**：`TodayScheduleCard` / `ElectricityCard` / `ExamCountdownCard` 均配置 `colorMode: "auto"`，无数据时展示友好空态且点击经 `minihbut://` 准确唤起对应页面。

### 6. 安全与隐私合规（Security & Privacy）
- [ ] **首启隐私拦截**：清空数据冷启后，在点击「同意并继续」之前通过抓包/日志确认 **0 次**非必要网络请求（无远程配置、无统计上报、无自动重登）。
- [ ] **硬件安全凭据**：记住密码写入 `Asset Store Kit` + `HUKS`，检查应用沙箱目录与 WebView `localStorage` 无明文密码。
- [ ] **零明文本地端口**：未监听 `127.0.0.1:4399`，ArkWeb `fileAccess(false)`，本地桥接走内存态 `dispatchSchemeRequest`。
- [ ] **全会话零 AB 面**：使用 `reviewer`/`Test2026` 及真实学号分别验收，确认均无应用内自更新、热更新、动态模块/小游戏、AI 对话、论坛或赞助码。
- [ ] **一键清空与注销**：执行「清除全部本地数据」后，验证 `localStorage`、卡片快照、后台任务、代理提醒与硬件凭据全部清空并回到首启隐私弹窗。

---

## 四、AGC 正式提审前最终核对项

- [ ] 已完成人工门禁单 **`#1505`** 中的全部外部资质步骤（华为开发者实名认证、免费软著/电子版权、云服务商工信部 APP 变更备案新增 HarmonyOS 平台，详见 `ICP_FILING_CERT_GUIDE.md`）。
- [ ] 应用商店截图与宣传文案**仅展示鸿蒙商店包实际存在的功能模块**（严禁截图包含 AI 对话、小游戏、远程模块中心或赞助码），且明确标注非官方学生辅助工具属性。
- [ ] AGC 应用详情页已填写 `https://hbut.6661111.xyz/privacy` 隐私政策 URL，且线上返回 HTTP 200。
- [ ] 已将 `APP_REVIEW_NOTES.md` 中的审核备注与 `reviewer` / `Test2026` 填入 AGC 审核信息栏。
