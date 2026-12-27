# CDN 大厅发布与接线自查

官网的 `/playground/` 是独立的静态目录；官网首页和 `/app-demo` 不 import 这里的代码。12 张海报和横幅均为本项目原创矢量图。首页可浏览；只有 Mini-HBUT 正式授权、服务端返回成绩和签收回执后，才显示对应的个人成绩。五子棋不进个人榜。新游戏没有官方 V2 个人分数榜时明确显示不可用，不拿经验榜或旧榜代替。

## 两个发布面

* 官网以现有 `sync-website.yml` 静态构建携带 `website-next/public/playground/`；原有 `website-modules.yml` 构建已审核模块，产生 `/modules/main/<id>/manifest.json`、版本 manifest、site 与 bundle。不要把现场截图、应用密钥或 token 放到这两个静态目录。
* NAS 只部署 API/BFF 时保留 `/auth`、`/api` 和健康接口。B4 的独立 API-only 容器可以运行；浏览器顶层页面默认 302 到官网，已审核的游戏路由和非敏感展示参数可保留。临时关闭兼容跳转用 `PLAYGROUND_CDN_REDIRECT=0`，恢复用 `1`。这份说明不执行任何生产发布。
* 审核时核对 `config.mjs` 的 NAS HTTPS origin 和公钥列表。大厅验证正式发布脚本的 15 个签名字段、发布序号、游戏 ID、栏位和固定官网路径。没有可信签名、未上架或路径不符时不启动游戏。不要把测试签名或查询参数用于生产配置信任。

## 一次授权如何带进游戏

1. 大厅跳 NAS `/auth/start?return_to=…`。用户在 Mini-HBUT 确认后，跳回大厅的 `#auth_ticket=…`；第一个内联脚本先抹掉 hash，再动态加载代码并向 NAS exchange。
2. `wbs_` 只存在父页面内存；父页面跨域请求 NAS 始终 `credentials: omit`。服务端换票、轮换和空闲/绝对期限是权威。退出、过期、切换账号会撤下游戏并中止旧请求。刷新后重新授权，不从浏览器存储恢复。
3. 孩子页仅加载经审核且通过签名的第一方同源模块；**同源 iframe 不是第三方代码隔离边界**，不得解除签名审核或把第三方页塞进来。协议明确检查 origin、source、游戏 ID、协议版本及当前 run，支持的操作按白名单转发；子游戏不通过消息、URL、存储或 API 正文获得父页面的 Bearer。
4. D1 已完成构建接线：共享 SDK 在自己的源码指纹中内联同一适配器（两个副本由回归测试逐字节校验）。所有经官网发布的计分游戏都把 `child-rpc.mjs` 的 `createParentRpcFetch({gameId, hostOrigin, negotiated, windowRef})` 作为共享 SDK 的 `fetchImpl`，并在 SDK 销毁时 `.dispose()`。仅在此处签出的 `host_transport=parent_rpc_v1`、父子同源且正式协商 `welcome.capabilities.parent_rpc_v1` 后发送，失败关闭，不退回直连。旧原生/原域宿主逻辑不改；必须检查并打包包括原样保留的合成、2048 在内的产物，而不是只改 API base。构建完成后再按官方流程签名。游戏已确认退出可发 `mini-hbut:game-sdk:exit`（来源、协议和游戏身份同上）。若产品需运行不受信任的第三方代码，应另行设计隔离域，不复用此第一方宿主。

## 可重复的本地验收

* 在 `website/open-platform` 安装锁定依赖后运行 `node --test --test-timeout=55000 --test-concurrency=4 tests/*.test.js`。如在隔离 worktree 复用已有依赖，可用 `FOX_LOBBY_DEPS` 指向已安装依赖的 open-platform 目录并加 `--import ./tests/lobby-deps.mjs`。测试中的临时签名、账户、账本和授权服务均是本地夹具。
* `FOX_LOBBY_EVIDENCE` 可指定截图目录。headless Chrome 跑真实授权交互、官方 SDK 的埋单/开始/结束/读回、重试单笔入账、排行榜、退出/刷新。截图覆盖 320、375、390、412、768、1280 六种宽度，不随 Git 提交。
* 照官网 CI 从当前源码执行 `sync-app-demo.mjs`、`optimize-static-assets.mjs`、Next 静态 build 后，在 `website-next` 运行 `node scripts/check-arcade-export.mjs dist public/app-demo/index.html` 与 `node scripts/check-website-budget.mjs --dist dist`。第一个命令逐文件对照导出 SHA-256，还检查官网与演示没有为大厅多请求启动资源；第二个是已有整站硬预算，单独报告。
