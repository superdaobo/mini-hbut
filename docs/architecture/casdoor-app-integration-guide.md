# Casdoor 应用接入 Mini-HBUT 全流程实战文档

> **适用范围**：将运行在生产环境（NAS Casdoor 4.20 + `fdl-student-auth`）上的校园业务应用接入 **Mini-HBUT 应用中心** 与 **Mini-HBUT 统一学生身份登录**。  
> **适用角色**：平台运维、应用接入研发、应用审核管理员。

---

## 0. 现网生产基线、治理红线与关键约定

在动手接入任何应用前，先核对现网已经就绪的公共基础设施（**以下均已部署在线上，无需重复搭建**）：

| 组件 / 项 | 现网标识 / 地址 | 说明 |
|---|---|---|
| **student-auth 认证与目录服务** | `https://mini.hbut.site`（内网 `http://fdl-student-auth:8000`） | 生产镜像：`fdl-student-auth:2026-12-04-34188e9`（回滚基线：`fdl-student-auth:2026-12-04-0865a9a`） |
| **Casdoor 4.20 身份网关** | `https://sso.hbut.site`（内网 `http://fdl-casdoor:8000`） | 生产镜像：`fdl-casdoor:4.20.0` |
| **学生所属组织** | `fdl-users` | 所有已核验学生账号均落于此组织：`fdl-users/<STUDENT_ID>` |
| **普通学生组** | `fdl-users/hbut-students` | B1 学号核验后由 `CasdoorProvisioner` 自动加入 |
| **应用审核管理员组** | `fdl-users/ops` | 持有该组 Casdoor JWT Bearer Token 可登录审核面板 |
| **Casdoor 应用归属 Owner** | `admin` | 现网所有 Casdoor Application 的 `owner` 均为 `admin`，后端同步环境变量已配置 `MINI_HBUT_APP_CASDOOR_ORG=admin` |
| **已建好的上游 OAuth Provider** | `admin/provider-mini-hbut-oidc` | 获授权接入 Mini-HBUT 登录的 Casdoor 应用直接挂载此 Provider，**无需为每个应用新建 Provider** |
| **平台 SSO 专用联调应用** | `admin/mini-hbut-lab` | 平台侧统一身份与受控容器深链联调专用测试应用（不触碰社团业务应用） |
| **应用审核管理面板** | `https://mini.hbut.site/school/admin/apps` | 支持静态管理员令牌（存放在 NAS `/volume1/services/secrets/student-auth.env` 的 `<MINI_HBUT_APP_ADMIN_TOKEN>`）或 Casdoor `fdl-users/ops` JWT Bearer Token |
| **公开应用目录接口** | `https://mini.hbut.site/school/apps/catalog` | 无鉴权只读 JSON，仅返回 `status="approved"` 应用，供 Mini-HBUT 客户端拉取 |

> [!CAUTION]
> **现网社团应用运营治理红线（严禁越权改动）**：  
> `sso.hbut.site` 上的社团自有生产应用（如 `app-outline`、`app-newapi`、`app-ear`、`app-nous` 等）由对应校园社团独立自治管理。**未获社团负责人明确授权前，平台运维与研发严禁擅自修改社团应用配置，严禁将 `provider-mini-hbut-oidc` 挂载到任何社团生产应用上。** 平台侧 SSO 全链路联调、受控容器免点深链验收与回归测试一律使用专用测试应用（如 `mini-hbut-lab`）或新建独立自管应用。

### 已建好的 Casdoor 上游 Provider 参数参考（只读核对）

`admin/provider-mini-hbut-oidc` 在现网 Casdoor 中已按如下参数配置完成：

| 字段 | 现网取值 | 作用说明 |
|---|---|---|
| `owner` / `name` | `admin` / `provider-mini-hbut-oidc` | 全局复用 OAuth 提供方 |
| `category` / `type` | `OAuth` / `Custom` | 走 Casdoor Custom OAuth2 + PKCE 模式 |
| `enablePkce` | `true` | 强制发送 PKCE `S256`（`code_challenge` + `code_verifier`） |
| `clientId` | `casdoor-nas` | 对应 `student-auth` 中注册的机密 OIDC 客户端 |
| `customAuthUrl` | `https://mini.hbut.site/authorize` | 浏览器前端可达的公网授权端点 |
| `customTokenUrl` | `http://fdl-student-auth:8000/token` | Casdoor 服务端到 `student-auth` 的内网换票端点 |
| `customUserInfoUrl` | `http://fdl-student-auth:8000/userinfo` | Casdoor 服务端到 `student-auth` 的内网用户信息端点 |
| `scopes` | `openid` | 与 `student-auth` Discovery 声明一致 |
| `userMapping` | `{"id":"sub","username":"hbut_student_id","displayName":"hbut_student_id"}` | 将 `hbut_student_id` 映射为 Casdoor 用户名与展示名（**不采集/不写入真实姓名**） |

> [!NOTE]
> **Casdoor 4.20 实测兼容机制**：  
> Casdoor 4.20 的 `Custom` OAuth Provider 会发送完整 PKCE S256 参数，但同时有两个非标准行为：  
> 1. 前端使用 `btoa(...)` 编码 `state`，长度常超过 300 字符且包含 `+`、`/`、`=`；  
> 2. 授权请求中省略 `nonce` 参数。  
> `student-auth` 后端已开启 `OIDC_CASDOOR_COMPAT_ENABLED=true` 精确兼容（**仅对机密客户端生效**，允许 16~1024 位 Base64 字符集 `state` 与空 `nonce`，空 `nonce` 不写入 `id_token`；**PKCE S256 校验仍严格强制不降级**）。

---

## 1. 总体架构与全链路时序图（Phase 1 正式交付版）

### 1.1 系统总体架构

整个接入体系由**目录审核与分发面**与**受控容器身份授权面**两条解耦链路组成：

