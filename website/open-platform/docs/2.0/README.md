# Mini-HBUT 校园 SDK 2.0.0-rc.1 接入指南

适用于自有 HTTPS 网站和小型服务的个人开发者。候选包 `@mini-hbut/campus-sdk@2.0.0-rc.1` 尚未公开发布。首次体验只需下载本版本公开源码，按 [FastAPI 本机演示](../../examples/python/README.md) 完成一次授权和撤回，无需申请账号或密钥。

| 目标 | 从这里开始 | 看到什么算成功 |
|---|---|---|
| 自有页面、JS 或 TS | 下文浏览器步骤和包内 `examples/browser` | 回调后恢复原页面，未选字段不显示 |
| 常驻 Node 服务或 HTTP 云函数 | 下文服务步骤和包内 `examples/node` | 服务重启或函数冷启动仍能通过复核 |
| Python 后端 | [FastAPI 工程](../../examples/python/README.md) | 实时资料、手动重登和撤权测试通过 |
| 自行实现其他语言 | [OpenAPI 3.1](openapi.yaml) | 换票、本人核对和退出符合相同契约 |
| 已有应用 | [迁移、上线和故障处理](migration.md) | 灰度、回退和密钥轮换均有预案 |

## 1. 在主 App 申请

1. 准备独立的 HTTPS 源，例如 `https://app.example.invalid`。在支持 2.0 且已启用申请服务的主 App 进入「我的 → 开发者中心」，填名称、描述、运营方、入口（如 `/club` 的完整 URL）和回调（同源 `/auth/callback` 的完整 URL）。源的协议、主机、端口须一致。回调逐字登记，路径、结尾斜杠也要一致，避免通配符、片段和动态参数。
2. 逐项说明用途、展示位置、是否保存、保存多久、用户如何清除。只登录时只申请 `openid`。主应用对一次请求整体确认或拒绝，不提供同张卡片上的逐项勾选。要让用户分别决定，先完成基础登录，再由用户按需点击不同功能，各自增量申请昵称头像或简介。拒绝简介不得影响已有登录。扩权要更新用途、重新审核，并由本人独立同意。
3. 按申请反馈在测试环境登记独立站点、回调和机密客户端。用合成数据完成 [联调清单](verification.md)。缺配置先核对申请状态和退回原因，修正后再提交。无测试配置时可用本机演示，不能代替平台审核。
4. 正式审核通过后，由申请人本人单次领取正式凭据，直接放入服务端密钥管理。漏领或丢失按 [轮换流程](migration.md) 处理。测试与正式分开配置、存储和监控。不得复用客户端、Cookie、令牌或测试用户。

| 用途 | 请求的 scope | 返回和使用范围 |
|---|---|---|
| 识别本应用账号 | `openid` | `sub` 映射为 `open_id`，另有核验和批准时间。业务主键含环境、稳定的应用登记编号和该编号。审核换发客户端 ID 时不改变原归属 |
| 展示名片 | `display_profile` | `profile.nickname`、`profile.avatar_url`，后者为去元数据的 JPEG data URL |
| 展示自述 | `profile_bio` | `profile.bio`，不隐含名片权限 |

核验只表示该校务账号曾在所示时间核验并获应用批准。不能推断实名、当前在读、院系或业务资格。不得跨应用关联编号。展示字段按文本处理，头像仅作为 JPEG 图像使用。实际范围取请求、`/token` 的 `scope` 和 `/userinfo` 的 `granted_scopes` 的交集。字段未选、清除或缺失时移除旧展示，不缓存补齐。用户登录后，报名、发帖等仍要单独确认并检查业务权限。

## 2. 准备 JS 和 Node 工程

使用 Node ≥22.15、ESM 和 npm。以下路径相对公开源码的 `website/open-platform`。先确认 `package.json` 版本与本页相同。若仅有 0.1.0 源码，先获取配套候选包。在 SDK 目录执行以下命令，离线环境应预先准备锁文件依赖缓存。

```sh
npm ci --offline --ignore-scripts
npm pack --offline --ignore-scripts
```

在另一个空目录初始化消费工程。把命令中的路径换为本地绝对路径，保留生成的锁文件。只用浏览器时可略过 Express 和服务端类型。

```sh
npm init -y
npm pkg set type=module
npm install --offline --ignore-scripts --save-exact /path/to/mini-hbut-campus-sdk-2.0.0-rc.1.tgz express@5.3.0
npm install --offline --ignore-scripts -D --save-exact typescript@5.9.3 @types/express@5.0.6
node /path/to/open-platform/docs/2.0/check-sdk.mjs .
```

最后一行应输出 `OK`、版本和入口。无缓存时从获准的依赖源准备相同锁定版本。找不到声明或模板时核对包版本和打包清单。文档、OpenAPI 和 Python 工程随公开源码提供，独立于 npm 安装。

## 3. 选择服务端

Node 两种方式都从已安装的 `node_modules/@mini-hbut/campus-sdk/examples/node` 取完整目录作为消费工程的 `demo`，保留 ESM 设置。参照其中的 `README.md`、`service.js`、`redis.js` 和 `profile.ts`。Python 使用 [独立启动说明](../../examples/python/README.md)。

