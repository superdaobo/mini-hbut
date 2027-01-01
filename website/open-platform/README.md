# Mini-HBUT 校园 SDK 2.0.0-rc.1

当前为本地候选版。先看 [浏览器 JS 和 TypeScript](./examples/browser/README.md) 与 [Node 服务端](./examples/node/README.md)。普通应用用相同版本的客户端和服务端。只在用户主动同意的范围内读取资料，报名等业务须单独确认。

## 旧版接入参考

新接入的普通应用请看 [Node 常驻服务与云函数模板](./examples/node/README.md)，使用 `createNodeAuth`、共享存储和实时复核。下文介绍旧版 `createCampusAuth`。

**谁来适配什么？** Mini-HBUT 平台只做一次校园核验、设备批准、应用专属编号和身份隔离。接入方只需自己的 HTTPS 域名、一个独立机密客户端和一个小后端，负责本地会话及报名等业务。无需建立含手机号的统一个人中心，无需对接教务。这个包不授予网页 Rust/Tauri 权限，也不是旧的小游戏 SDK。代码提交于 [Epic #1527](https://github.com/superdaobo/mini-hbut/issues/1527)。

## 安装和最小接入

Node >=22.15，推荐使用通过本项目验收的 Node 24。仓库中的初版未发布 npm Registry。工程内从 `website/open-platform` 执行：

```sh
npm ci
npm test
npm pack
# 在另一个接入工程中，替换为你刚生成的真实路径
npm install /path/to/mini-hbut-campus-sdk-0.1.0.tgz express
```

服务端 ESM 示例（本地 HTTPS 反代只把这个专用站点转发到服务端口，勿把 publicUrl 从请求 Host 推导）：

```js
import express from 'express'
import {fileURLToPath} from 'node:url'
import {createCampusAuth} from '@mini-hbut/campus-sdk/server'
const app = express()
const auth = await createCampusAuth({
  issuer:process.env.MINI_HBUT_OIDC_ISSUER,
  publicUrl:process.env.PUBLIC_URL,
  clientId:process.env.MINI_HBUT_CLIENT_ID,
  clientSecret:process.env.MINI_HBUT_CLIENT_SECRET
})
app.use('/auth',auth.router)
app.get('/campus.js', (_req,res)=>res.sendFile(fileURLToPath(import.meta.resolve('@mini-hbut/campus-sdk/browser'))))
app.get('/my-registration',auth.requireSession,(req,res)=>{
  // 正式应用按 req.campus.open_id 查自己的数据库。不要序列化整个 req.campus。
  res.set('Cache-Control','no-store').json({open_id:req.campus.open_id})
})
app.listen(4311,'127.0.0.1')
```

网页只调用本站。把下列代码放在同源 HTML 的 `<script type="module">` 或单独 JS 模块：

```js
import {createMiniHbutClient} from '/campus.js'
const sdk=createMiniHbutClient()
const s=await sdk.getSession()            // { authenticated:false } 或下表的最小会话
document.querySelector('#login').onclick=()=>sdk.login() // 启动时不会自行假定已登录
document.querySelector('#logout').onclick=()=>sdk.logout()
```

完整可运行的非游戏示例是 [examples/club](examples/club)：为它单独配置 `approval_mode:"app"`、独立回调和域名，设置本进程的四项环境变量后 `npm run example:club`。按钮提交后必须收到**社团自己的回执**才算报名；相同学生重复请求得到原回执。示例回执只在内存中，重启会清空；正式报名用业务数据库和唯一键，不能直接照搬内存存储。

|接口|用途与边界|
|---|---|
|POST /auth/login|同源发起，返回授权页地址。后端保管 state/nonce/PKCE 事务，浏览器只有临时 HttpOnly 句柄。|
|GET /auth/callback|登记的精确回调，一次性交换；验证 RS256、issuer、audience、时间、nonce、强制 App 批准和 pairwise subject。取消/失败返回 `/?auth=denied` 或 `/?auth=failed`。|
|GET /auth/session|返回 `authenticated`、`open_id`、`verification.{status,verified_at,approved_at}`、`session_expires_at`。verified 是“校务账号于该时核验”，不是当前在读资格。未批准、过期或重启返回未登录。|
|POST /auth/logout|同源销毁本应用会话与在办事务。不会删除原游戏账本，也不等于全站所有 App 即刻退出。|
|auth.requireSession / auth.requireOrigin|需身份读取用前者；自有业务写入两个都用，仍需接入方自行校验资源权限、输入、业务幂等。|

**旧版会话**使用单进程有界内存，默认空闲 15 分钟、最长 8 小时，重启后失效。登录事务的期限为 5 分钟。原始令牌不写浏览器。此入口不可直接扩为多副本。HTTPS 为默认，显式开发例外仅限 localhost 回环。

## 湖工游乐场

[部署与一次走查](DEPLOYMENT.md) · [验收说明](VERIFICATION.md)

```sh
cd website/open-platform
npm ci
npm run build:games -- hbut_stack hecheng_hugongda
# 按 .env.example 和部署清单设置服务端环境；含真实 secret 的文件不提交
node --env-file=.env playground/start.js
```

默认开放「湖工叠塔」；另测过原版「合成湖工大」，开启它需同时构建资源、配置 `PLAYGROUND_ENABLED_GAMES=hbut_stack,hecheng_hugongda`。其余游戏、多人房间、漂流瓶等仍走原入口，**没有声称 11 款均已迁移**。只托管自有、审查过的构建，不把第三方社团脚本加载进这个第一方域名。新网页从首页推荐、应用中心或浏览器打开后，未批准只能停在登录/下载页。真实钱包、流水、全站 XP、经典分数均由原服务读取；不另建玩家库。失败不显示伪成功。

**不共享本地棋盘**：合成湖工大的旧客户端键保持不变。新 H5 在自己的专用 origin 内按获准应用账号区分本机存档；原入口的未完局面和 20 条本地记录不会迁移，也不是正式成绩。这里不是共享设备上的本地加密存储；不应存个人敏感资料。