- **目录审核与分发面**：`student-auth` 只读拉取 Casdoor 应用（或管理员手工录入外部应用）→ 统一落库为 `pending` → 管理员在 `/school/admin/apps` 审核上架 → Mini-HBUT 客户端通过共享目录层 `useAppCenterCatalog`（本地缓存冷启动首帧水合 + 5 分钟后台轮询 + 切前台 15 秒冷却刷新）拉取清洗，并在**首页「推荐应用」**与**「我的 → 应用中心」**双入口统一通过二级详情弹窗 `AppDetailModal` 展示（教师账号自动隐藏需学生 B1 学号核验的 Casdoor 应用）。
- **受控容器身份授权面**：
  1. **按学号哈希隔离的持久化 SSO 容器**：桌面端打开 `app-center-<app_id>` 独立无权限窗口（`capabilities/main.json` 仅授权 `"main"`），已登录学生使用 `SHA-256("mini-hbut-app-center-profile-v1:" + student_id)` 派生的独立存储（Windows/Linux `data_directory`、macOS 14+ RFC 4122 v5 `data_store_identifier`，未登录或 macOS < 14 回退 `incognito(true)`），与主窗口教务会话物理隔离且保留第三方 SSO 登录态。
  2. **受控容器免手动点深链（`MiniHBUT-AppCenter/1.0`）**：内置应用窗口发送含 `MiniHBUT-AppCenter/1.0` 的受控 `User-Agent`（不含任何用户/设备/应用标识）；`mini.hbut.site/authorize` 识别后向桥接页注入 `data-auto-open="1"`，`bridge.js` 按 `request_id` 防抖自动触发一次 `minihbut://school-login`，无需学生手动再点「在本机打开 Mini-HBUT」（外部普通浏览器不带该标记，保持扫码或手动点击）。
  3. **全局常驻监听与无感回焦闭环**：主窗口 `NotificationCoordinator` 全局常驻监听 `app-center://school-login-request`（跨 `home`/`schedule`/`me`/`app_center` 任意 Tab 不丢单）；已勾选「记住此应用」的应用在后台静默完成 B1 核验/复用与 Ed25519 签名批准并轻提示 Toast，绝不强抢主窗焦点；首次手动确认则按需聚焦主窗展示 `SchoolLoginOverlay`，批准后自动收起遮罩、切回 `app-center-<app_id>` 并派发 `minihbut:poll-now` 立即唤醒桥接页跳回 Casdoor 完成登录。

```mermaid
flowchart TD
    subgraph Client["Mini-HBUT 客户端"]
        Entry["双入口: 首页推荐应用 + 我的→应用中心 + AppDetailModal"]
        Coord["全局常驻 NotificationCoordinator + schoolLoginStore"]
        MainWin["主窗口 main (持有设备密钥与教务会话)"]
        Overlay["首次确认弹窗 SchoolLoginOverlay (已记住则静默跳过)"]
        SubWin["受控子窗口 app-center-appId (零IPC + 按学号SHA-256持久化容器 + MiniHBUT-AppCenter/1.0)"]
    end

    subgraph AuthSvc["fdl-student-auth (mini.hbut.site)"]
        CatalogAPI["公开目录 GET /school/apps/catalog"]
        AdminPanel["审核面板 /school/admin/apps"]
        AppDB[("SQLite managed_apps")]
        OidcAuth["OIDC /authorize + Bridge 页 (受控UA注入 data-auto-open=1)"]
        SchoolVerify["B1 学号核验 + CasdoorProvisioner"]
        OidcToken["OIDC /token + /userinfo"]
    end

    subgraph CasdoorSvc["Casdoor 4.20 (sso.hbut.site)"]
        CasdoorApp["已授权业务/测试 Application (owner=admin)"]
        CasdoorProv["上游 Provider provider-mini-hbut-oidc"]
        CasdoorUser[("组织 fdl-users / 组 hbut-students")]
    end

    BizApp["目标校园应用 (如 mini-hbut-lab / 获授权上架应用)"]

    AdminPanel -->|"只读同步 /api/get-applications (owner=admin)"| CasdoorApp
    AdminPanel -->|"审核上架 status=approved"| AppDB
    AppDB --> CatalogAPI
    CatalogAPI -->|"HTTPS 无重定向拉取 + 缓存水合/定时刷新 + 教师过滤"| Entry
    Entry -->|"桌面端 app_center_open_window"| SubWin
    SubWin -->|"1. 打开业务入口并触发 SSO"| BizApp
    BizApp -->|"2. OIDC 登录重定向"| CasdoorApp
    CasdoorApp -->|"3. 选择 Mini-HBUT 登录"| CasdoorProv
    CasdoorProv -->|"4. 重定向 GET /authorize (携受控 UA)"| OidcAuth
    OidcAuth -.->|"5. bridge.js 自动触发一次 minihbut://school-login"| SubWin
    SubWin -->|"6. 拦截并 emit app-center://school-login-request (不强抢焦点)"| Coord
    Coord --> MainWin
    MainWin --> Overlay
    Overlay -->|"7. B1 核验/180天复用 + Ed25519 签名批准"| SchoolVerify
    SchoolVerify -->|"首次核验自动幂等建号并入组"| CasdoorUser
    SchoolVerify -->|"审批通过驱动签发 OIDC code"| OidcAuth
    MainWin -.->|"8. app_center_complete_school_login 唤醒 minihbut:poll-now 并按需回焦"| SubWin
    CasdoorProv -->|"9. 内网 /token + /userinfo"| OidcToken
    CasdoorProv -->|"10. bindingRule=Name 匹配既有学生用户"| CasdoorUser
    CasdoorApp -->|"11. 签发业务应用 OIDC Token 并持久化于当前学号隔离容器"| BizApp
```

### 1.2 学生从应用中心登录业务应用全链路时序

```mermaid
sequenceDiagram
    autonumber
    actor Student as "学生 (已登录 Mini-HBUT)"
    participant Main as "主窗口 main (NotificationCoordinator)"
    participant Sub as "受控隔离子窗口 (app-center-xxx)"
    participant Biz as "目标应用 (如 mini-hbut-lab)"
    participant CD as "Casdoor (sso.hbut.site)"
    participant SA as "student-auth (mini.hbut.site)"

    Student->>Main: 在首页「推荐应用」或「我的→应用中心」打开详情并点击「打开应用」
    Main->>Main: 校验 launch_url 命中 allowed_origins，派生当前学号 SHA-256 容器作用域
    Main->>Sub: 创建/复用零 IPC 权限受控窗口 (挂载按学号持久化容器 + UA 含 MiniHBUT-AppCenter/1.0)
    Sub->>Biz: 访问业务应用首页并触发 SSO 登录
    Biz->>CD: 重定向至 Casdoor OIDC /login/oauth/authorize
    Student->>CD: 点击「Mini-HBUT 登录」(provider-mini-hbut-oidc)
    CD->>SA: 浏览器重定向 GET /authorize (PKCE S256, Base64 state, 受控 UA)
    SA-->>Sub: 识别 MiniHBUT-AppCenter/1.0，返回严格 CSP 桥接页 (含 data-auto-open="1")
    Note over Sub,SA: bridge.js 按 sessionStorage(minihbut_bridge_auto_open:id) 防抖自动触发一次深链，同时启动轮询与事件监听

    Sub->>Sub: 自动触发 minihbut://school-login?request_id=...&code=... (外部浏览器则不自动触发，保留扫码/手动点击)
    Sub->>Main: on_navigation 拦截深链，派发 app-center://school-login-request (拦截阶段不强抢焦点)
    Main->>SA: POST /school/login/requests/{id}/detail (校验 code，获取来源应用名与共享字段)
    SA-->>Main: 返回 client.name、shared_fields、expires_in

    alt 首次授权或未勾选「记住此应用」
        Main->>Main: 调用 app_center_focus_main_window 聚焦主窗并弹出 SchoolLoginOverlay
        Student->>Main: 核对来源应用与共享字段，点击「确认登录」(可勾选记住此应用)
    else 来自应用中心且当前学号已记住该 appId
        Main->>Main: 全程保持后台静默批准 (不弹窗、不抢焦点，成功后弹出轻量 Toast)
    end

    Main->>SA: Rust 侧先跑 B1 学号核验 (/school/verify，180天复用期内直通 reused)
    opt 首次核验或复用过期
        SA->>SA: 校方教务验证真实学号
        SA->>CD: CasdoorProvisioner 幂等创建 fdl-users/<STUDENT_ID> 并加入 fdl-users/hbut-students
    end
    Main->>SA: POST /school/login/requests/{id}/approve (Ed25519 签名 login-v1|...)
    SA-->>Main: 200 approved

    Main->>Sub: 调用 app_center_complete_school_login 注入 minihbut:poll-now (首次手动确认后自动收起弹窗并回焦子窗口)
    Sub->>SA: bridge.js 立即触发 GET /oidc/bridge/status/{id} (零 2s 等待延迟)
    SA-->>Sub: 原子消费 AuthRequest，签发一次性 OIDC code 并返回 redirect_url
    Sub->>CD: location.replace(callback?code=...&state=...)
    CD->>SA: 内网 POST http://fdl-student-auth:8000/token (含 code_verifier 验 PKCE S256)
    SA-->>CD: 返回 access_token + RS256 id_token + refresh_token
    CD->>SA: 内网 GET http://fdl-student-auth:8000/userinfo (Bearer <ACCESS_TOKEN>)
    SA-->>CD: 返回 sub=hbut_<STUDENT_ID>, hbut_student_id=<STUDENT_ID>
    CD->>CD: 按 userMapping.username + bindingRule=Name 命中 fdl-users/<STUDENT_ID>
    CD-->>Sub: 回调业务应用，SSO 会话持久化保存在当前学号专属隔离容器中
```

