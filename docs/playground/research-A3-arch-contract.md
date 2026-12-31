# A3｜CDN、NAS BFF 与成绩契约核查

**范围与证据**（2026-12-27）：只读主仓 `4dfa0014da1d5db67c222c981c8d561e03d4d403`、OCR-services `30502310ec807a952f930a43234dafb848cab606`，以下「现状」均指这两个 git 快照，不代表线上版本。「建议」交 B1/B2/B4/D1 冻结；本单只交研究文件，未改应用、未连生产、未部署。结论：CDN 可托管公开文件，登录与总账必须留在 NAS；V2 新游戏能结算，**仅改 registry 两个 false 标志仍不能保证“不写经典榜”**。新游戏也没有现成独立分数榜可读。

## 1．部署边界与用户看到的链路

|位置|现状|交付边界|
|---|---|---|
|官网/CDN| `scripts/build_website_modules.mjs` 从 `website/modules-src` 发现模块，编译并检查 SDK 已内联，默认输出 `website/public/modules/{main,dev,latest}`；每模块有 `<ver>/site/<entry>`、`site/` 指针、bundle.zip、manifest.json，每通道 catalog.json。当前快照没有 `website/public/playground`。|新增静态 `/playground/` 面板、脚本、字体、图片与游戏，从受审目录清单构建。通过 manifest 的同源、锁定版本 open_url 加载 `/modules/<channel>/<id>/<version>/site/<entry>`，不要拼随机/用户 URL；也可打入同一静态发行目录，但务必保留原模块入口、相对资源基准。只有带版本/内容指纹的静态资源长缓存；目录、入口需重新验证。|
|NAS BFF| `playground/server.js` 默认需要本地 games-dist/每款 index.html；默认仅启用 hbut_stack，缺少已启用游戏产物则不能启动；`game-proxy.js:GAMES` 只登记叠塔、合成。旧版 `/games/:id` 先验 Cookie；页面 CSP 的 connect-src、frame-src 为 self。|提供 API-only 启动形态，不要求 NAS 挂载 12 份游戏资源，保留旧同源形态；仅暴露授权、兑换、业务代理、健康检查。CDN/NAS 分别配置 CSP；静态 HTML 可公开下载不等于可以匿名取得正式成绩/积分。|
|后端 / 身份| BFF 使用固定上游 origin 和逐条允许路由；NAS 持有游戏授权、真实票据、真实 gs 会话；既有玩家、局、账本、榜是真相源。|不建独立钱包，不信前端玩家身份、XP/coin、总分榜排名。CI 只打包、校验，发布与短时单副本/带共享存储的多副本切换由维护人另行确认。|

**白话流程**
```text
用户 → 官网 /playground/ → 顶层到 NAS 发起登录 → Mini-HBUT 明确同意
    ← 官网 #auth_ticket=… ← NAS 在自己的回调完成 OIDC/PKCE、保存真实授权
官网父页面 → NAS 一次性兑换 → wbs_ 只留本标签页内存
游戏画面 ←→ 受控宿主 ←→ NAS BFF ←→ 原成绩/积分服务
用户看到结算 ← 读后端回执和钱包 ← 同一局只结算一次
```

### 1.1 建议 BFF 契约：保留两条路，不碰生产配置

