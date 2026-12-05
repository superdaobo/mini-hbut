# Epic #1441 / QA #1444：无打桩直连生产 NAS 湖工游乐场全链路验收报告

> **验收日期**：2026-12-05（CST）  
> **统筹 Epic**：`superdaobo/mini-hbut#1441`  
> **本报告对应单**：`superdaobo/mini-hbut#1444`  
> **脱敏声明**：本文档已严格脱敏，不包含任何完整学号、密码、教务 Cookie、Access/Refresh Token、内部断言 JWT、Casdoor Client Secret 或设备私钥。

---

## 1. 部署与验证基线（三仓 + 生产 NAS）

| 组件 / 仓库 | 合并 PR & Commit SHA | 生产 NAS 镜像 / 状态 |
|---|---|---|
| `superdaobo/OCR-services` (`#71`) | PR `#72` → `36f95f6` | `fdl-ocr-service:2026-12-05-36f95f6`（上线运行中，回滚基线 `2026-11-17-cors`） |
| `superdaobo/mini-hbut-student-auth` (`#56`) | PR `#57` → `3d36f16` | `fdl-student-auth:2026-12-05-3d36f16`（`healthy`，回滚基线 `2026-12-04-34188e9`） |
| Casdoor 4.20 (`https://sso.hbut.site`) | 独立新建专属主客户端应用 `admin/mini-hbut-client` | `client_id=cc01db4714095dde0677`，`tokenFormat=JWT-Custom`，`grantTypes=[jwt-bearer, refresh_token]`，`federatedCredentials=1` |
| `superdaobo/mini-hbut` (`#1442` / `#1443`) | PR `#1446` (`6872fb5c4`) + PR `#1447` (`aabe2b418`) + 本 PR（Windows Keyring 分片根治） | 客户端版本 `1.4.14`，零手工环境变量、零 DEV 打桩 |

---

## 2. 验收期间捕获并根治的生产 P0 缺陷

在执行零打桩真实 Windows Credential Manager（`Keyring`）全链路验收时，**暴露并根治了一处仅在真机生产 RS256 令牌体积下必现的 P0 缺陷**：

- **现象**：直连生产 Casdoor 签发出的真实 RS256 `access_token`（1317 字符）与 `refresh_token`（1288 字符）序列化为 `OidcSession` JSON 后约 `2825` ASCII 字符；Windows `keyring-rs` 以 UTF-16LE 写入 `CredWriteW` 时达 `~5650` 字节，远超 Windows `CRED_MAX_CREDENTIAL_BLOB_SIZE = 2560` 字节硬上限，导致 `OidcSessionStore::save()` 在真实 Windows 桌面端必然失败并返 `secure_storage_unavailable`。
- **根治方案**：在 `apps/client/src-tauri/src/identity/keyring.rs` 实现透明分片安全存储 `ChunkedKeyring` 并在 `OidcSessionStore::real()` 启用：
  - 按 `900` UTF-16 码元（≤ 1800 字节）安全分片至 `session#0..#(N-1)`，主条目 `session` 写入带 SHA-256 完整性校验的紧凑清单；
  - 写后逐片回读校验、分片缺失/篡改自动自愈清空、退出登录与切号原子清扫主清单与全部分片（零孤儿残留）；
  - 短值（≤ 900 UTF-16 码元）保持单条目原样写入，100% 向后兼容；
  - 补充 `CappedMultiKeyring(2560)` 模拟单测与真实 OS Keyring 3KB 会话回归测试（Windows/macOS CI 强制真盘验证）。

---

## 3. 零打桩生产验收检查矩阵（4 组全通过）

验收环境变量核验：全程未注入 `__HBUT_IDENTITY_AT_STUB__`、`VITE_HBUT_IDENTITY_DEVICE_TOKEN_ENABLED`、`HBUT_IDENTITY_OIDC_*`、`HBUT_SCHOOL_VERIFY_*` 或 `hbu_debug_module_cdn_base`。

### 场景 1：首次/老用户无感建号闭环与真实积分数值

| 检查项 | 实测方式 | 实测结果 |
|---|---|---|
| 默认解除 `oidc_disabled` | 零环境变量调 `OidcConfig::from_env()` | ✅ 不再返回 `Ok(None)`（`oidc_disabled` 已解除） |
| 无弹窗 B1 核验/复用 + 无感签发 | `aabe2b418` 真实 Rust `bootstrap_silent_session_core` + 本机 Windows Keyring Ed25519 私钥直连 `https://mini.hbut.site` | ✅ `B1 /school/verify` `200 status=reused` → `POST /school/session/issue` `200 Cache-Control: no-store`，`status=issued`，签发 `iss=https://sso.hbut.site`、`client_id=cc01db4714095dde0677`、`groups=['fdl-users/hbut-students']`、`at_len=1317`、`rt_len=1288` 并经分片落盘真实 Windows Credential Manager |
| 幂等缓存命中 | 二次调用 `bootstrap_silent_session_core` | ✅ `status=cached`（零网络短路） |
| 游乐场钱包与今日任务真实数值 | 持 Windows Keyring 读出的真实 Casdoor AT 直连 `https://mini.hbut.site/api/game-platform/v1/me/wallet` 与 `/me/daily-tasks`（`Origin: http://tauri.localhost`） | ✅ 双接口均返回 `HTTP 200` + `ACAO: http://tauri.localhost`；返回真实数值 `level=1`、`coin_balance=0`、`economy_enabled=true`、当日任务 `task_count=3`（`2026-12-05`） |
| 刷新令牌轮换 | 生产 `refresh_via_student_auth` 直连 `POST https://mini.hbut.site/school/session/refresh` | ✅ `HTTP 200` 轮换新 AT/RT，刷新后再次请求 `/me/wallet` 返回 `200` |