---

## 2. 场景一：已有 Casdoor 应用接入 Mini-HBUT（须先获应用归属方授权）

适用于**已经在现网 Casdoor 中创建好、且已获得应用归属团队明确授权接入统一学生登录**的业务应用。

> [!WARNING]
> **操作前置核查**：现网同步可见的社团应用（如 `app-outline`、`app-newapi`、`app-ear`、`app-nous` 等）归各社团管理。**未取得对应社团负责人书面/明确同意前，严禁对其执行步骤 1 的 Provider 挂载操作！** 若仅需验证平台接入能力，请改用平台测试应用 `mini-hbut-lab` 或按第 3 节新建独立应用。

### 步骤 1：Casdoor 侧挂载上游 Provider 与补齐入口字段

登录 Casdoor 管理后台（`https://sso.hbut.site`），进入 **Applications（应用）**，打开已获授权的目标应用编辑页，逐项核对以下配置：

1. **挂载 `provider-mini-hbut-oidc`**：
   - 在 **Providers（登录提供方）** 列表中新增一条：
     - **Provider**：`provider-mini-hbut-oidc`
     - **Can sign in（允许登录）**：`true`（开启）
     - **Can sign up（允许注册/首次绑定）**：`true`（开启）
     - **Can unlink（允许解绑）**：按需（学生统一认证应用建议 `false`）
     - **Rule / Binding rule（绑定规则）**：**必须勾选 `["Name"]`**（即按用户名匹配）
     - **Signup group（注册/归属组）**：`fdl-users/hbut-students`
   - > [!IMPORTANT]
     > **为什么 `enableSignUp=false` 时仍必须在 Provider 条目中配 `bindingRule: ["Name"]`？**  
     > 详见第 3.3 节。缺少 `bindingRule: ["Name"]` 会导致已建号学生在登录时无法绑定到既有 `fdl-users/<STUDENT_ID>` 账号。

2. **核对同步依赖的入口元数据**：
   - **Homepage URL (`homepageUrl`)**：填写业务应用公网 HTTPS 入口地址，例如 `https://wiki.hbut.site`（强烈建议填写，否则同步器会退而取第一条合法 `redirectUris` 的根 origin）。
   - **Redirect URLs (`redirectUris`)**：确保所有生产回调均为合法 `https://` 地址。
   - **Display name (`displayName`)**、**Description (`description`)**、**Logo (`logo`)**：均为公开目录展示内容；其中 `logo` 若为空或非 `https://`，同步时会自动清空并在客户端展示应用首字母图标。

3. **保持关闭公开注册（推荐安全基线）**：
   - 面向校内学生的业务应用应保持 **Enable sign up (`enableSignUp`) = `false`**，阻断外部匿名注册。

4. 保存应用配置。

---

### 步骤 2：登录应用审核管理面板并一键同步

1. 打开审核面板：`https://mini.hbut.site/school/admin/apps`
2. 认证方式二选一：
   - **方式 A（静态管理员令牌）**：在 NAS 上从 `/volume1/services/secrets/student-auth.env` 取得 `<MINI_HBUT_APP_ADMIN_TOKEN>`，粘贴到页面输入框，点击 **「连接并加载」**。
   - **方式 B（Casdoor 管理员 JWT）**：若你的 Casdoor 账号位于 `fdl-users/ops` 组，点击 **「通过 Casdoor 登录」**（或在输入框粘贴有效的 Casdoor Bearer JWT）完成认证。
   - 认证凭据仅存放在当前浏览器标签页的 `sessionStorage` 中，关闭标签页自动清除。
3. 点击工具栏中的 **「一键从 Casdoor 同步应用」**（触发 `POST /school/admin/apps/sync-casdoor`）。

#### 同步器行为与安全纪律

- **只读拉取**：后端仅调用 `GET http://fdl-casdoor:8000/api/get-applications?owner=admin`（不会修改 Casdoor 上的任何应用配置；现网应用 `owner` 均为 `admin`，已由 `MINI_HBUT_APP_CASDOOR_ORG=admin` 指定）。
- **严格白名单脱敏**：仅提取 `name`、`displayName`、`logo`、`homepageUrl`、`redirectUris`、`clientId`、`description` 共 7 个公开字段；第一时间剥离 `clientSecret`、`cert`、`providers`、`signupItems`、`signinItems`。
- **自动过滤规则**：
  - 过滤 Casdoor 内置应用（`app-built-in` / `built-in` / `builtin` / `organization == "built-in"` / `isBuiltIn == true`）。
  - 跳过无合法 `https://` 入口的应用（若测试应用如 `mini-hbut-lab` 未填写 `https://` 的 `homepageUrl` 或 `redirectUris`，同步器会安全跳过）。
- **状态与人工覆盖保护**：
  - 新增应用**一律写入 `status="pending"`**，绝不自动上架（未获社团授权的同步记录保持 `pending` 或 `disabled`，不会暴露到客户端公开目录）；
  - 重复同步**绝不会修改**既有应用的 `status`、`reviewed_by`、`reviewed_at`、`sort_order`（已下架应用不会被意外复活）；
  - 一旦管理员在面板中手工修改过该 Casdoor 应用的任一展示/安全元信息（`name` / `description` / `icon_url` / `launch_url` / `allowed_origins` / `login_mode`），数据库会标记 `admin_overridden=1`，此后再次同步仅刷新 `casdoor_client_id` 与 `casdoor_app_name`，不会覆盖管理员修订的内容；
  - 手动添加的应用（`source="manual"`）在同步时直接跳过，互不覆盖。