1. **原同源路原样保留。** `src/server.js` 已实现 `POST /auth/login`、精确同源 Origin、`GET /auth/callback`、`/auth/session`、`POST /auth/heartbeat`、`/auth/logout`。会话与事务 Cookie 为 HttpOnly、Secure（HTTPS）、SameSite=Lax、Path=/；上游 state/nonce/PKCE verifier 与 grant 留在服务端。Web 容器回调 200 返回 shell 的兼容分支保留。不要改成依赖第三方 Cookie，勿把 CDN 路径加到 PUBLIC_URL 或改 Casdoor redirect URI。
2. **CDN 顶层启动。** `GET <NAS>/auth/start?return_to=<encoded-absolute-url>`；独立于旧 POST 入口。按环境配置精确、规范化的固定目标（生产仅 `https://hbut.6661111.xyz/playground/`，测试才允许显式端口的本机 loopback），只接受无凭据、无 query/hash 的受准 URL；拒绝其它 scheme、端口、相似主机、任意子路径及重复参数。return_to 只在事务内保存；回调不再信浏览器重复提交的跳转目标。保留 OIDC 客户端原有 state、nonce、PKCE、issuer/audience 与显式 App 批准校验。浏览器从顶层访问 NAS 时才用 NAS 的一方事务 Cookie；跨站 POST 不带 Cookie。
3. **NAS 回 CDN。** 成功后恢复事务绑定的固定入口，302/303 带 `#auth_ticket=plt_…`，一次性、随机、短时 60–90 秒，绑定会话/允许的前端 origin 与登录事务；错误仅给可展示状态。回调/兑换响应 no-store、no-referrer，日志不记票据。CDN 读取后**在任何联网或第三方脚本前**清除 fragment（history.replaceState）；POST `<NAS>/api/web-session/exchange` JSON `{login_ticket}`，一次性原子消费（并发最多一方成功）。建议当标签页发起登录时，另用标签页内的随机短时 challenge/verifier 绑定兑换，避免兑换上错误账号；不存长期 credential。
4. **会话。** 成功只返 `wbs_` 不透明随机 Bearer、有效期/心跳元数据；服务端持有映射，不将任何 upstream token 暴露。父页面私有内存保存，刷新丢失允许安全重新授权，不放 localStorage/sessionStorage、URL、可读 Cookie、子 iframe、诊断信息。默认硬上限 8h、空闲 15m、心跳约 60s 只在可见或活动时，刷新/轮换不跨绝对上限；并发续期 single-flight，登出、过期、切号立即销毁会话与所有派生别名、丢弃过时异步回包。当前为进程 Map，重启会丢会话；短期单副本或引入带 TTL/原子消费/撤销的共享存储。不要声称页面刷新后仍无条件保持登录。
5. **CORS/CSRF。** CDN fetch `credentials:'omit'` + `Authorization: Bearer wbs_…`，对所有涉及 CDN 数据/写操作的路由逐一挂精确 Origin 白名单，中间件顺序 OPTIONS 在认证前，正确返 Vary: Origin、精确 ACAO、必要 methods/headers，含 Content-Type、Authorization、Idempotency-Key 及明确批准的别名头；无 credentials、无 `*`。缺失/错误 origin 或失效 bearer 不得回退 Cookie；原同源 Cookie 的变更动作仍要求 NAS 精确 Origin，两个模式不混淆。CDN CSP: connect-src 仅 NAS 与必要 self，frame-src 仅受审 CDN 模块；必要 App frame-ancestors 使用已有验证过的精确来源。保留协议头、No-Store、Retry-After，不缓存任何用户数据。
6. **两个凭证不要挤同一个 HTTP 头。** 现有 `game-proxy.js:getBearer` 将 Authorization 当作当前 campus.game.grants 的 **gs_ 游戏会话别名**，拿它直接替换成 wbs_ 会让 `/runs` 失效。建议 CDN 父到 NAS 用 Authorization=wbs_，额外约定 `X-Game-Session-Alias: gs_…`（或保持父会话内 launch-handle→gs_ 映射）；服务端再次确认别名属于此 wbs_、此游戏、有效期限，才换真正 gs_ 发给上游。不得把第二个 Authorization 盲透传。旧同源仍用 Cookie + 原 Authorization: gs_。仅允许固定 API、JSON 字段及适当体积限额，游戏/其他站点不得指定上游地址。
7. **本地双源验收**（B4/D1）：两个 localhost 不同 origin＋明确配置且无真实凭证；分别测成功、拒绝、同一票并发兑换仅一次、过期、非法 return_to、不同标签页、缺失/错误 Origin、OPTIONS、401 不循环、后台恢复、切号期间旧响应不回填；不带跨站 Cookie，旧 Cookie 链回归，单个 run 重试只记一次。不测试生产或真学生。

### 1.2 同一款游戏兼容 App 与网页版