### 场景 2：小游戏排行榜双模式实测（本地 4398 & 远端 HTTPS）与 V2 Launch Ticket

| 检查项 | 实测方式 | 实测结果 |
|---|---|---|
| CORS 官方白名单预检 | 对 `/api/game-rank/leaderboard` 与 `/api/game-platform/v1/me/wallet` 携 `Authorization,Content-Type,Idempotency-Key,X-Game-Platform-Protocol` 发 `OPTIONS` | ✅ 全部 7 个官方 Origin（`https://hbut.6661111.xyz`、`https://superdaobo.github.io`、`http://127.0.0.1:4398`、`http://tauri.localhost`、`https://tauri.localhost`、`tauri://localhost`、`http://localhost:5173`）均返回 `200` + 精确 `ACAO` |
| CORS 恶意 Origin 拦截 | 对 `https://evil.example.com`、`https://hbut.6661111.xyz.evil.com` 发 `OPTIONS` | ✅ 均严格返回 `400`，无 `ACAO` |
| 双模式小游戏排行榜实测 | 以 `http://127.0.0.1:4398`、`https://hbut.6661111.xyz`、`https://superdaobo.github.io` 三个 Origin 分别请求「合成湖工大」（全校榜、班级榜、班级总分榜）及 `hbut_2048`、`hbut_miner`、`clumsy_bird_hbut` | ✅ **18/18** 全部 `HTTP 200` + 精确 `ACAO` + `success=true` |
| V2 Launch Ticket 签发 | 持真机 Casdoor AT + `Idempotency-Key` + `X-Game-Platform-Protocol: 1` + `Origin: https://hbut.6661111.xyz` 调 `POST /api/game-platform/v1/tickets` | ✅ `HTTP 200` + `ACAO: https://hbut.6661111.xyz`，成功签发一次性 `gpt_*` Launch Ticket（`expires_in=120`） |
| 官网远端模块清单可达性 | `GET https://hbut.6661111.xyz/modules/main/catalog.json` | ✅ `HTTP 200`，12 个线上小游戏模块完整在线 |

### 场景 3：安全边界、多账号/多设备隔离与审计日志脱敏

| 检查项 | 实测方式 | 实测结果 |
|---|---|---|
| 切号原子清理 Windows Keyring | 真机在已存账号 `25****06` 会话状态下切换异号 `2023999999` 调 `bootstrap_silent_session_core` | ✅ 拒绝异号并原子清空旧账号 Windows Credential Manager 主清单及全部分片（`load() == None`），彻底杜绝串号 |
| 清空本机后免旧设备批准复用 | 清空 Windows Keyring OIDC 会话后用原学号 `25****06` 再次触发无感引导 | ✅ 无需旧设备批准即自动幂等复用同一 Casdoor 账号并恢复有效会话 |
| 跨学号/跨签名域/篡改与作废 RT | 直连公网 `https://mini.hbut.site/school/session/{issue,refresh}` 发起 4 类负向攻击 | ✅ 跨学号 `403 device_not_verified`；挪用 `v1|` 签名 `401 signature_invalid`；篡改 RT `401 signature_invalid`；作废 RT `401 refresh_token_invalid`；重放 nonce `401 nonce_invalid` |
| 生产日志脱敏零泄露 | 核查生产 `fdl-student-auth` 容器日志 | ✅ 仅记录掩码 `student=2510***` 与公钥指纹片段 `key=89f3a89d...10af`，匹配 JWT/令牌明文数为 **`0`** |

### 场景 4：故障降级与社团 Casdoor 应用零改动确认

| 检查项 | 实测方式 | 实测结果 |
|---|---|---|
| 后端不可达降级 | 真机 `bootstrap_silent_session_core` 指向不可达回环端口 `127.0.0.1:1`；结合前端单测 `identity_silent_session.spec.ts` / `auth_retry.spec.ts` | ✅ 静默返回 `ok=false, reason="network_error"`，零 panic、零弹窗、零阻塞课表/成绩/电费/空教室/学习通等核心教务流程 |
| 现网社团 Casdoor 应用零改动 | 只读核查 Casdoor `app-outline`、`app-newapi`、`app-ear`、`app-nous` 与 `mini-hbut-lab` 配置 | ✅ 全部社团应用 `tokenFormat`、`grantTypes`、`federatedCredentials=0` 均保持原样零改动 |

---

## 4. 全仓自动化测试与构建证据（合并基线）

- `npm --prefix apps/client run typecheck`：✅ 通过（0 errors）
- `npm --prefix apps/client run typecheck:js-sfc`：✅ 通过（6 个 JS SFC 零错误）
- `npm --prefix apps/client run build`：✅ 通过（`vite v6.4.4`，1499 modules）
- `node apps/client/scripts/check_tauri_command_grants.mjs`：✅ 通过（317/317/317 三份清单对齐）
- `node apps/client/scripts/check_arch_guards.mjs`：✅ 通过（8/8 架构守卫通过）
- `apps/client` Vitest CI 套件：✅ **4638 passed, 0 failed**（注：Windows CRLF 环境下 2 个 iOS `.mjs` shebang 用例在 Linux CI 已全绿）
- `cargo test --manifest-path apps/client/src-tauri/Cargo.toml --lib`：✅ 全量通过（含新增 Windows 2560B 分片上限与真盘 3KB 会话回归用例）
- `tests/command_registry.rs`：✅ 2 passed, 0 failed（317 命令基线对齐）
- `OCR-services` 全量 pytest：✅ **2729 passed, 0 failed**（30 skipped 为无本地 PG 用例）
- `mini-hbut-student-auth` 全量 pytest：✅ **1436 passed, 0 failed** + 部署件自检 CI 全绿