---

### 步骤 3：逐项核对同步字段

切换到 **「待审核 (pending)」** 标签，找到目标应用卡片，点击 **「编辑」** 核对以下关键字段：

| 字段 | 核对要点 | 常见需要手工修正的情况 |
|---|---|---|
| `name` | 面向学生的中文/清晰展示名 | Casdoor 英文内部名（如 `app-campus-wiki`）建议改为易懂名称（如 `校园知识库`） |
| `description` | 简短功能介绍（≤1000 字符，客户端展示上限 512 字符） | Casdoor 常留空，建议补充一句话用途说明（将在二级详情弹窗 `AppDetailModal` 中展示） |
| `launch_url` | 必须为合法 `https://` 入口 URL，不含 `@` / 控制字符 | 若 Casdoor 未填 `homepageUrl`，同步器会回落为回调根 origin；若实际入口在子路径（如 `/login` 或 `/app`），请在此修正 |
| `allowed_origins` | 每行一个裸 `https://host[:port]`（**无路径、无尾斜杠、无 `*`、小写主机名**） | **必须包含 `launch_url` 的精确 origin**；若存在多域名入口可逐行追加（最多 32 个） |
| `icon_url` | 可选 `https://` 图标地址（≤1024 字符） | 确认图标在公网 HTTPS 可访问且不依赖登录 Cookie |
| `login_mode` | Casdoor 应用应保持 `casdoor_oidc` | 决定客户端二级详情展示「Casdoor 统一认证」标识，并对教师模式自动做可见性过滤 |
| `sort_order` | 排序权重整数（`-10000` ~ `100000`，默认 `100`，**越小越靠前**） | 排名前列的应用会优先进入首页「推荐应用」首屏宫格 |

> [!TIP]
> 保存编辑时（`PATCH /school/admin/apps/{app_id}`）会自动设置 `admin_overridden=1`，后续在 Casdoor 增删其他应用并点击同步时，你的中文名、简介和 `launch_url` 不会被冲掉。

---

### 步骤 4：审核上架与公开目录验证

1. 核对无误且确认已获应用归属方授权后，点击应用卡片上的 **「审核上架」**（触发 `PATCH /school/admin/apps/{app_id}`，body 为 `{"status": "approved"}`）。
2. 页面底部的 **「Mini-HBUT 客户端公开目录预览」** 会自动刷新 `GET /school/apps/catalog` 的返回 JSON。
3. 也可以通过命令行验证公开目录输出（零鉴权）：

```bash
curl -sS https://mini.hbut.site/school/apps/catalog | jq .
```

预期返回示例（已脱敏）：

```json
{
  "ok": true,
  "apps": [
    {
      "app_id": "app-campus-wiki",
      "name": "校园知识库",
      "description": "面向在校学生的课程资料与校园共建文档库",
      "icon_url": "https://wiki.hbut.site/favicon.ico",
      "launch_url": "https://wiki.hbut.site",
      "allowed_origins": [
        "https://wiki.hbut.site"
      ],
      "login_mode": "casdoor_oidc",
      "source": "casdoor",
      "casdoor_client_id": "<CASDOOR_APP_CLIENT_ID>",
      "updated_at": 1764835200
    }
  ]
}
```

核对清单：
- 仅包含 `status="approved"` 的应用；
- 响应体严格只含上述 10 个公开白名单字段，绝无 `client_secret`、`cert`、`reviewed_by`；
- 响应头包含 `Cache-Control: no-store`。

---

### 步骤 5：Mini-HBUT 客户端端到端验收

1. 使用已登录教务的**学生账号**打开 Mini-HBUT 桌面客户端（或移动端）：
   - 在 **首页「推荐应用」** 或 **「我的 → 应用中心」** 确认新上架应用正常显示（窄屏首屏最多 4 格、宽屏最多 6 格，点击图标先弹出二级详情弹窗 `AppDetailModal`）；
   - 切换为教师账号时，确认 `casdoor_oidc` 应用被自动隐藏，不会误导教师触发仅面向学生的 B1 学号核验。
2. 在二级详情弹窗点击 **「打开应用」**：
   - **桌面端**：弹出标题为应用名的受控隔离子窗口 `app-center-<app_id>`（按当前学号哈希挂载专属持久化容器，与主窗口教务 Cookie 零共享，且携带 `MiniHBUT-AppCenter/1.0` 受控 User-Agent）。
   - **移动端**：平滑降级到系统浏览器打开，并提示授权请求将在 Mini-HBUT 中确认。
3. 在打开的应用中触发 SSO 登录 → Casdoor 登录页点击 **Mini-HBUT 登录** → 页面跳转至 `https://mini.hbut.site/authorize`：
   - **桌面受控容器内**：桥接页自动注入 `data-auto-open="1"`，`bridge.js` **自动触发一次 `minihbut://school-login`**（无需手动再点「在本机打开 Mini-HBUT」）；
   - **外部系统浏览器内**：不带受控 UA，页面保持展示二维码与「在本机打开 Mini-HBUT」按钮，等待用户扫码或手动点击。
4. 授权确认与无感回焦验证：
   - **首次授权**：主窗口自动前置并弹出 `SchoolLoginOverlay`，核对来源应用名与 4 项共享字段（学号、学校核验时间、授权时间、设备标识），勾选「记住此应用」并点击 **「确认登录」** → 弹窗自动关闭、焦点自动切回 `app-center-<app_id>` 子窗口，`minihbut:poll-now` 立即唤醒桥接页跳回 Casdoor，确认以 `fdl-users/<STUDENT_ID>` 登录成功；
   - **持久化与静默重登验证**：关闭该子窗口后再次打开，确认因按学号持久化容器生效而直接保持已登录态；在 `AppDetailModal` 点击 **「重登 / 清缓存」** 后再次打开应用触发 SSO（此时哪怕主窗口停留在首页或课表页），确认后台静默完成批准并弹出轻量 Toast，全程不弹窗、不抢主窗焦点。
5. 如需下架或临时回滚，在审核面板点击 **「下架」**（`disabled`）或 **「退回待审」**（`pending`），公开目录即时生效。

---

## 3. 场景二：从零新建一个 Casdoor 应用并接入 Mini-HBUT

当团队开发新校园应用或自部署新开源服务（如自建 Wiki、AI 网关、评测平台，或平台联调测试应用 `mini-hbut-lab`）并希望接入校园统一学生身份时，按本节执行。

### 3.1 在 Casdoor 新建 Application 的关键字段表

登录 `https://sso.hbut.site` → **Applications** → **Add（新建）**，按以下规范逐项配置：