- 现有 `MoreModuleHostView.vue` 将当前 iframe.contentWindow、白名单和 ticketOrigin 交给 `apps/client/src/utils/game_center/host_bridge.ts`；`_sdk/src/host-bridge.js` 匹配。协议版本 1 和命名空间 `mini-hbut:game-sdk:`：hello→welcome、request-ticket→ticket、mode。必须校验 source、origin、protocol_version、game_id、request_id；精确 targetOrigin，禁止通配，`null` 不发票。App 持有身份，短票经 welcome/取票；不对外开放 Tauri IPC、摄像头、剪贴板。宿主切帧/切号废弃未完成请求；App 票请求 single-flight、3s 冷却、最多 3 次，慢取票不阻塞本地 UI。
- `src/browser.js` 的 `mini-hbut:container:auth[-result]` 是网页登录授权桥，**不是**游戏 SDK 消息。保留服务端登录与 App 显式批准；官方页面切源后按精确 origin 注入容器能力，不把 Native bridge 发给游戏页面。
- 现有 Web `playground/public/app.js` 核验 active mount + 同源 + 游戏 id + 版本，支持 hello/request-ticket/mode，**没有转发 run 的 RPC**；`_sdk/src/game.js` 支持注入 `fetchImpl`，默认经 transport 直接 fetch。建议 B2/B4 对 CDN 宿主另外协商版本化、受控的请求/响应消息（如固定操作 session、create/start/finish/get run、读榜）；按 request_id、frame/session generation、active.game_id 关联，外层页面握 wbs_；游戏最多拿当前局授权别名，不拿 wbs_ 或真实凭证。SDK 无新能力的原 App 分支继续既有直连/签发方式。合成/2048 游戏页不得改：通过共享 SDK 构建兼容适配或宿主同源受控 relay 接入；不要假设仅改变 apiBase 就会转发请求。两种入口都要通过正式会话和钱包一致性测试。
- 同源的多个页面并非浏览器自动隔离的安全区：只允许版本锁定、受审官方游戏，父凭证不放 window 全局，限制父 RPC。若要接第三方不受信游戏应另 origin/沙箱设计；不能照搬本方案当安全隔离。保留 replay 安全的 run_id/Idempotency-Key，断线应提示“未确认”而非本地记账。

## 2．Registry 对照表（当前，不是期望稿）

来自 OCR `modules/game_platform/registry.py` 内存实际导出：原 12 项=11 active（含下架展示的大富翁）+1 disabled；目标 12 款里原有 10 款，另 2 款待注册。除五子棋外下表已登记项目均 active/ranked/season_eligible、允许兼容/镜像；score_max=1,000,000,000，schema_version=1。extra 都是 object、additionalProperties=false、无 required；I=integer、S=string、B=boolean。「映射」是**旧**结束值→V2，非 V2 上报随意枚举。

|order / 游戏|metric / 最大值 / 语义|extra 允许字段（大小写敏感）|旧结束值→V2|
|---|---|---|---|
|1 hecheng_hugongda|school_level / 9 / progress_index|source:S、is_mobile:B、from:S、runtime:S|cleared→cleared；failed→failed|
|2 jump_out_hbut|jump_count / 100000 / count|无|fall→lost|
|3 hbut_2048|max_tile / 131072 / value|maxTile:I≤131072|win→won；game_over→game_over|
|4 clumsy_bird_hbut|best_score_legacy / 100000 / historical_best|无|collision→collision|
|6 hbut_miner|level_index / 6 / progress_index|levelName:S、targetScore:I|won→won；lost→lost|
|7 hbut_memory_match|level_index / 3 / progress_index|mistakes:I、levelIndex:I、combo:I|won→won；lost→lost|
|8 hbut_gomoku|无；ranked/season/legacy/mirror 全 false|无|无（对战专区，不走个人得分 finish）|
|9 hbut_stack|layers / 100000 / count|perfectCount:I、perfectCombo:I|lost→lost|
|10 hbut_parking|cleared_levels / 6 / count|clearedLevels:I、totalSteps:I、levelIndex:I|won→cleared|
|11 hbut_match3|score_only / 0 / none|movesLeft:I、chainPeak:I、moveLimit:I|lost→lost|
|待增 #12 hbut_campus_dash|**未注册**；建议 distance_m / 1000000 / value，非负整数米|未定义；初版可 {}，字段冻结后再填|未定义；拟 collision / cleared / abandoned|
|待增 #13 hbut_fox_trap|**未注册**；建议 cleared_stages / 配置关卡数 / count（是完成关数不是当前关下标）|未定义；初版可 {}，字段冻结后再填|未定义；拟 won / lost / abandoned|

