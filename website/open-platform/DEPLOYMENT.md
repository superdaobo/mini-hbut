# 测试部署与回滚清单（不含任何生产凭据）

顺序：身份服务 → 原游戏 API → 游乐场 BFF → 测试目录推荐卡。**在测试域操作，先保留老入口**。不在部署前把本清单打勾。单独在 Casdoor 建个应用，不会自动打通以下服务。

## 1. Casdoor 与 student-auth

- 合入/部署 [student-auth PR #65](https://github.com/superdaobo/mini-hbut-student-auth/pull/65)。按其 [OpenSDK 配置说明](https://github.com/superdaobo/mini-hbut-student-auth/blob/feat/64-open-sdk-identity/docs/open-sdk-deployment.md) 准备已工作的 Casdoor **原主客户端** JWT Bearer 交换、B1 已核验设备、student-auth OIDC 签名/JWKS、School Login Bridge 和 School Session。敏感值只在服务端密钥管理中填写。
- 本版不是让网页直接去通用 Casdoor 登录页。**依赖方的 issuer 是受控 student-auth OIDC issuer**，经 Mini-HBUT 批准后，由平台与原有 Casdoor 主客户端交换并核验 canonical subject。Casdoor 仍管理原校园身份；独立目录条目、单独建 Casdoor 应用和独立 SDK client 是不同配置。不要拿通用 SSO 缓存或 Casdoor DEVICE grant 替代手机批准；不要把原客户端的密钥改成示例值。
- 在 student-auth 的既有 `OIDC_CLIENTS` 数组中**追加**（不要覆盖原数组）两个机密测试 client。示意：`playground-test`，`approval_mode:"playground"`，`redirect_uris:["https://playground.example.org/auth/callback"]`；`club-test`，`approval_mode:"app"`，回调为社团自己的域。各自有独立高强度 `client_secret`、独立展示 `name`；回调完全匹配，无通配符。一般社团永远不设 playground 模式。
- student-auth：`OPEN_SDK_PLAYGROUND_CLIENT_ID` 精确指定唯一的第一方；`OPEN_SDK_SUBJECT_SECRET` 至少 32 字节、稳定保存，随意轮换将改变应用编号；`OPEN_SDK_CASDOOR_JWKS_URL` 钉在原 Casdoor issuer 同源 HTTPS JWKS。原主端 `MINI_HBUT_SCHOOL_SESSION_*` 用既有测试配置（BASE_URL、ISSUER、CLIENT_ID、ASSERTION_ISSUER、签名与 scope）；`OIDC_ENABLED`、`OIDC_SCHOOL_LOGIN_BRIDGE_ENABLED`、B1 核验、`MINI_HBUT_SCHOOL_SESSION_ENABLED` 均按服务部署说明启用。**不要把真实 token、学号或 Cookie 发到 Issue。**
- 测试目录登记独立游乐场 HTTPS 顶层入口、图标、精确 allowed_origins 与来源名称。登记固定目录 app_id 为 `mini-hbut-playground`、login_mode 为 `external`（非直接 Casdoor SSO），新版客户端各端均用系统浏览器打开同一个 BFF；旧版显式选「浏览器打开」，测试前勿替换旧入口；不要给第三方远程页通用原生 IPC，也勿把这个站塞到任意外站的 iframe。先用测试账号从推荐入口验收，再按[已有目录上架流程](../../docs/architecture/casdoor-app-integration-guide.md)开放。原客户端老版本遇到新字段可能不展示完整字段标签，新版客户端只扩充已知字段显示，不新增权限；网页批准页会准确列出共享范围。

## 2. OCR 原游戏账本

- 合入/部署 [OCR-services PR #75](https://github.com/superdaobo/OCR-services/pull/75)。核实原旧 App 的已验签 `sub` 确实是原玩家 key；不要靠输入学号、昵称或手机号并号；不一致则**不启写分**。
- 在 OCR 服务设置四项：`MINI_HBUT_PLAYGROUND_ISSUER`（student-auth）、`MINI_HBUT_PLAYGROUND_JWKS_URL`（该 issuer 的 HTTPS 公钥）、`MINI_HBUT_PLAYGROUND_CLIENT_ID`（游乐场）、`MINI_HBUT_PLAYGROUND_MAIN_AUDIENCE`（核实过的原主端 audience）。不能把专用游戏 audience 塞进论坛/云同步或全局身份校验。原经典榜、Game Platform、run、经济/奖励等开关和规则用隔离的既有测试环境；SDK 不伪造奖励。服务器尚未开放哪项功能就显示不可用。
- 受控 BFF 私下使用游戏专用 grant（含核验学号/原玩家标识）换取票据和游戏会话。不保存主客户端 access/refresh token。普通社团不会得到游戏 grant；浏览器拿到的是绑定在当前 BFF 会话和单款游戏的短期别名，不是 OCR bearer。

## 3. Web 服务

1. 读 README，用新检出构建。重复构建可指向新的 `PLAYGROUND_GAMES_DIST` 输出目录；构建脚本不会覆盖已有产物。正式环境不要用开发下载器或 dev server。
2. 同一构建机的打包产物包含 `website/open-platform` 代码、锁文件和选定的 `games-dist`；服务器运行 `npm ci --omit=dev`，用 HTTPS 反代到 `127.0.0.1:4310`（或受限容器端口）。**禁止由 CDN/静态站直接公开 /games、/api、/auth；不要缓存任何私有页或响应。** 不与其他产品共享 origin，不带主端 cookie 到此站。v1 只开一个 Node 实例。
3. `PUBLIC_URL`、`MINI_HBUT_OIDC_ISSUER`、`MINI_HBUT_CLIENT_ID`、`MINI_HBUT_CLIENT_SECRET`、`GAME_SERVICE_ORIGIN` 必填。用 HTTPS 和未经重定向的精确 origin；开启的游戏要与打包资源相同。反代对登录与上游限流；日志不记录回调/轮询查询串、Authorization、Set-Cookie 或正文。取消和过期不自动续签。
4. 回调严格为 `PUBLIC_URL/auth/callback`。启动：`node --env-file=.env playground/start.js`。不是部署到游乐场前端的环境变量；不要把 secret 加 `VITE_` 前缀。不要向第三方发布 npm 包或提供私有游戏密钥。

## 4. 道博接手后的一次实机验收

|步骤|通过线|
|---|---|
|电脑浏览器未装 App / 已有 Casdoor 浏览器会话|只见登录/下载。独立访问受保护游戏和钱包仍拒绝。点登录显示 Mini-HBUT 授权页；未批准时不进游戏。|
|电脑网页 + 手机扫码|手机看见正确应用名和共享字段；拒绝不登录；重新发起后由 A 明确批准，回到**原浏览器**。旧码过期不可再用。记录设备/系统、客户端版本和非敏感结果。|
|同一手机手机浏览器|“在本机打开 Mini-HBUT”进入本设备，确认后回到原浏览器页完成本次事务。iOS/Android 分别验证；未安装、取消、前后台切换不串号、不误报登录。不要以桌面扫码替代同机唤起验收。|
|主端推荐入口/应用中心|打开**同一**网页、无裸 token；外部链接仍人工批准。检查过期、换账号、退出、下架。原有另一入口可继续用。|
|同一权威账本|合成老账号 A 预置 100 与旧流水。老入口和 H5 均读到同一条流水、同一积分/榜单；适用测试规则奖励 +20，H5 完成一局后旧入口刷新为 120。同一局重放仍 120，仅一条新流水。若真实测试规则非 +20，记录官方回执 delta 并做同一笔核对，不改生产规则凑数。B 号看不到 A 的私有记录；普通社团凭证不能写游戏。|
|游戏回归|先测叠塔；启用合成湖工大前再测这一款。正式成绩和历史查询必须来自原 API；换设备不应把浏览器最近记录当作正式成绩。超时/离线只显示未确认，不补算。其他游戏逐款验后再迁。|
|旧入口回退|下架新入口、停用新 client、清除新站内存会话，原 App 的正式钱包/流水/排行榜仍完整。原设备本地棋盘仍使用原键。|

**不要放行**：学生标识出现在普通社团或网页、普通 SSO 能跳过 App、跨入口对账不符、取消仍完成登录、旧客户端丢正式记录。保留测试卡关闭、不动账本；撤销/轮换新应用密钥，并按游戏服务说明同时移除四个专用信任配置。短期已签票最长到当前有效期；紧急处理要停 BFF、清它的会话，不要声称只改目录即全局即时失效。不要删除原账户、应用或记录。

## FDL 插槽（社团 NAS）
参阅 [FDL 插槽实施与流程图](FDL-PLAYGROUND.md)。该清单使用提案中的专用校园批准类型，须由 FDL 管理员审核，而不是假称普通 SSO 或公开无需登录。使用单独 HTTPS origin、单实例、私有容器网络；无宿主机端口、无 NAS 共享文件夹挂载。身份服务与游戏 API 必须先验收。