| Casdoor 字段 | 推荐 / 必填配置 | 说明与注意事项 |
|---|---|---|
| **Owner (`owner`)** | `admin` | **必须与现网其他应用保持一致为 `admin`**，否则 `MINI_HBUT_APP_CASDOOR_ORG=admin` 的同步任务拉取不到该应用 |
| **Organization (`organization`)** | `fdl-users` | 绑定学生所在组织，确保登录会话落在 `fdl-users` 下 |
| **Name (`name`)** | 小写英文短横线 slug，如 `app-campus-wiki` | 同步后经 `slugify_app_id` 生成 `app_id`（正则 `[a-z0-9][a-z0-9_-]{1,63}`，**严禁**命名为 `list`、`sync-casdoor` 或 `app-built-in*`） |
| **Display name (`displayName`)** | 中文/清晰应用名，如 `校园知识库` | 同步到 Mini-HBUT 应用中心作为默认标题 |
| **Description (`description`)** | 应用简介 | 同步到 Mini-HBUT 应用中心与二级详情弹窗作为介绍文案 |
| **Logo (`logo`)** | 公网可访问的 `https://...` 图片 URL | 生产环境禁止 `http://`、`data:`、`javascript:` |
| **Homepage URL (`homepageUrl`)** | 公网 `https://` 启动入口，如 `https://wiki.hbut.site` | 决定同步后的 `launch_url` 及其主 origin |
| **Redirect URLs (`redirectUris`)** | 业务应用 OIDC 回调地址（生产必须 `https://`） | 同步器会自动提取其去重后的 origin 写入 `allowed_origins` |
| **Enable sign up (`enableSignUp`)** | **`false`（关闭）** | **强烈建议关闭公开注册**，防止未核验外部人员自行注册进入组织 |
| **Enable password (`enablePassword`)** | 按需（面向学生纯 SSO 建议关闭，或仅留给运维） | 关闭后学生仅通过 Mini-HBUT 登录，无密码泄露面 |
| **Providers (`providers`)** | 挂载 `provider-mini-hbut-oidc` | **关键项**：`canSignIn: true`、`canSignUp: true`、`bindingRule: ["Name"]`、`signupGroup: "fdl-users/hbut-students"` |
| **Token format (`tokenFormat`)** | `JWT`（或 `JWT-Standard`） | 标准 OIDC 业务应用推荐 `JWT` |
| **Token fields (`tokenFields`)** | 见下节说明（按业务需求勾选） | 控制签发给下游业务应用的 JWT / ID Token 包含哪些扩展字段 |
| **Cert (`cert`)** | 组织默认 RS256 证书（如 `cert-built-in`） | 确保业务应用通过 `https://sso.hbut.site/.well-known/openid-configuration` 自动拉取 JWKS 验签 |

---

### 3.2 `tokenFields` 配置指南（下游业务应用如何拿到学号与分组）

Casdoor 默认签发的 JWT 精简了部分字段；若业务应用需要区分**普通学生**与**管理员**，或直接从 JWT 中读取**学号属性**，请在 Casdoor Application 的 **Token fields (`tokenFields`)** 中按需勾选：

| `tokenFields` 项 | 在业务侧 JWT / UserInfo 中的作用 | 适用场景 |
|---|---|---|
| `groups` | 携带用户组列表，例如 `["fdl-users/hbut-students"]` 或 `["fdl-users/ops"]` | **强烈推荐勾选**。用于基于分组的 RBAC 鉴权（例如区分学生与运维，也是 `student-auth` 管理面板校验 `fdl-users/ops` 的前提） |
| `properties` | 携带扩展属性字典，含 `properties.hbut_student_id` | 当业务应用需要显式读取 `hbut_student_id` 属性（与现网联调应用 `mini-hbut-lab` 口径一致）时勾选 |
| `owner` / `name` | 携带组织名（`fdl-users`）与用户名（`<STUDENT_ID>`） | 当业务应用以 `name` 作为唯一学号主键时确认包含 |
| `displayName` | 携带展示名（现网 `CasdoorProvisioner` 与 `userMapping` 均写入学号，不含真实姓名） | 业务应用显示用户昵称 |
| `isAdmin` / `roles` | 携带角色与管理员标记 | 业务应用具备 Casdoor 角色映射需求时勾选 |

> [!NOTE]
> **隐私最小化提醒**：`CasdoorProvisioner` 创建用户时**故意不写入学生真实姓名**（`displayName` 填学号），`student-auth` 的 `/userinfo` 仅返回 `sub`（`hbut_<STUDENT_ID>`）、`hbut_student_id` 和 `hbut_verification_method`（`school_verify`）。下游业务应用请以 `name` / `hbut_student_id` / `sub` 为唯一稳定主键，**不要假设存在真实姓名或邮箱字段**。

---

### 3.3 核心机制：为什么关闭公开注册却能让已核验学生无缝登录？

这是 NAS 现网验证中最关键的设计闭环，理解它可以避免绝大多数配置误区：

1. **为什么业务应用必须设置 `enableSignUp=false`？**  
   如果打开 `enableSignUp=true`，任何互联网用户都可以直接访问 `https://sso.hbut.site` 注册一个 `fdl-users` 账号，绕过学校教务身份核验访问校内服务。

2. **既然关闭了公开注册，新学生第一次登录时账号从哪里来？**  
   答案在于 **B1 学号核验 + `CasdoorProvisioner` 自动建号**：
   - 学生在 Mini-HBUT 中触发授权确认（`POST /school/login/requests/{id}/approve` 之前，客户端 Rust 侧会自动先执行 B1 学号核验 `POST /school/verify`）；
   - 当 `student-auth` 通过校方教务系统证实该学生的真实学号后，立即调用 `CasdoorProvisioner.ensure_student(student_id)`；
   - `CasdoorProvisioner` 通过内网管理接口**幂等**完成以下操作：
     1. 查询 `GET /api/get-user?id=fdl-users/<STUDENT_ID>`；
     2. 若不存在，调用 `POST /api/add-user` 创建最小字段账号：
        ```json
        {
          "owner": "fdl-users",
          "name": "<STUDENT_ID>",
          "displayName": "<STUDENT_ID>",
          "type": "normal-user",
          "groups": ["fdl-users/hbut-students"],
          "properties": {
            "hbut_student_id": "<STUDENT_ID>"
          },
          "isAdmin": false
        }
        ```
     3. 若已存在但尚未加入学生组，先读后写调用 `POST /api/update-user?id=fdl-users/<STUDENT_ID>&columns=groups` 追加 `fdl-users/hbut-students`（**保留原有组，绝不覆盖运维等其他组**），并重读确认生效。