- 保留原 order/历史。#5 hbut_monopoly 保持 active 但从面板排除；同 order 的 hugongda_escape 既有 disabled，一律不发票/不上架。新两款建议 `active, ranked=true, season_eligible=true, classic_mirror=false, legacy_compatible=false, economy_enabled=true`（只是登记，不自动启用经济总开关）；同步后端、主仓文档/module.json、SDK registry 和 App 相关合约。现有 `registry_summary` 基线 12/11，新两项后为 14/13，**不是面板应展示 14 款**。B1 定案值覆盖本表提案。
- V2 result 要求 schema_version=1、score、metric={name,value}、moves、ended_reason；只接受 `won,lost,cleared,failed,timeout,abandoned,draw,collision,game_over,restart,unknown`。旧 adapter 先归一化；游戏内“退出”不直接传 quit。SDK/服务端禁止擅填 runner metadata、奖励、其他 extra。全局整数/结构外、metric 名不符、额外字段错类型等走 `400 SCHEMA_INVALID`；值未越全局硬上限但高于**每款** metric.max 会进入 T5 `QUARANTINED`，不等同于结构错误，也不应悄悄 clamp 造记录。
- 记忆牌现只有 0..3，矿工 0..6，为 zero-based；两者旧 max_level=metric+1。挪车是已通关数；消消乐 metric 必须是 0（旧 max_level 恒 1，成绩在 score），纸飞机 best_score_legacy 不是当局距离。需要新增关卡或指标先做三方契约与两端边界测试，保持历史可比性。

## 3．V2 跑局实测、旧榜写入缺口、积分口径

**本地可重复探针**：下方 Python 在 OCR 研究 worktree 根用 `python -B -` 执行；用库内 TestClient 的临时公开测试身份＋FakeGamePlatformRepository，仅在进程内添加 probe 类型，FakeDB 捕获真实 run/settlement repository 执行的 SQL，投影 spy 仅计次数。**无网络、无数据库、未声称 PG 真库 E2E**。仓库快照结果：

```text
tickets=200 sessions=200 create=200 start=200 finish=200; run: SETTLED ; run inserts 1 settlement inserts 1 legacy enqueue attempts 1
```

- `registry.require_active` 只按 status 拒绝 disabled/不认识 (404)、legacy_only (409)。`routes_runs` 检查 run_v2_enabled、身份/游戏绑定、结果；`runs.py/decisions.py` T1 登记、T3 终结、T4 幂等结算、T5 隔离，都不要求 legacy_compatible/classic_mirror。**两个 false 的 active 新游戏确可走完整 V2 生命周期；并不意味着不会写旧表。** 当前 `routes_runs._maybe_project_to_legacy` 只看全局双写开关、SETTLED（正常先结算再投影）；`legacy_dualwrite.build_projection_payload` 没有按 registry 拦 V2→旧。反方向 `legacy_mirror` 才看 classic_mirror。上面捕获 1 次入队尝试，不声称真的写入旧库。B1/D1 优先在正向入队前按 registry 规则跳过；验证 false→0、旧游戏 true→1、关闭开关→0，并在临时数据库确认旧表/outbox 零行、V2 重试一份结算，别全局关闭旧游戏。
- 原 BFF classic 榜读取 `/api/game-rank/leaderboard`（school/class/class_total），班级仅从已认证服务端 profile 推导；OCR `leaderboard_routes.py` 当前支持 global_xp 总经验榜，不是每款按分数的榜。**新游戏禁旧榜镜像后，需要真正的纯 V2 按游戏读榜**：从可信已结算局按 game_id/season/scope 分组，稳定排序/并列处理、最小化玩家展示、区分自己/班级/全校；交 B1/D1 共管实现或显式报告缺能力/暂不显示。不可把 XP 榜或空旧榜冒作新游戏成绩；五子棋独立专页人机/朋友房，只有战绩而无个人分榜。
- `economy.py/rewards.py/runs.py/settlement.py`：后端按已结算可信局从规则算奖励并按 run_id 幂等，**score/时长本身不直接进入当前 XP/coin 公式**，不要宣传高分直接多得币。默认基数 XP10、当日首局额外 +20、coin5；乘该游戏倍率取整，币只给玩家跨游戏当日前 5 局。每游戏日 XP200/coin50/局数20，全局日 XP600/coin150，UTC+8；限额可配置，局数 cap 标记不等于拒绝结算。实际发放还需 economy 总开关 + verified_reward 子开关；registry 的 economy_enabled 不能取代灰度开关。UI 读取钱包 today/daily_caps 及 settlement，未发放或关闭不展示“到账”。
- `daily_tasks.py`：UTC+8 结算统计、排除 legacy，重复 finish 不重复计数。默认完成 1 局 (5XP/2 币)、3 局 (10/5)、3 种游戏 (15/8)；任务奖励可配置、可独立限额。不要自己计入“开局”或 mock 奖励；日报读接口在开关生效时**可能补发奖励写账本**，不拿生产 `GET /me/daily-tasks` 当作无副作用冒烟。

