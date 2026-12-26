# WP3：Rust 运行日志与设备签名诊断报告

- 主仓：`D:\Documents\C_learn\成绩查询\tauri-app`
- 专属 worktree：`D:\wt\mh-log-20261226\client-wp3`
- 分支：`feat/mh-fix-20261226-wp3`
- 基线（并发 fetch 引用竞争重试后的 origin/main）：`513079e06358836911518bbfa14a3be40c45e531`
- 代码 HEAD：`4b77669ce42a97057326bcdc9e24ff393f927c5e`。本摘要为紧接其后的单独提交，用 `git log -2 --oneline feat/mh-fix-20261226-wp3` 可确认。
- 未 push、合并或部署，未向生产服务发请求；只使用本地假网关、合成账号及临时内存设备密钥测试。

## 已实现

1. 原生环形日志在进入缓冲、终端和文件前统一脱敏。递归处理键值、消息和 stack，掩码学号、Bearer 和敏感凭据，去除 URL 用户信息、query、fragment；限制深度、条数与文本长度。旧读写 API 与旧字段保留。前端镜像兼容 `eventId`/`event_id`，强制 `origin=web`；原生快照先排除镜像再限量，仅导出 §4 字段。清空不新增条目，游标保持单调。
2. 登录结果、成绩和考试请求、课表回退写入结构化业务事件；已有原生计时器的 start/success/failure 使用同一个 trace 和真实耗时。不改变业务逻辑，不假设不同运行时已经传通 trace。
3. 按 §5.1 注册 `diag_get_runtime_snapshot` 和 `diag_upload_diagnostic_report`（camelCase 入参）。快照默认 1000、最多 3000；`total` 是本进程累计原生事件数，`buffered` 是当前尚存数；`server_time` 为本机生成快照时的 UTC 时间，不代表与服务器对时。
4. 上传只允许本地主 WebView，要求原生已登录、RAM 与本地登录库的学号一致，明确拒绝内置演示账号；在关键网络步骤复核会话。不接受前端自报学号或私钥。复用系统密钥、固定 JWK 键序及 Ed25519，对实际 gzip 字节哈希签名。失败只返回固定中文和受控错误码；请求体、凭据和签名不写日志。
5. Release 钉死 `https://mini.hbut.site`，不跟随重定向；debug 另允许 HTTP 回环，并禁用回环代理。仅当上传返回 `403/DIAG_BINDING_REQUIRED` 时才走原有学号核验状态机，`verified`/`reused` 即通过，不要求 Casdoor 同步成功；换新 nonce，只重传一次。

## 代码文件（相对 apps/client/src-tauri）

- `crates/mini-hbut-core/src/runtime_log.rs`
- `crates/mini-hbut-core/src/http_client/mod.rs`、`crates/mini-hbut-core/src/http_client/auth.rs`
- `crates/mini-hbut-core/src/http_client/academic/{exams.rs,grades.rs,schedule.rs}`（3 个文件，仅日志调用）
- `src/diagnostics/{mod.rs,sign.rs,upload.rs,tests.rs}`（4 个新文件）
- `src/lib.rs`、`src/transport/tauri/system.rs`

## 实测

下列命令在本 worktree 的 `apps/client/src-tauri` 运行。Cargo 使用共享缓存 `D:\wt\mh-log-20261226\cargo-target-shared`；每条命令硬超时 290 秒、D 盘保留至少 6 GiB，未构建 release。`CARGO_INCREMENTAL=0`、`CARGO_PROFILE_DEV_DEBUG=0`、`CARGO_PROFILE_TEST_DEBUG=0`、`CARGO_BUILD_JOBS=6`。

| 命令 | 结果 |
| --- | --- |
| `cargo test --locked --offline -p mini-hbut-core --lib runtime_log` | 8 通过 / 0 失败；登录兼容、脱敏、清空、来源隔离、原生 trace |
| `cargo test --locked --offline -p mini-hbut-core --lib school_verify::tests` | 19 通过 / 0 失败；复用的学号核验相邻回归 |
| `cargo test --locked --offline -p hbut-helper --lib --no-default-features diagnostics::` | 11 通过 / 0 失败；固定 JWK 向量、multipart 原始字节和独立验签、假网关→核验→新挑战→上传、Casdoor pending/failed、拒绝重定向和中途切号 |
| `cargo check --locked --offline -p hbut-helper --lib --no-default-features --features mobile-full,bridge` | Windows 桌面目标通过；有既有未使用告警 |
| `rustfmt --check --edition 2021 --config skip_children=true <上述 12 个 Rust 文件>`；`git diff --cached --check` | 通过 |
| `node ../scripts/check_tauri_command_grants.mjs` | **未通过，退出 1：A=328、B=C=326；仅两条新增命令缺 AppManifest 配对。** 两个生成文件不在 WP3 冻结范围，未擅自修改。 |

合计 **38 个不同 Rust 用例通过，0 失败**。首次开发编译曾发现 `Option<&str>` 比较的类型错误，已修复。未跑移动真机、发行包、WP2/WP5 跨仓联调；回环测试不是生产验收。

## WP-INT 必做

1. **先补命令白名单，再做真机验收。** 在集成树 `apps/client` 运行 `node scripts/sync_tauri_command_grants.mjs`，审阅 `src-tauri/build.rs`、`src-tauri/capabilities/main.json` 的两条新增配对，再跑 `node scripts/check_tauri_command_grants.mjs`。不得给远程内容窗口授权。WP3 分支单独不能宣称 IPC 验收通过。
2. WP2 对接 §5.1 的完整命令名；轮询按 `event_id` 去重、忽略 `origin=web`，UI 同时用 `isTestAccountSession()` 拦截纯前端演示态。签名只由原生生成；Web/Harmony 若未接入设备签名应保留本地导出，不走裸 HTTP 上传。
3. 将 WP3 与 WP5 回环测试网关联调，覆盖已有绑定、首次补核验、管理端留言及报告编号。debug 如需向回环网关发起学号核验，须显式设 `HBUT_SCHOOL_VERIFY_ALLOW_LOCAL=1`，且 `HBUT_SCHOOL_VERIFY_BASE=http://127.0.0.1:<port>` 与 `baseUrl` 完全一致；请只用合成教务会话。另行验证真实主视图及系统密钥环。