3. **为什么 Provider 条目里必须同时配 `bindingRule: ["Name"]` + `canSignIn: true` + `canSignUp: true` + `signupGroup: "fdl-users/hbut-students"`？**  
   - 当浏览器带着 `student-auth` 的 OIDC `code` 回调到 Casdoor 时，Casdoor 换票并调用 `http://fdl-student-auth:8000/userinfo`，依据 `provider-mini-hbut-oidc` 的 `userMapping` 得到 `username = <STUDENT_ID>`；
   - 由于**应用级 `enableSignUp=false`** 拦截了无主新账号的公开注册流程，Casdoor 必须依靠 Provider 条目上的 **`bindingRule: ["Name"]`**，按 `username` 精确查找组织 `fdl-users` 中已经由 `CasdoorProvisioner` 预先创建好的同名用户 `fdl-users/<STUDENT_ID>`，完成第三方身份绑定并直接签发登录态；
   - 同时保留 `canSignIn: true`、`canSignUp: true`、`signupGroup: "fdl-users/hbut-students"`，确保在 Casdoor 4.20 的第三方登录状态机中允许首次 OAuth 绑定流转且归属组语义一致。

**一句话总结**：`enableSignUp=false` 锁死公网匿名注册入口；`CasdoorProvisioner` 在教务核验环节提前造好合规学生账号；`bindingRule: ["Name"]` 让 OIDC 回调精准“认领”该账号完成零感无缝登录。

---

### 3.4 新建应用的业务侧对接与上线清单

1. **配置业务应用自身的 OIDC 客户端参数**（从刚建好的 Casdoor Application 复制）：
   - **Issuer / Discovery URL**：`https://sso.hbut.site`（完整地址 `https://sso.hbut.site/.well-known/openid-configuration`）
   - **Client ID**：`<CASDOOR_APP_CLIENT_ID>`（Casdoor 应用的 `Client ID`）
   - **Client Secret**：仅存放在业务应用服务端环境变量或密钥挂载文件中，**严禁进入前端代码或 Git 仓库**
   - **Scopes**：`openid profile`（按业务需要追加 `email`）
   - **Redirect URI**：与 Casdoor Application 中的 `redirectUris` 逐字一致
2. **返回审核面板完成同步与上架**：
   - 参照场景一 · 步骤 2~5：一键同步 → 核对 `launch_url` / `allowed_origins` / 展示名 / 图标 / 排序 → 点击 **「审核上架」** → 在 Mini-HBUT 客户端完成端到端登录验收。

---

## 4. 场景三：外部非 Casdoor 应用手动登记接入

并非所有校园应用都必须对接 Casdoor（例如只做纯网页跳转的校内工具、暂未改造 SSO 的第三方站点，或由独立认证系统保护的 Web 应用）。管理员可通过管理面板手动登记接入。

### 4.1 管理面板手动新增步骤

1. 登录 `https://mini.hbut.site/school/admin/apps`，点击 **「手动添加外部应用」**（对应接口 `POST /school/admin/apps`）。
2. 按下表填写表单并保存：

| 表单字段 | API 字段名 | 必填 | 校验规则（`store.py` 后端硬约束） |
|---|---|---|---|
| **应用标识** | `app_id` | 是 | 正则 `^[a-z0-9][a-z0-9_-]{1,63}$`（2~64 字符）；禁止保留字 `list`、`sync-casdoor`；创建后不可修改 |
| **应用名称** | `name` | 是 | 1~120 字符，不含控制字符 |
| **应用简介** | `description` | 否 | ≤1000 字符（允许换行与制表符，不含其他控制字符） |
| **启动地址** | `launch_url` | 是 | ≤2048 字符，生产强制 `https://`，禁 userinfo（`@`）、禁 `\`、禁空白与控制字符、禁非法端口与通配主机 |
| **允许来源** | `allowed_origins` | 否（新增留空自动提取） | 字符串数组（≤32 项），每项必须为裸 `https://host[:port]`（无路径、无 query/fragment、无 `*`、无 `@`）；**新增时留空会自动提取 `launch_url` 的 origin** |
| **图标地址** | `icon_url` | 否 | 留空或在满足 `launch_url` 同等 HTTPS 规则前提下 ≤1024 字符 |
| **登录模式** | `login_mode` | 否（默认 `external`） | 枚举：`external` 或 `casdoor_oidc` |
| **Casdoor Client ID** | `casdoor_client_id` | 否 | 可见 ASCII（≤128 字符），纯外部应用留空即可 |
| **排序权重** | `sort_order` | 否（默认 `100`） | 整数，范围 `-10000` ~ `100000`，越小越靠前 |
| **立即上架** | `approve_now` | 否（默认 `false`） | 布尔值；未勾选则进入 `pending`，勾选则直接写入 `approved` 并记录 `reviewed_by` / `reviewed_at` |

#### API 调用示例（curl，已脱敏）

```bash
curl -X POST https://mini.hbut.site/school/admin/apps \
  -H "Authorization: Bearer <MINI_HBUT_APP_ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "app_id": "campus-tools",
    "name": "校园工具箱",
    "description": "常用校内查询与工具导航",
    "launch_url": "https://tools.example.edu.cn",
    "allowed_origins": ["https://tools.example.edu.cn"],
    "icon_url": "https://tools.example.edu.cn/icon.png",
    "login_mode": "external",
    "sort_order": 80,
    "approve_now": false
  }'
```

### 4.2 `login_mode` 的语义与角色可见性区分

| `login_mode` 取值 | 二级详情标识 | 教师模式可见性 | 适用场景 |
|---|---|---|---|
| `casdoor_oidc` | **Casdoor 认证** | **自动隐藏**（依赖学生 B1 教务学号核验） | 实际通过 `sso.hbut.site`（或已接通 `minihbut://school-login` 链路）提供统一学生身份登录的应用；客户端 `isCasdoorApp` 判定为 `source === 'casdoor' \|\| loginMode === 'casdoor_oidc'` |
| `external` | **外部应用** | 正常展示 | 不走学生 B1 Casdoor SSO 的外部 HTTPS 应用，借助 Mini-HBUT 提供可信入口与桌面端隔离容器 |

### 4.3 手动应用的同步免疫与容器安全边界

1. **同步免疫**：手动创建的记录 `source="manual"`。管理员点击「一键从 Casdoor 同步应用」时，即使 Casdoor 中碰巧存在同名应用，同步器也会严格 `skipped`，不会覆盖人工登记的应用。
2. **零权限与按学号隔离容器边界**：无论是 `casdoor_oidc` 还是 `external`，在桌面端打开时都拥有完全相同的强安全边界：
   - **零 Tauri IPC 能力**：窗口 label 固定为 `app-center-<app_id>`，永远不等于 `"main"`；`capabilities/main.json` 仅授予 `"main"` 窗口，Rust 命令入口亦通过 `ensure_main_window_caller` 二次拦截；
   - **与主窗口教务会话物理隔离**：Windows/Linux 使用 `app_data_dir/app-center-profiles/<hash32>[-g<gen>]` 独立 `data_directory`（`<hash32>` 为 `SHA-256("mini-hbut-app-center-profile-v1:" + student_id)` 前 128-bit 十六进制），macOS 14+ 使用确定性 RFC 4122 v5 16 字节 `data_store_identifier`，未传学号或 macOS < 14 强制 `.incognito(true)`，与 `"main"` 窗口的教务 Cookie、`localStorage`、`IndexedDB` **零共享**，且磁盘目录与日志**零明文学号落盘**；
   - **重登清缓存、切号与登出彻底清理**：`ACTIVE_PROFILE_SCOPE` 在账号或代际切换时立即调用 `destroy()` 销毁全部旧子窗口（无视恶意 `beforeunload` 阻断）；用户在详情弹窗点击 **「重登 / 清缓存」**、切换账号或退出登录时，调用 `app_center_clear_profile_data` 销毁窗口、原子递增 `.generations.json` 代际号（确保立即重开即落入全新干净容器），并对 Windows WebView2 文件锁残留目录写入 `.pending-delete.json` 执行后台重试 + 下次冷启动 `cleanup_pending_profiles_on_startup` 兜底物理清理。