**本单回归**（后端工作树）：`python -m pytest -p no:cacheprovider -q tests/test_game_platform_registry.py tests/test_game_platform_finish_cases.py tests/test_game_platform_mirror_runs.py tests/test_game_platform_legacy_mirror.py tests/test_game_platform_economy.py tests/test_game_platform_daily_tasks.py` → **149 passed, 4 warnings**（FastAPI 生命周期 deprecation）。A3 是调研，未改游戏、无游玩轮次/视口截图；这些是 C*/D1 交付项。部署前还需 B1 的真实隔离 PG 和 B4 的双源浏览器互验。

<details><summary>离线探针完整代码（仅适用于上方 OCR 快照；修复后预期投影计数应改为零）</summary>

```python
import os,sys,logging
from dataclasses import replace
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
sys.path.insert(0,"tests")
import test_game_platform_routes as http
import test_game_platform_mirror_runs as runs
from modules.game_platform import registry as rg
from test_game_platform_support import F_INSERT_RUN,F_SELECT_RUN,F_INSERT_SETTLEMENT,F_FINISH_RUN,F_MARK_RUN_SETTLED
gid="hbut_probe_a3"
rg.GAME_REGISTRY[gid]=replace(rg.get_game("hbut_stack"),game_id=gid,classic_mirror=False,legacy_compatible=False)
key,auth=http._build_test_authenticator()
client,state,mem=http._make_client(authenticator=auth)
state.config=replace(state.config,run_v2_enabled=True,legacy_dual_write_enabled=True)
db,repo=runs._repo()
for name in ("runs","open_run","finish_and_settle","get_run_for_player","players"):
    setattr(mem,name,getattr(repo,name))
projected=[]
class Spy:
    async def enqueue_and_project(self,payload):
        projected.append(payload.game_id)
        return SimpleNamespace(status="captured",run_id=payload.run_id,reason="",error="")
state._dualwrite=Spy()
def ok(response):
    assert response.status_code==200, (response.status_code,response.json().get("error"))
    j=response.json(); assert j.get("success") is not False,j.get("reason")
    return j
ticket=ok(http._issue_ticket(client,http.make_access_token(key),game_id=gid))["ticket"]
s=ok(http._exchange(client,ticket,game_id=gid))
h=http._auth(s["session_token"])
player=next(iter(mem.sessions_by_id.values()))["player_id"]
rid="test_a3_run_0011"
common={"game_id":gid,"session_id":s["session_id"],"client_version":"1.5.1","run_id":rid}
row=dict(run_id=rid,player_id=player,game_id=gid,session_id=s["session_id"],trust_level="verified_session",started_at_server=datetime.now(timezone.utc)-timedelta(seconds=4),status="CREATED")
db.on(F_SELECT_RUN,rows=[row])
ok(client.post(http.BASE+"/runs",json=common,headers=h))
ok(client.post(http.BASE+"/runs/"+rid+"/start",json={},headers=h))
db.on(F_FINISH_RUN,rowcount=1)
db.on_sequence(F_SELECT_RUN,[(1,[dict(row,status="STARTED")]),(1,[dict(row,status="SETTLED")])])
result={"schema_version":1,"score":12,"metric":{"name":"layers","value":2},"moves":2,"ended_reason":"lost","extra":{}}
fin=ok(client.post(http.BASE+"/runs/"+rid+"/finish",json={**common,"duration_ms":3000,"result":result},headers=h))
assert fin["run"]["status"]=="SETTLED",fin["run"]["status"]
assert db.count(F_INSERT_RUN)==1 and db.count(F_INSERT_SETTLEMENT)==1
assert projected==[gid],projected
print("tickets=200 sessions=200 create=200 start=200 finish=200; run:",fin["run"]["status"],"; run inserts",db.count(F_INSERT_RUN),"settlement inserts",db.count(F_INSERT_SETTLEMENT),"legacy enqueue attempts",len(projected))
```

</details>
