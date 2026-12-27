# CDN 大厅 ↔ NAS BFF v1 冻结契约
B2 的接口定义，非上线声明。B4 负责 NAS，C11 负责静态父页面，B1 负责共享 SDK/registry，D1 对齐子页的受控传输并用双源本地 E2E 验证。现有协议根据 A3 两仓快照 `4dfa0014d` / `30502310e`；本文明确区分旧同源与新增 CDN 行为。

## 路由与发布物
|位置|路径|说明|
|---|---|---|
|官网 `https://hbut.6661111.xyz`|GET /playground/|大厅静态 index；普通文件无用户私有内容。目录/配置/HTML 可再验证；指纹/版本锁定资源可长缓存。|
|官网|GET /modules/<channel>/<game_id>/<version>/site/<entry>|从受审官方 catalog/manifest 读取固定版本的同源入口，校验清单、协议和主机；相对素材跟版本走。没有可加载版本应显示不可用，不打开用户提供的 URL。|
|NAS|GET /health、GET /auth/start、GET /auth/callback|CDN 初始授权在顶层完成。旧 POST /auth/login、GET /auth/session、POST /auth/heartbeat、POST /auth/logout 和容器批准流程保留。|
|NAS|POST /api/web-session/exchange、/api/web-session/heartbeat、/api/web-session/logout|CDN 专用：一次性票据兑换、续期轮换、销毁。逐端点限速、响应 no-store；不发送跨域 Cookie。|
|NAS|/api/game-platform/v1/*|业务白名单如下；生产上游固定服务端配置，浏览器绝不能指定上游地址。API-only 模式无需依赖 games-dist；原 NAS /games/:id 兼容模式可继续存在。|

官网展示白名单是 `hecheng_hugongda,hbut_2048,hbut_stack,jump_out_hbut,clumsy_bird_hbut,hbut_match3,hbut_miner,hbut_parking,hbut_memory_match,hbut_gomoku,hbut_campus_dash,hbut_fox_trap`。目录不含 hugongda_escape 或 hbut_monopoly，不调旧数据。五子棋在好友/人机专区，无个人榜、无刷分 finish。没有有效授权时显示明确“去 Mini-HBUT 扫码/批准”，不伪造已登录、奖励或榜单。

## 建立、轮换与销毁会话
1. 顶层浏览器 GET `<BFF>/auth/start?return_to=<encoded>`。生产 return_to **唯有** `https://hbut.6661111.xyz/playground/`，逐整 URL 比较，禁用户名密码、参数、hash、非标准端口和任意其它路径；本地开发**仅显式配置**精确 loopback origin（localhost/127.0.0.1、含端口）下的 /playground/。拒绝重复参数和异常输入，400 `INVALID_RETURN_TO`，不得执行跳转。事务所绑定的 return_to 在回调端不能覆盖。继续现有 OIDC/PKCE、state/nonce、audience、发行方和 App 明确同意检查，保留原顶层 SameSite=Lax / HttpOnly / Secure 会话。游戏、CDN、SDK 不接触 OIDC、campus grant 和真实游戏票据。
2. 成功回调只把 `#auth_ticket=plt_…` 放到受准 return_to；NAS 302/303，Cache-Control:no-store，Referrer-Policy:no-referrer，日志不记录 Location 内的票。plt_ 为 CSPRNG 生成一次性不透明值，TTL **60s**，绑定已批准 NAS 会话和目标 origin。引入页恢复时同一代授权已作废则交互重新登录；拒绝/取消只返非敏感状态，不能降为 Guest 写入。CDN 在任何请求/遥测/第三方脚本前复制 ticket 到内存并 history.replaceState 清除 hash。
3. CDN `fetch(NAS+'/api/web-session/exchange',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({login_ticket})})`。无 Authorization。成功 200 JSON `{token_type:"Bearer",access_token:"wbs_…",expires_at:"<absolute ISO8601 UTC>",idle_expires_at:"<ISO>",heartbeat_after_s:60}`；失败 `400 INVALID_LOGIN_TICKET`（不存在/到期/已消费均同样），或 `403 ORIGIN_NOT_ALLOWED`。绑定 origin，原子消费，票不可并发重放；兑换成功后立即丢弃本地票、BFF 不落日志。授权发起页面额外可做同标签页短时事务绑定（sessionStorage 只允许无认证能力的单次随机发起标记、回调后删除），不得把 web bearer、真实票据或业务会话写入 storage。
4. `wbs_` 是随机不透明的父页面会话句柄，**仅父模块闭包中的内存**；不能进 URL、window、iframe、日志、DOM、localStorage、sessionStorage、IndexedDB 或跨站 Cookie。硬上限 ≤8h 且不超过 NAS 上游授权寿命，空闲 ≤15m。前台有效交互后 POST /api/web-session/heartbeat（ bearer、空 JSON），200 与 exchange 相同结构，客户端 single-flight 替换已轮换 token；轮换不改变绝对截止，不延长用户无动作的空闲期。读/写业务检查期限；销毁旧会话应清理全部派生 alias。失效返回 401 `WEB_SESSION_EXPIRED`，父清空内存、取消游戏，提示一次重新批准，不无限刷新。登出 POST /api/web-session/logout 返回 204；刷新丢内存后走顶层重新批准/续期，不保证无感。所有会话/续期回包关联当前用户世代，旧世代一律丢弃，防切号误显示 A 的钱包。进程内存储的单进程约束须记录；多副本只有在使用共享原子 TTL/撤销存储后再启用。

## HTTP 双认证模型
- **CDN** 所有受保护业务使用 `credentials:'omit'`、精确 Origin 及 `Authorization: Bearer wbs_…`。只有 run 相关请求外加 `X-Game-Session-Alias: gs_…`。NAS 在当前 web 会话的 grants 内解析该局 **代理别名**，同时校验归属、game_id、到期及 run/会话绑定；然后仅由 NAS 给固定上游设置真正 Authorization。不得将消费者输入 Authorization/URL 无条件透传。launch 的 gpt_、session 的 gs_ 到前端皆为稀疏映射表的**本地别名**，不是 NAS 上游原 token；即使 SDK 兼容层拿到别名也不能绕开 web 会话。失效局别名 401 GAME_SESSION_EXPIRED，不清除整个有效 web 授权。
- **原同源**业务保留 NAS Cookie ＋原 `Authorization: Bearer gs_<alias>`（有局端点）与同源 CSRF 规则。没有 wbs 的 CDN 请求绝不回退读取 Cookie；已声明的错误 wbs_、错误 Origin 要拒绝，严禁混成“Cookie 或任意 bearer 满足其一”。原 NAS 账本读原状。
- 跨源业务预检 OPTIONS 先于鉴权，允许来源须逐 origin 匹配（含 scheme、端口，生产仅官网），返回具体 Access-Control-Allow-Origin、Vary: Origin、Allow-Methods: GET, POST, OPTIONS 和所需 Allow-Headers: Content-Type, Authorization, Idempotency-Key, X-Game-Session-Alias, X-Game-Platform-Protocol, X-Request-Id；暴露 Retry-After/X-Request-Id 供回退。不得 `*`、子串判断或 Allow-Credentials。未允许、null 或缺少 Origin 的 CDN 操作返回 403，无 ACAO；旧同源 GET 须能按旧规则工作。所有私有数据 no-store；不上 service worker 缓存。CDN CSP 限 connect-src 自身与配置的一个 NAS、frame-src 受审来源；NAS frame-ancestors 按已有可信容器配置，绝不普遍放行。有限 JSON body、每会话限流、凭证与个人信息递归脱敏。

### 业务清单（相对 /api/game-platform/v1）
|父动作|HTTP|语义与返回|
|---|---|---|
|catalog/meta|GET /catalog、GET /meta|12 款展示分类；平台能力和经济开关，不把配置当用户实绩。|
|wallet/ledger/tasks/context|GET /me/wallet、/me/wallet/ledger、/me/daily-tasks、/me/play-context|仅本人脱敏钱包、流水、日任务和脱敏上下文；上游不可用→提示重试，不填 0。|
|launch|POST /launch/:gameId|仅见于白名单且允许该模式；获 `{ticket:gpt_<alias>,expires_at}`（非真实票，和 parent 世代/gameId 绑定）。|
|session|POST /sessions|既有 `{protocol_version:1,game_id,ticket:<launch alias>}`＋Idempotency-Key；返回现有 session_id、session_token=gs_ **别名**、expires_at。|
|run.create/start/finish/get|POST /runs、POST /runs/:runId/start、POST /runs/:runId/finish、GET /runs/:runId|入参沿用 protocol-v1.md，每个变更固定各自 Idempotency-Key；同一次 finish 超时重试复用原 key/run_id；只显示回执确认的钱包奖励。提交后若无回执，显示“待确认”并查询原 run，不再创建新局补分。|
|leaderboard|GET /leaderboards|旧游戏真实分榜 `board=classic&game_id=…&scope=school|class`，旧兼容接口 /legacy-leaderboard 限旧游戏。经验总榜只用 `board=global_xp` 并标“总经验”，不得伪作某游戏个人分榜。新两款 classic_mirror=false，如果当前后端没有独立 V2 成绩榜，应以明确不可用处理（CDN 宿主 501 SCORE_BOARD_UNAVAILABLE 或读 capability 后直接显示“本游戏成绩榜暂未开放”），不查经典榜、不投影、不把空数组伪造为正常榜；五子棋只展示对局。|

## 父子受控消息桥（v1）
1. 继续既有同名 `mini-hbut:game-sdk:hello → welcome`、`request-ticket → ticket`、`mode`。共同字段 `{type,protocol_version:1,game_id,request_id}`；当前 frame.contentWindow、精确受准 `event.origin`、活动 game_id、版本、未完成 request_id（非空 ≤128）与当前 generation 全部绑定。发送 targetOrigin 必须是精确值，不用 '*'/null/referrer 猜测。App 的现有票据/直连能力和 `mini-hbut:container:auth[-result]` 原生批准机制保持原样，后者不是游戏消息。
2. CDN 父在 welcome 增加 `capabilities.parent_rpc_v1:true`；两端协商成功才启用，子以 SDK 注入的 fetchImpl/已打包适配层转换为**限定动作**，不发送任意 URL。B1/B4/C11 与 D1 要确保共享 SDK 适配被打入每个 CDN 产物（含不改页的两款），不假定改 apiBase 就会经父转发。不支持父桥时 CDN 的正式游玩标记不可用，不直接向原生产 API 记分；旧 App/旧同源兼容路线不误开启。
3. 冻结请求 `{type:"mini-hbut:game-sdk:rpc",protocol_version:1,game_id,request_id,op,input}`；返回 `{type:"mini-hbut:game-sdk:rpc-result",protocol_version:1,game_id,request_id,ok,status,data?,error?:{code,retryable}}`。操作枚举与白名单：`meta,launch,session,run.create,run.start,run.finish,run.get,leaderboard`，其余拒绝。input 是纯 JSON 小对象：session 和 run 变更用 `{body,idempotency_key,run_id?}`、run.get 只允许 run_id、leaderboard 只允许 board/scope/limit；game_id 以当前 mount 为准，run_id 必须属于该 mount。服务端和父都有体积/频率/超时与错误处理。父从当前 mount 内存取局 alias/wbs_ 拼装受准请求；不给子 wbs_、学生数据或真正凭证，脱敏结果可含 SDK 兼容别名。打开另一局、退出、切号即使同源也取消所有旧请求和迟到回包；禁止重复 request_id 将两个 run 关联。宿主“返回”只发给活动子页，先暂停确认再退出。非受审第三方游戏需单独 origin/sandbox，不能把“同源”当隔离。
4. HTTP 与 RPC 重试：只做有界退避并尊重 Retry-After；401 不盲重试、403 不自动放行、429/短暂 5xx 可提示稍后；状态恢复须看 run/结算而非仅本地 score。失败仅给有限 code/message，不返回原有 grant/真实 ticket/敏感 profile。没有授权也不能经“分享链接”进入已授权局。

## 接收门槛（不能用 mock 结算冒充生产）
B4 单测：允许/拒绝 return_to、已批准 callback、60s 超时、并发兑换同票仅 1 次、Origin 反例、Bearer 跨源钱包、旧 Cookie 同源回归、凭证隔离。D1 在两个不同 loopback origin 的真实无头 Chrome 做授权夹具、游戏桥、切号时老回包不改新账户、票据并发、刷新和登出、run 重试同一回执/无重复账本；无 live 学号或 NAS 写入。核实至少一款新游戏 V2 settlement 正常且**零经典榜投影**，一款旧游戏仍投影；纯 V2 单游戏榜若未实现须在报告单列。旧体验入口不因官网离线而替换历史成绩。所有界面/测试声明须附实际版本和证据，部署由 Kettu 决定。
