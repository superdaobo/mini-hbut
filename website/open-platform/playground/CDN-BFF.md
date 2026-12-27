# NAS BFF：官网大厅模式（B4）

**没有部署生产。** 部署前由维护者验证两个独立 origin 与真实设备；旧版 NAS 静态面板仍使用默认 Docker 构建目标，勿用不带本地游戏的镜像直接替换仍依赖 `/games/` 的实例。

| 配置 | 用途 |
|---|---|
| `PLAYGROUND_API_ONLY=1` | 只提供接口、授权与健康检查。默认启用 12 款官方项目，无需 games-dist、无需构建游戏。对应 Dockerfile 的 `--target api-only`。|
| `PLAYGROUND_ENABLED_GAMES` | 可显式缩小开放清单，逗号分隔。不设置时，API-only 为 12 款；旧静态模式按原默认开放叠塔，旧镜像默认开放叠塔、合成。|
| `PLAYGROUND_LOCAL_GAMES` | 混合模式可只挂载实际已构建的本地游戏；没有修改旧 Cookie 客户端的路径。|
| `PLAYGROUND_CDN_ENTRIES` | 可选、由管理员审核后给出的 JSON 对象，键为游戏 ID、值为官网固定版本 `/modules/<channel>/<id>/<version>/site/<entry>.html` 的完整 URL。缺失时由官网下载版本清单，不能从请求参数拼 URL。|
| `MINI_HBUT_DEV_LOOPBACK=1` + `PLAYGROUND_CDN_DEV_ORIGIN=http://127.0.0.1:<port>` | 仅本地双源联调；指定一个完整 origin，无尾斜杠，只匹配同协议、主机和端口。生产不要配置。|

1. 官网父页顶层跳 `/auth/start?return_to=...`。生产唯一返回地址为 `https://hbut.6661111.xyz/playground/`，通过既有 OIDC、PKCE 与 Mini-HBUT 显式批准后才签发 60 秒的一次性 `plt_`。日志不得记录 Location、回调参数或任何 Authorization/header/body 凭据。
2. 父页先把 hash 读到内存并立即 `history.replaceState` 清除，以 `credentials:'omit'` 交换 `wbs_`；仅内存保存。对前台真实输入按建议间隔单飞心跳、原子替换新令牌；禁止后台定时保活。无活动最多 15 分钟、绝对最多 8 小时；不能续签上游时不超过当前 grant。单进程存储，重启需重新授权；多副本需共享原子 TTL/撤销存储。
3. 官网父页自身的 Authorization 只承载 `wbs_`；局调用另带 `X-Game-Session-Alias`。BFF 校验工作账户、游戏及局，再换固定上游令牌。不授予跨域 Cookie，不支持来自其它 origin 的请求。原同源路径仍为 Cookie + `Bearer gs_<alias>`。
4. 新两款只读 V2 `verified` 成绩榜（不查旧成绩榜，`board=classic` 也映射为 `verified`；`/legacy-leaderboard` 仍返回 `501 SCORE_BOARD_UNAVAILABLE`），五子棋不计分、不挂个人榜（`409 GAME_NOT_RANKED`）。全站总经验不是个人游戏成绩。部署前再按 D1 双源端到端、真实 V2 结算和旧入口回归验收。

新游戏还受服务端双写隔离保护：签发开局票据和转发结算前，BFF 均从固定 OCR 上游重新读取 `/meta`。只接受 `success=true` 且 `features.legacy_dual_write=false`，或将来由实际已实现按游戏过滤的 OCR 明确上报 `capabilities.classic_projection_filtered_by_game=true`。其他状态均返回 `503 CLASSIC_PROJECTION_UNCONFIRMED`，不向上游写入。当前 OCR 分支尚未提供后一个能力，不能把关闭全部旧榜双写当作通用上线步骤；应先修 OCR 前置入队过滤，并在双写开启及 PostgreSQL 条件下回归旧游戏投影与新游戏无投影。此 Web 防线不能替代其他接入方或 OCR 内部的权威校验。

本地自测：在 `website/open-platform` 下运行 `npm ci --no-audit --no-fund`、`npm run check`、`node --test --test-timeout=55000 --test-concurrency=4 tests/*.test.js`。新契约夹具 `tests/cdn-session.test.js` 使用本机两个 HTTP origin、模拟身份/账本和真实无头 Chrome；完全不连接生产数据库或 NAS。