3. **禁止越权诱导**：外部应用即便在页面中伪造任意危险协议（`javascript:`、`file:`、`tauri:`、`data:`、明文 `http:` 或非法 `minihbut:` 深链），子窗口导航守卫一律返回 `false` 拦截。

---

## 5. 客户端入口、受控容器与无感登录机制说明

### 5.1 双入口分发、动态刷新与双层 `allowed_origins` 校验

1. **客户端展示入口与二级详情交互**：
   - **双入口统一数据源**：首页「推荐应用」（`HomeRecommendedApps`，内置「湖工游乐场」与远端已审核应用统一建模，窄屏 4 格/宽屏 6 格自适应展示并附「更多」入口）与「我的 → 应用中心」（精简清爽宫格）共享 `useAppCenterCatalog` 状态层；
   - **动态同步策略**：冷启动优先从经安全重校验的本地缓存首帧零闪烁水合，后台每 **5 分钟**定时静默刷新，窗口切回前台按 **15 秒冷却**增量同步；
   - **统一二级详情弹窗（`AppDetailModal`）**：点击首页或应用中心的应用图标均先打开二级详情弹窗，展示完整简介、域名来源、认证模式徽章、「记住此应用」授权状态开关、桌面端 **「重登 / 清缓存」** 按钮与 **「打开应用」** 主按钮。
2. **Rust 底层 + TypeScript 前端双层目录防线**：
   - **Rust 层（`app_center_fetch_catalog`）**：生产构建端点钉死为 `https://mini.hbut.site/school/apps/catalog`，禁止跟随任何 HTTP 30x 重定向（`Policy::none()`），按 10 个固定白名单字段重构 `SanitizedCatalogApp`，非 2xx 或畸形 JSON 明确返回 `ok: false`（绝不把接口故障误判为空目录）；
   - **`allowed_origins` 三端一致准入**：`allowed_origins` 非空（≤32 条），每项必须为小写裸 `https://host[:port]`（无路径、无 query/fragment、无 `*`、无 `@`），且 `launch_url` 的 origin 必须精确命中 `allowed_origins`。

### 5.2 受控容器自动深链（`MiniHBUT-AppCenter/1.0`）与导航拦截

1. **桌面端受控容器 vs 移动端外部浏览器**：
   - **桌面端（Windows / macOS / Linux）**：调用 `app_center_open_window`，挂载按学号哈希隔离的持久化 profile，并通过 `build_app_center_user_agent()` 为子窗口注入保留现代浏览器兼容性且以 `MiniHBUT-AppCenter/1.0` 结尾的受控 `User-Agent`（**严禁拼入 `student_id`、`device_id`、`app_id`**）。
   - **移动端（Android / iOS）**：返回 `{ ok: false, fallback: "external_browser", reason: "desktop_window_unsupported" }`，前端自动降级调用系统浏览器 `openExternal(launchUrl)`。
2. **与 `student-auth#54` 配对免手动点击深链**：
   - 当桌面受控子窗口访问 `https://mini.hbut.site/authorize` 时，后端 `is_controlled_app_container_ua(user_agent)` 校验长度 `<= 1024`、无 ASCII 控制字符且包含 `MiniHBUT-AppCenter/`，在返回的 `#bridge-root` 节点写入 `data-auto-open="1"`；
   - 页面内置 `bridge.js` 检测到 `data-auto-open === "1"` 后，以 `sessionStorage` 键 `minihbut_bridge_auto_open:<request_id>`（加内存态兜底）防抖，**自动触发一次 `minihbut://school-login`**，省去用户在内置窗口里多点一次「在本机打开 Mini-HBUT」；
   - 普通外部浏览器（Chrome / Edge / Safari / 手机浏览器）不携带 `MiniHBUT-AppCenter/`，后端不输出 `data-auto-open`，页面绝不自动弹深链，保持扫码或手动点击体验。
3. **导航守卫与免抢焦转发**：
   - 子窗口内正常无 userinfo 的 `https://` 导航放行；
   - 命中合法 `minihbut://school-login?request_id=slr_<22位base64url>&code=<22位base64url>` 时立即拦截并向 `"main"` 派发 `app-center://school-login-request`（日志仅打印脱敏 `request_id` 前缀，绝不打印 `code`；拦截瞬间不强抢主窗口焦点）。

### 5.3 全局常驻监听、已记住静默批准与首次确认回焦闭环

1. **全局常驻不丢单**：`NotificationCoordinator` 在应用启动后全局常驻订阅 `app-center://school-login-request`，无论主窗口当前停留在首页、课表、我的或应用中心，均能可靠接收请求，并由 `schoolLoginStore` 按 `requestId` 幂等去重。
2. **「记住此应用」后台无感静默批准**：
   - **安全前置条件**：仅当同时满足 `source === 'app-center'`、`appId` 非空、当前已登录 `studentId` 非空时才允许记忆与自动批准；外部来源（浏览器点击、扫码、粘贴链接）永远强制人工确认并保留完成回执页。
   - **零打扰体验**：命中已记住应用时，`schoolLoginStore` 全程保持 `idle` 不弹遮罩、不抢主窗焦点，后台自动完成 B1 核验/复用与 Ed25519 签名批准，弹出轻量成功 Toast，并调用 `app_center_complete_school_login(appId, false)` 注入 `minihbut:poll-now` 让子窗口瞬间完成回调跳转；仅当静默批准失败（如教务会话过期需人工介入）时才自动调用 `app_center_focus_main_window` 浮出主窗展示错误。
   - **按学号分桶存储与随时撤销**：存于 `localStorage` 键 `hbu_app_center_remembered_apps_v1:<studentId>`（只存 `{ appId, appName, rememberedAt }`，零凭据），可在 `AppDetailModal` 中随时撤销。
3. **首次手动确认自动收起与回焦**：首次未记住的应用触发时，前端调用 `app_center_focus_main_window` 前置主窗并弹出 `SchoolLoginOverlay`；学生点击「确认登录」批准成功后，自动关闭遮罩并调用 `app_center_complete_school_login(appId, true)` 将系统焦点切回 `app-center-<app_id>` 子窗口同时唤醒 `minihbut:poll-now` 立即完成登录。

---

## 6. 常见踩坑与排错速查表

