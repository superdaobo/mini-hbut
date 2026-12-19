# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.5.x` | ✅ 当前维护主线 |
| `< 1.5.0` | ❌ 请升级至最新正式版 |

## Reporting a Vulnerability

**请勿在公开 GitHub Issue 或群聊中直接披露可被利用的安全漏洞细节。**

1. 请优先通过 GitHub 仓库的 **Security → Advisories → Report a vulnerability** 提交私密安全报告；或
2. 通过仓库维护者认可的私密联系渠道报告。

报告中请尽量包含：受影响版本号与平台、最小复现步骤、潜在影响面（如是否涉及凭据读取、沙箱逃逸或跨源越权）及建议修复方向。我们会在确认后尽快响应，并在补丁发布前与你协调致谢与披露时间。

---

## Security Architecture & Practices (Mini-HBUT `v1.5.x`)

- **系统原生密钥环隔离（零明文/零可逆编码落库）**：
  - 用户密码与 Ed25519 设备身份私钥（`ed25519-dalek` v3，启用 `zeroize`）存储在各操作系统原生密钥环中：Windows Credential Manager（支持超长凭据自动分片）、macOS / iOS Keychain、Linux Secret Service D-Bus（GNOME Keyring / KWallet），以及 Android 原生 `AndroidKeyStore`（由 `crates/hbut-android-runtime` 在宿主启动前注册持久化）。
  - SQLite `user_sessions.encrypted_password` 列仅存固定哨兵 `"__keyring__"`，敏感扩展秘密由 `secret_envelope.rs` 封装；导出本地数据库备份（`infrastructure/db/backup.rs`）直接在内存中完成序列化与加密封装，磁盘零明文临时文件。
- **双端口本地回环跨源隔离（`:4399` vs `:4398`）**：
  - **业务 HTTP Bridge（`127.0.0.1:4399`）**：桌面与移动端（Android / iOS）全平台默认启用，但**严格硬编码绑定回环地址 `127.0.0.1`**，局域网与公网物理不可达。路由划分为三层门禁：`Public`（仅 `/health` 等探针）、`LocalData`（`/local/{profile,grades,timetable}` 纯只读 SQLite 快照，独立校验 `%APPDATA%/mini-hbut/local-agent-token` 中的 64 位小写 hex `LocalToken`）与 `Protected`（校验可信 WebView Origin 或进程级随机 `Bearer` 令牌；CORS 严格拒绝公网、局域网与 `null` Origin）。
  - **动态模块跨源沙箱（`127.0.0.1:4398`）**：游乐场与动态扩展模块运行于独立端口与受限 iframe `sandbox` 中，与 `:4399` 业务 Bridge 跨源隔离；模块包加载前置强制校验 BTreeMap 规范化字节 **Ed25519 发布签名**、`package_sha256` 与单调递增 `release_seq` 防回放，受控会话代理（`module_session_fetch.rs`）强制剥离全部 `Set-Cookie` 头。
- **第三方应用中心零 IPC 按学号隔离容器**：
  - 公开应用目录（`GET https://mini.hbut.site/school/apps/catalog`）禁止跟随任何 HTTP 30x 重定向并执行 Rust + TS 双层白名单与 `allowed_origins` 校验。
  - 桌面端子窗口 `app-center-<app_id>` 不在 `capabilities/main.json`（仅授权 `"main"` 窗口）内且经 Rust `ensure_main_window_caller` 二次拦截，实现**零 Tauri IPC 暴露**；WebView 存储按 `SHA-256("mini-hbut-app-center-profile-v1:" + student_id)` 物理隔离（磁盘零明文学号），切号/登出/重置时强制销毁窗口并递增代际号清理缓存。
- **TLS 与密码学加固**：
  - OIDC ID Token RS256 验签采用无时序侧信道的 `ring` 库；云端 `backend.groups` 主备双域与 Casdoor（`https://sso.hbut.site`）及第三方/敏感通道全程强制严格 HTTPS 证书校验（仅校内官方老旧教务域名按 `http_client/mod.rs` 的 `insecure_tls_allowed()` 白名单做兼容容错）。
- **编译期剥离调试路由**：`/debug/*` 路由仅在 `#[cfg(debug_assertions)]` 或显式本地调试配置下挂载，正式 Release 构建不包含调试桥暴露面。

---

## DevSecOps 自动化安全门禁

| 安全门禁 | 职责范围 | 仓库位置 |
| :--- | :--- | :--- |
| **SecretGuard（Hooks + CI）** | 拦截私钥、JWT、数据库连接串、API Key 与 Bearer 令牌进入提交或推送 | [`scripts/guard_sensitive_uploads.mjs`](./scripts/guard_sensitive_uploads.mjs) · [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) |
| **Frontend & CSP Safety** | 拦截未受控外部域请求、敏感日志打印、模块签名私钥混入与 CSP 退化 | [`apps/client/scripts/check-frontend-safety.mjs`](./apps/client/scripts/check-frontend-safety.mjs) · [`apps/client/scripts/check_strict_csp_bundle.mjs`](./apps/client/scripts/check_strict_csp_bundle.mjs) |
| **Capability Grants Audit** | 强制同步并校验 `capabilities/main.json` 细粒度命令级 ACL 白名单 | [`apps/client/scripts/check_tauri_command_grants.mjs`](./apps/client/scripts/check_tauri_command_grants.mjs) |
| **RustSec & Dependency Audit** | Rust Cargo 安全公告审计与 NPM 依赖漏洞门禁 | [`scripts/verify_rustsec_acceptances.mjs`](./scripts/verify_rustsec_acceptances.mjs) · [`.github/workflows/dependency-audit.yml`](./.github/workflows/dependency-audit.yml) |
| **CodeQL & Dependabot** | JS/TS/Rust/Workflows 静态语义安全分析与自动 CVE 修复 PR | [`.github/workflows/codeql.yml`](./.github/workflows/codeql.yml) · [`.github/dependabot.yml`](./.github/dependabot.yml) |
