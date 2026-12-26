# WP2：客户端日志与问题报告

- 原子认领：WP2；仓库：Mini-HBUT 客户端。
- 工作树：`D:\wt\mh-log-20261226\client-wp2`；分支：`feat/mh-fix-20261226-wp2`。
- 更新并核实的 `origin/main` 基线：`513079e06358836911518bbfa14a3be40c45e531`。首次全引用 fetch 与并行更新冲突，随后定向 fetch origin main 成功。
- 代码 HEAD：`dc78049b8ec7ec3ebdf42c1430ffb93bfc4fede1`。本摘要单独提交；未 push、未部署、未请求生产 URL、未修改其他工作包。

## 交付

- Schema v1 的 1200 条内存环；控制台与内存采用同样脱敏的参数，清理历史明文键而不保存新日志；处理对象/序列化文本、URL、堆栈、令牌和完整学号。白名单业务事件记录阶段、耗时、学期、数量/缓存或固定错误分类，绝不复制原始 IPC 传参/响应/异常。网络观察器不读取 body。
- 两个原生入口共用安全观察器，同时保留已有通知与后台检查适配器的传输行为。前端事件不回写原生；原生轮询与导出复用事件转换、按 event_id 去重。清空同时调用原生 clear，并使在途旧轮询失效。
- 设置 > 调试保留启动诊断、刷新、复制、清空。可按模块/级别/来源/关键词/trace 过滤，默认隐藏 HTTP；稳定展开、复制脱敏详情、距底 < 60 px 才跟随。真实设置页「去登录」沿原有 back 导航到「我的」。
- 本地 JSON 导出含前端、可用的原生日志及白名单环境信息。用户主动提交时，留言 ≤ 2000、可附时间和 trace；只接受真实登录宿主，经 gzip JSONL → 压缩字节 SHA-256 → 原生签名桥，显示回执。超过预算从最旧事件裁减并记 omitted_count；相同报告重试使用原包和原 ID，切换账号会使旧包作废。未登录、浏览器/旧壳、演示均不进行无签名上传。
- 中文、英文、日文文案在 `utils/diagnostics/messages.ts`；未改全局语言文件。若以后统一，建议键 `settings.diagnostics.{module,origin,keyword,trace,warnings,network,filterTrace,export}`、`settings.diagnostics.report.{submit,message,occurred,privacy,needsLogin,unavailable,collect,pack,uploading,success,copyNo,retry,binding,revoked,auth,throttle,changed}`。

## 改动文件（代码提交，共 20 个）

- `apps/client/src/components/SettingsView.vue`
- `apps/client/src/components/diagnostics/ProblemReportDialog.vue`
- `apps/client/src/platform/adapters/tauri.ts`
- `apps/client/src/platform/native.ts`
- `apps/client/src/platform/native_sensitive_log.spec.ts`
- `apps/client/src/styles/views/settings/diagnostics-and-panels.scoped.css`
- `apps/client/src/templates/views/SettingsView.html`
- `apps/client/src/utils/debug_logger.ts`
- `apps/client/src/utils/debug_logger.ts.md`
- `apps/client/src/utils/debug_logger.spec.ts`
- `apps/client/src/utils/diagnostics/bundle.ts`
- `apps/client/src/utils/diagnostics/commands.ts`
- `apps/client/src/utils/diagnostics/diagnostics.spec.ts`
- `apps/client/src/utils/diagnostics/dialog_smoke.py`
- `apps/client/src/utils/diagnostics/http.ts`
- `apps/client/src/utils/diagnostics/messages.ts`
- `apps/client/src/utils/diagnostics/panel.ts`
- `apps/client/src/utils/diagnostics/redaction.ts`
- `apps/client/src/utils/diagnostics/schema.ts`
- `apps/client/src/utils/diagnostics/uploadClient.ts`

## 实测（在工作树的 apps/client 下）

- 复用现成 node_modules Junction；无依赖安装。以下命令各自设 60 秒硬超时，无超时。
- 定向 Vitest：**15 文件、119 通过、0 失败**。包括内存/清空竞态、嵌套脱敏、缓存与 IPC 摘要、请求不被消费、过滤/复制、gzip/SHA/回执、冻结的安全契约、后台检查、通知及入口导航。

```powershell
$specs = @(
  'src/utils/diagnostics/diagnostics.spec.ts',
  'src/utils/debug_logger.spec.ts',
  'src/platform/native_sensitive_log.spec.ts',
  'src/utils/phase1_security_contract.spec.ts',
  'src/components/SettingsView.spec.ts',
  'src/utils/boot_diagnostics.spec.ts',
  'src/utils/testflight_test_account_contract.spec.ts',
  'src/features/identity/identitySecurityContract.spec.ts',
  'src/platform/adapters/tauri.spec.ts',
  'src/platform/background_check_contract.spec.ts',
  'src/platform/tauri_invoke_args_contract.spec.ts',
  'src/utils/phase2a_bridge_runtime_contract.spec.ts',
  'src/utils/i18n_coverage.spec.ts',
  'src/platform/notification_actions.spec.ts',
  'src/app/viewHostResolver.spec.ts'
)
node node_modules/vitest/vitest.mjs run --maxWorkers 2 @specs
```

- `node node_modules/vue-tsc/bin/vue-tsc.js --noEmit -p tsconfig.json`：退出 0，0 诊断。
- `py -3 src/utils/diagnostics/dialog_smoke.py`：**6 场景通过、0 失败**：Web 离线下载、演示拦截、未登录引导、原生登录失败→同包重试→回执、同前缀切换学号拒绝重放，以及真实设置页的筛选/展开保持/上翻不抢滚动/打开报告/登录导航。实际编译 Vue 设置和弹窗，375px 独立无头 Edge（系统 Playwright 缺匹配的 headless 版本，改用已装 Edge），模拟 Tauri 冻结桥、拦截所有网络、无外部请求。
- 首轮适配器回归曾发现 5 个失败（原 Tauri 适配器被重复做环境探测）；已修正为共用观察器但保留原传输。首次面板验收曾发现弹窗未打开，改为设置页内直接引入后真实面板复验通过。
- 未跑：完整 release 构建、真实设备签名/真机系统下载、WP3+WP5 真实后端联合测试；均属 WP-INT，未冒充线上验证。

## 契约与交接

1. 遵循 §5.1：`diag_get_runtime_snapshot({limit:1000})`；`diag_upload_diagnostic_report({metaJson,bundleGzBytes,autoVerify:true})`。不从前端传 baseUrl，不把设备密钥、签名或完整学号写入日志。故障码限定展示，设备绑定恢复交给原生一次重试。
2. §2 的“非 Tauri 用纯前端日志包上传”在无签名桥时无法满足 §5.2 PoP 强制鉴权；本包按更严格契约仅允许离线导出，不尝试匿名上传。原生快照不能提供身份时也不把记忆的用户名当成登录证明。
3. Web 内每个 IPC/HTTP 操作的前后阶段由同一 trace 串联；不向所有现有业务命令擅加非冻结参数，不假称 Rust / 后端自建 trace 已跨端贯通。原生已有 event_id / trace_id 保留。
4. WP-INT 应联测一次已绑定提交、一次未绑定自动核验、拒绝/过期、故障后重试回执，核对同一个 report_no；实机确认 Android/iOS 系统对 JSON 文件下载的行为。无生产变更。