| 序号 | 故障现象 / 错误码 | 根因定位 | 排查与修复方案 |
|---|---|---|---|
| **1** | 跳转 `/authorize` 后 302 返回 `error=invalid_request`（`state 无效` 或 `nonce 无效`） | Casdoor 4.20 `Custom` Provider 发送 300+ 字符 Base64 `state`（含 `+/=`）且省略 `nonce` | 确认 `fdl-student-auth` 已开启 `OIDC_CASDOOR_COMPAT_ENABLED=true`，且客户端为机密客户端（`public=false`） |
| **2** | 跳转 `/authorize` 后 302 返回 `code_challenge_method 无效` | Casdoor 上游 Provider 未启用 PKCE 或使用了 `plain` | 检查 `admin/provider-mini-hbut-oidc`，确保 `enablePkce=true` |
| **3** | 访问 `/authorize` 返回 HTTP 400 JSON `invalid_client` / `invalid_request` | `client_id` 未注册，或 `redirect_uri` 与 `OIDC_CLIENTS` 不逐字相等（注意尾斜杠 `/`） | 核对 Casdoor Provider 的 `clientId` 与 `student-auth` 的 `OIDC_CLIENTS` |
| **4** | 学生已核验，但在 Casdoor 回调后提示禁止注册 / 无法创建用户 | 业务应用 `enableSignUp=false`，但 Provider 项未配置按用户名绑定 | 在已获授权的目标应用 Providers 列表中补齐 `bindingRule: ["Name"]`、`canSignIn: true`、`canSignUp: true`、`signupGroup: "fdl-users/hbut-students"` |
| **5** | B1 核验通过但 Casdoor 建号报 `casdoor_rejected`（`Unauthorized operation`） | Casdoor 4.20 更新 `groups` 时若传裸组名会被拒，必须为 `fdl-users/hbut-students` | 检查 `MINI_HBUT_SCHOOL_VERIFY_CASDOOR_ORGANIZATION=fdl-users` 与 `STUDENT_GROUP=hbut-students` 及机器凭据权限 |
| **6** | 审核面板点同步后返回 `fetched=0` | `MINI_HBUT_APP_CASDOOR_ORG` 误配成 `fdl-users`（现网应用 `owner` 均为 `admin`） | 确认 `MINI_HBUT_APP_CASDOOR_ORG=admin` |
| **7** | 同步成功，但个别测试应用（如 `mini-hbut-lab`）被跳过 | 既无合法 `https://` `homepageUrl`，也无合法 `https://` `redirectUris`；或被判定为内置应用 | 在 Casdoor 补齐 `https://` 的 `homepageUrl` 后重新同步，或通过手动登记测试入口 |
| **8** | 修改 Casdoor 应用名/简介后再同步未更新 | 管理员此前在面板手工编辑过，触发了 `admin_overridden=1` 保护锁 | 属预期行为：直接在审核面板编辑即可，或删除记录后重新同步 |
| **9** | 已上架但客户端看不到或提示安全校验失败 | ① 当前登录的是教师账号（自动隐藏 `casdoor_oidc` 应用）；② `allowed_origins` 未包含 `launch_url` 精确裸 `https://` origin | 切换学生账号测试，并在审核面板确保 `allowed_origins` 每行均为小写裸 `https://host[:port]` |
| **10** | 管理面板报 `401 unauthorized` 或 `403 forbidden` | `401`：令牌错误或 JWT 无效；`403`：JWT 验签通过但用户不在 `fdl-users/ops` 组 | 核对 NAS `student-auth.env` 的 `<MINI_HBUT_APP_ADMIN_TOKEN>`，或确认 Casdoor 账号在 `fdl-users/ops` 组且应用 `tokenFields` 勾选了 `groups` |
| **11** | Casdoor 换票 `POST /token` 报 `401 invalid_client` 或 `400 invalid_grant` | 凭据不匹配、授权码过期（TTL 60s）/重放、PKCE `code_verifier` 不匹配或 `redirect_uri` 不一致 | 检查 `customTokenUrl`（`http://fdl-student-auth:8000/token`）与凭据，避免中间层重试消费一次性 `code` |
| **12** | 确认弹窗或静默登录报 `device_not_verified` / `school_verify_failed` | 首次绑定或超过 180 天复用期时本机教务会话已过期 | 在 Mini-HBUT 重新登录教务后再试 |
| **13** | 确认弹窗报 `request_expired` / `code_invalid` / `ts_out_of_window` | 超时（300s）、容器重启内存清空、错码 5 次作废或本机系统时间偏差超 ±120s | 刷新授权页重开，校准设备系统时间 |
| **14** | 桌面内置窗口打开 `/authorize` 仍需手动点击「在本机打开 Mini-HBUT」 | ① 客户端版本未携带 `MiniHBUT-AppCenter/1.0` UA；② `fdl-student-auth` 低于 `2026-12-04-34188e9`；③ 同一标签页同一 `request_id` 已触发过一次防抖 | 确认客户端包含 `#1411`、后端镜像为 `fdl-student-auth:2026-12-04-34188e9` 且 `#bridge-root` 含 `data-auto-open="1"` |
| **15** | 第三方应用内切换账号或 SSO Cookie 异常需要强制重登 | 按学号持久化容器保留了上一次 Casdoor/业务 Cookie | 打开该应用的二级详情弹窗 `AppDetailModal`，点击 **「重登 / 清缓存」**（触发代际轮转并清理旧容器）后重新打开 |
| **16** | 移动端或外部浏览器发起登录无「记住此应用」且不自动触发深链 | 安全红线：外部来源（`source="external"`）与非受控浏览器禁止自动触发深链和自动同意以防钓鱼 | 属预期安全行为 |

---

## 附录：上线前 30 秒自检清单

- [ ] **治理合规确认**：目标应用为自建/测试应用（如 `mini-hbut-lab`）或已取得社团负责人明确授权（**绝不擅改社团自有应用**）
- [ ] **Casdoor Application**：`owner=admin`、`organization=fdl-users`、`enableSignUp=false`
- [ ] **Casdoor Provider 挂接**：挂载 `provider-mini-hbut-oidc`，且 `canSignIn=true`、`canSignUp=true`、`bindingRule=["Name"]`、`signupGroup="fdl-users/hbut-students"`
- [ ] **Casdoor 入口地址**：`homepageUrl` 与 `redirectUris` 均为生产 `https://` 地址；业务所需 `tokenFields`（如 `groups`、`properties`）已勾选
- [ ] **审核面板同步与编辑**：在 `https://mini.hbut.site/school/admin/apps` 同步并核对展示名、简介、图标、`launch_url`、`allowed_origins`、`sort_order`
- [ ] **上架与公开目录**：状态改为 `approved`，`GET https://mini.hbut.site/school/apps/catalog` 返回正常且无多余字段
- [ ] **双端与闭环验收**：桌面端受控容器自动拉起深链、首次确认自动收起回焦、二次打开保持登录态、已记住应用跨 Tab 后台静默批准、点击「重登 / 清缓存」可重置会话；移动端外部浏览器链路通畅
