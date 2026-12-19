# Contributing to Mini-HBUT

感谢参与 Mini-HBUT 开源共建！本文档说明本地开发环境、多工程目录边界、自动化质量门禁与 Pull Request 流程。

> **工作目录约定**：
> - 客户端源码与配置位于 `apps/client/`；
> - **线上正式官网与文档中心位于 `website-next/`**（注意：根目录下的旧 `website/` 为只读历史目录，仅承载 `website/modules-src/` 小游戏源码与历史 CI 契约测试，请勿修改旧站页面）；
> - 仓库级治理与安全脚本（`scripts/`）在仓库根目录执行。

---

## 1. 环境准备

- **Node.js 22+**（对齐根目录 [`.nvmrc`](./.nvmrc)，统一使用 `npm ci` 安装依赖）
- **Rust stable**（对齐 [`apps/client/src-tauri/rust-toolchain.toml`](./apps/client/src-tauri/rust-toolchain.toml)）
- **桌面端依赖**：Windows WebView2 / macOS Xcode Command Line Tools / Linux `libwebkit2gtk-4.1-dev`
- **移动端依赖**：Android Studio（Android SDK + NDK）/ macOS + Xcode 16+（Tauri v2 Mobile 构建）

首次克隆仓库后，建议在仓库根目录启用本地 SecretGuard 提交钩子：

```bash
node scripts/install_githooks.mjs
```

---

## 2. 本地开发与自检命令

### 2.1 客户端开发（在 `apps/client/` 下执行）

```bash
cd apps/client
npm ci

# 仅启动前端 Vite 开发服（默认固定 :5173，可通过环境变量 TAURI_DEV_VITE_PORT 覆盖）
npm run dev

# 启动 Tauri v2 桌面端完整开发模式（自动启动本地 127.0.0.1:4399 HTTP Bridge）
npm run tauri dev

# 带 UI 自动化调试桥启动
npm run tauri:dev:debug-bridge
```

提交客户端代码前请执行以下校验（在 `apps/client/` 下）：

```bash
npm run test:ci
npx vue-tsc --noEmit -p tsconfig.ci.json
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
```

并在**仓库根目录**执行门禁脚本：

```bash
# 新增或修改 #[tauri::command] 后自动同步 capabilities/main.json 权限白名单
node apps/client/scripts/sync_tauri_command_grants.mjs
node apps/client/scripts/check_tauri_command_grants.mjs

# 校验单文件不超过 1000 行上限（God-file 门禁）
node apps/client/scripts/check_god_files.mjs

# 前端安全与零 CJK 控制台污染扫描 + 敏感信息防泄漏扫描
node apps/client/scripts/check-frontend-safety.mjs
node scripts/guard_sensitive_uploads.mjs pre-commit
```

### 2.2 正式官网与文档开发（在 `website-next/` 下执行）

```bash
cd website-next
npm ci

npm run dev          # 本地预览（http://localhost:3001）
npm run dev:live     # 联动 apps/client :1421 HMR 实时热更新首屏真机
npm run typecheck    # TypeScript 严格类型检查
npm run verify:docs  # 全站 34 路由五方对齐、仓库路径真实存在与禁用词硬门禁
npm run test:docs    # 文档契约门禁单元测试
npm run test:budget  # 首屏体积预算与 edgeone.json 缓存契约单测
npm run build        # 文档门禁 + 同步 /app-demo + 静态导出 + 预算硬门禁校验
```

> 若改动涉及官网构建命令、产物路径或静态资源部署逻辑，必须**四流同步更新** `.github/workflows/sync-website.yml`、`release.yml`（`deploy-website`）、`dev-build.yml`（`deploy-dev-release`）与 `website-modules.yml`，并保护 `website-next/public/app-resources/` 不被破坏。

---

## 3. 代码架构与合规约定

### Rust 内核（`apps/client/src-tauri/`）
- 遵循四层职责分离：`transport/tauri/` & `http_server/routes/`（薄入口）→ `application/`（离线回退与会话编排）→ `modules/` & `grade/` & `school_verify/`（领域逻辑）→ `http_client/` & `infrastructure/db/`（网络与 SQLite WAL）。
- 纯领域计算（GPA、学分等）优先沉淀到无宿主依赖的 `crates/hbut-domain`。
- 密码与敏感密钥一律经 `credential_store.rs` / `android_keyring.rs` 存入系统原生 Keyring / `AndroidKeyStore`，严禁在日志打印密码、Cookie、Token 或完整学号；避免裸 `unwrap()` / `expect()`。
- 教师端所有网络请求必须经过 `http_client/academic/teacher/readonly.rs` 静态只读白名单校验。

### Vue 前端（`apps/client/src/`）
- 状态与副作用归入 `src/stores/`（Pinia）与 `src/app/coordinators/`，新视图在 `src/app/viewRegistry.ts` 注册异步加载，单文件严禁突破 `1000` 行。
- 新增文案必须同步补齐 **简体中文 / English / 日本語** 三语字典（`src/utils/i18n/messages/`），组件内使用 `useLocale()` 响应式取词，并同时适配深色模式与「液态玻璃」主题。
- 若新增功能需在官网 `/app-demo` 或商店审核演示号下可浏览，请在 `src/utils/test_account_fixtures.js`（严格限定于 `isTestAccountSession()` 内）补充 100% 离线本地夹具。

---

## 4. 版本号、分支与发布策略

1. **分支与 PR**：从 `main` 切出 `feat/...`、`fix/...` 或 `docs/...` 分支，遵循 Conventional Commits（如 `feat(schedule): ...`），PR 正文说明动机、验证证据并关联 `Closes #<issue>`。
2. **正式版（Release）**：bump 提交须保持 `apps/client/package.json`（含 lock）、`apps/client/src-tauri/tauri.conf.json`、`apps/client/src-tauri/Cargo.toml` 与 `scripts/verify_release_config.mjs` 四处版本完全一致，附带 `RELEASE_vX.Y.Z.md` 合入 `main` 后打 `vX.Y.Z` tag 触发五端构建与官网同步（详见 [`release.md`](./release.md)）。
3. **测试版（Dev Build）与 iOS 双通道自动化**：`dev-build.yml` 自动计算 `-beta.<run_number>` 推送至 `dev-latest` 预览通道；正式发版时 `ios-testflight.yml` 与 `ios-appstore-release.yml` 自动并行上传 TestFlight 构建并提交 App Store Connect 正式版审核。

---

## 5. 本地桥接与排障环境变量

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `TAURI_DEV_VITE_PORT` | `5173` | 客户端开发期 Vite 端口（避开 Windows Hyper-V 保留段） |
| `HBUT_HTTP_BRIDGE_ENABLED` | `true` (`1`) | 排障开关：设为 `0`/`false` 可临时关闭本地 Bridge（全平台全构建默认启用） |
| `HBUT_HTTP_BRIDGE_PORT` | `4399` | 本地业务 HTTP Bridge 端口（固定绑定 `127.0.0.1`） |
| `HBUT_MODULE_CONTENT_PORT` | `4398` | 动态模块跨源沙箱静态服务端口（固定绑定 `127.0.0.1`） |
| `HBUT_BRIDGE_TOKEN` | 进程随机生成 | 本机自动化调试受保护 Bridge 路由时的兼容 `Bearer` 令牌（只读集成优先用 `/local/*` `LocalToken`） |

安全披露流程详见 [SECURITY.md](./SECURITY.md)。