| 服务端参数 | 配置来源 |
|---|---|
| `PUBLIC_URL` | 应用固定 HTTPS 源，例 `https://app.example.invalid`，无路径，不从请求推断 |
| `MINI_HBUT_OIDC_ISSUER` | 申请环境给出的 HTTPS 签发方源 |
| `MINI_HBUT_CLIENT_ID`、`MINI_HBUT_CLIENT_SECRET` | 同一环境的机密客户端 ID 和密钥 |
| `REDIS_REST_URL`、`REDIS_REST_TOKEN` | Node 模板需要自有强一致 Redis REST，支持 GET、EVAL、脚本中的 GET、SET PX 和 DEL |

- 常驻服务运行 `node demo/server.js`，默认监听 `127.0.0.1:4311`，由自有 HTTPS 入口代理。浏览 `/club/join?from=home#form`，点击登录。批准后应回到同页，`GET /api/me` 显示应用内编号和已同意的资料。
- 云函数把 `demo` 和运行依赖一起部署，选 `demo/function.js` 的 `handler`，由运行平台传入 Node HTTP 请求和响应对象。事件式函数需要 HTTP 适配器。所有实例使用相同配置和存储。让登录、回调和读资料各落到新实例，均应成功。
- 自有 Node 服务从 `@mini-hbut/campus-sdk/server` 导入 `createNodeAuth`，传 `issuer`、`publicUrl`、`clientId`、`clientSecret`、`appPath` 和 `store`。把返回的 `router` 挂在 `/auth`，所有业务读先过 `requireSession`，写先过 `requireOrigin` 再过 `requireSession`，只使用本次的 `req.campus`。自建 `SessionStore` 需实现 `read` 和原子 `compareAndSet`，同时写入过期时间。

## 4. 接入页面

模板已经包含浏览器页面。自建页面用支持 ESM 的打包器。包根与 `/browser` 导出同一工厂，TS 用 DOM 类型和 NodeNext 或 Bundler 解析。对照包内 `examples/browser/client.js` 和 `profile.ts`。页面提供 `#status`、`#login`、`#logout` 元素，以下示例挂在 `/club`。

```js
import { createMiniHbutClient } from '@mini-hbut/campus-sdk/browser'

const show = text => { document.querySelector('#status').textContent = text }
let revision = 0
let timer
const client = createMiniHbutClient({ appPath: '/club' })
async function restore() {
  const current = ++revision
  clearTimeout(timer)
  const result = await client.init()
  if (current !== revision || document.hidden) return
  if (result.status === 'authenticated') {
    show(result.session.profile?.nickname || '已登录')
    timer = setTimeout(restore, 30000)
  } else {
    show(({ confirmation_required: '请登录', cancelled: '已取消', expired: '请重新登录',
      logged_out: '已退出', redirecting: '正在跳转', network_error: '请检查网络' })[result.status]
      || '暂时无法核对，请重试')
  }
}
document.querySelector('#login').onclick = async () => {
  revision++
  clearTimeout(timer)
  show('正在登录')
  try { await client.login({ scopes: ['openid', 'display_profile'], autoRetry: false }) }
  catch { show('登录未完成，请重试') }
}
document.querySelector('#logout').onclick = async () => {
  revision++
  clearTimeout(timer)
  show('正在退出')
  try { await client.logout(); show('已退出') }
  catch { show('退出未完成，请重试退出') }
}
function pause() {
  revision++
  clearTimeout(timer)
  show('正在核对')
}
window.addEventListener('pageshow', restore)
window.addEventListener('pagehide', pause)
document.addEventListener('visibilitychange', () => document.hidden ? pause() : restore())
```

在页面加载前注册上述模块。单页组件挂载时主动调用 `restore()`，卸载时调用 `pause()`、移除监听并调用 `client.destroy()`。拒绝、退出、部分授权或失败后停止自动登录。示例每次成功后等 30 秒再用 `init()` 读取当前会话并替换展示。仅关心登录状态时也可采用 Node 模板的自动心跳，参数见 [时限说明](migration.md)。

## 5. 核对请求链

平台接口见 [OpenAPI](openapi.yaml)。下表是自己站点的同源接口。POST 要保留 `Origin`，Cookie 由浏览器管理。

| 本地接口 | 预期行为 |
|---|---|
| `POST /auth/login` | JSON `{"scopes":["openid"],"return_to":"/club"}` → `authorization_url`。只接受应用内路径。Python 模板限 `/` |
| `GET /auth/callback` | 服务端核对单次 state、PKCE、nonce、签名和身份，303 回原页。拒绝为 `auth=denied`，失败为 `auth=failed` |
| `GET /auth/session` | 登录态和授权字段或 `{"authenticated":false}` |
| `POST /auth/heartbeat` | Node HTTP 复核成功返回 `ok:true` 和会话，失效返回 401。通过 JS 调用 `client.heartbeat()` 时，当前 Node 模板返回的会话被规范为 `authenticated:true`，不要只判断 `.ok`。后台跳过时为 `skipped:true` |
| `GET /api/me` | 每次实时核对本人的示例业务，未登录 401 |
| `POST /auth/logout` | 清本地会话并调用平台退出，成功返回 `{"authenticated":false}` |

前端传数组，服务端往 `/authorize` 传空格分隔的 `scope`。`/token` 用服务端表单认证。`/userinfo` 与 `POST /oidc/open-sdk/logout` 都只带当前访问令牌作 Bearer，退出正文为 `{}`。用户在主 App 撤回同意，第三方只能复核并停止访问。主 App 本人管理、审核、内部微信和维护操作不对第三方开放。
