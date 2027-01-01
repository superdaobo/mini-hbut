# 普通应用的 Node 服务

普通应用使用 `@mini-hbut/campus-sdk/server` 的 `createNodeAuth`。模板只读取本人资料。开发者自行管理业务权限、数据、域名、计算和存储资源。旧社团示例和游乐场继续使用 `createCampusAuth`，两种会话相互隔离。

## 从登记到运行

1. 每个应用单独登记一个机密客户端、HTTPS 站点和精确回调 `https://app.example.org/auth/callback`。为示例申请 `openid` 和 `display_profile`，按需另申请 `profile_bio`。应用内账号键用稳定的应用登记编号与 `open_id` 的组合，重新审核换发客户端编号时保留原业务记录。
2. 使用 Node ≥22.15、ESM 和 Express 5。在 SDK 目录执行 `npm ci`、`npm pack`。在独立工程中执行以下命令，把示例目录内文件复制到工程根目录。候选版尚未发布，使用实际生成的本地包名。

```sh
npm init -y
npm pkg set type=module
npm install --save-exact /path/to/mini-hbut-campus-sdk-VERSION.tgz express@5.3.0
npm install -D --save-exact typescript@5.9.3 @types/express@5.0.6
```

3. 在运行平台的服务端配置以下参数，不要写到公开页面、仓库或日志。只开放页面与必要路由，不要把工程目录设为静态目录。

| 参数 | 值 |
|---|---|
| PUBLIC_URL | 应用自己的 HTTPS 源，例如 `https://app.example.org`，不带路径 |
| MINI_HBUT_OIDC_ISSUER | 登记时提供的 HTTPS 签发方源，发现文档的 UserInfo 地址为同源 `/userinfo` |
| MINI_HBUT_CLIENT_ID、MINI_HBUT_CLIENT_SECRET | 独立客户端 ID 和服务端密钥 |
| REDIS_REST_URL、REDIS_REST_TOKEN | 应用私有的强一致 Redis REST 根地址及仅供服务端的读写凭据 |

4. 任选一个入口。两者都需把 `/club`、`/club/*`、`/auth/*` 和 `/api/me` 放在同一 HTTPS 源，保留 Origin、Cookie、Set-Cookie、Location 和状态码。禁用缓存和敏感请求日志，在入口限流，设置请求体上限。
   - 常驻服务执行 `node server.js`，默认监听回环 4311，可配置 `BIND_HOST`、`PORT`。由自有反向代理提供 HTTPS。
   - 云函数选择支持 Node HTTP 请求与响应对象的运行时，入口为 `function.js` 的 `handler`，连同依赖、模板文件一起打包。无需启动监听。仅提供事件对象的平台需要自行接入 HTTP 适配器。所有冷启动和副本使用相同配置和存储。
5. 进入 `/club/join?from=home#form` 点击登录。App 完成授权后核对原页、显示名或应用编号，访问 `/api/me`，再退出并确认该接口返回 401。子路径恢复和资料申请需配套新版浏览器入口。回环 HTTP 仅供隔离测试，需显式开启 `MINI_HBUT_DEV_LOOPBACK=1`。

## 在自己的服务中使用

参见 [service.js](./service.js) 和 [TS 处理器](./profile.ts)。把 `auth.router` 挂在 `/auth`，业务读取使用 `auth.requireSession`，写操作依次挂 `auth.requireOrigin` 和 `auth.requireSession`。读取 `req.campus` 中的应用内编号与已同意的资料，并再次核对本地资源权限。浏览器仅通过同源 SDK 登录、心跳、读取会话及退出。服务端根据配置的 `appPath` 限定回跳范围，模板只接受 `/club` 及其子路径。各应用应使用独立源。

- 临时事务有效 300 秒。state、nonce、PKCE 校验材料与短令牌只存在服务端。已有浏览器句柄时，`reuse=1` 的并发登录会复用相同目标和权限的待办事务，`reuse=0` 表示手动登录。成功后轮换 HttpOnly 凭据，失败不替换现有账号。重复回调不会二次换票。仅 `access_denied` 映射为 `auth=denied`，其他错误返回 `auth=failed`。
- 本地空闲上限默认 15 分钟，绝对上限默认 8 小时，可分别用 `BFF_SESSION_IDLE_TTL_MS`、`BFF_SESSION_MAX_TTL_MS` 缩短。实际取本地上限、ID 令牌期限、访问令牌期限中最早者，**单次授权最多 300 秒**。查询 `/auth/session` 不续期。心跳和业务活动只延长空闲期限，一秒内的续期写入会合并，到达绝对上限后不再续期。到期需重新经过 App 回调，能否免点由平台判断，不依赖 refresh_token。
- `/auth/session`、`/auth/heartbeat` 和每次业务鉴权均实时复核 `/userinfo`。401 作废会话，随后 session 返回未登录，受保护接口返回 401。503 或存储不可用时拒绝本次访问并返回 503。模板显式配置前台每 20 秒心跳一次，单次 503 后继续检查，连续两次失败或一次 401 提示重登。若缩短空闲期，请同步将浏览器的 `heartbeatIntervalMs` 设为不超过空闲期的一半，最长 20 秒。后台暂停期间不承诺页面即时更新，恢复或处理业务请求时重新核验。
- 退出先作废本地会话和事务，再用该访问令牌 POST `/oidc/open-sdk/logout`，不撤回同意。平台暂不可用时返回 503，保留限时重试信息，用户可再次点击退出。退出标记有效时拒绝自动登录，手动登录可重新授权。清除浏览器数据会移除标记。
- [存储适配器](./redis.js) 使用 HTTPS POST JSON 数组的 Redis REST 接口，需要 GET、EVAL 和脚本内 GET、SET PX、DEL。必须单主强一致，限制访问、传输和静态加密，关闭请求体日志，设置容量与超时。其他存储实现 `SessionStore` 时，读取返回原字符串或 null，条件写必须原子比较原值并同时设 TTL，目标 null 表示删除。禁用异步只读副本、进程缓存和临时磁盘替代。存储丢失需重登。

## 隔离验证记录

在 SDK 目录使用 Node 24.12.0、npm 11.6.2、合成授权端和 Redis REST 模拟器。测试使用独立临时目录，单次限时 60 秒。

```sh
node --test --test-timeout=30000 tests/node-sdk.test.js tests/integration.test.js tests/session-heartbeat.test.js tests/container-callback.test.js tests/cdn-session.test.js
node tests/node-sdk.test.js --browser /path/to/browser-candidate.js
pwsh -NoProfile -File tests/node-install.smoke.ps1
```

- 同一回调并发提交只换票一次。关闭并重建常驻 HTTP 服务、每个请求新建函数实例均能恢复。换号后旧凭据被拒绝。Chrome 联调使用新版浏览器候选入口，子页面路径、查询、锚点、刷新和退出后手动重登均通过。
- 并发 10 次资料请求全部通过，触发 10 次实时核验。模拟一次 503 后，Chrome 前台保持登录，下一次心跳恢复 200。随后无通知撤回，实测约 20 秒提示重新登录。退出期间延迟返回的授权和资料请求都无法恢复会话。
- 跨仓隔离检查使用 A02 开发中的同意存储、UserInfo、退出路由与 A01 登记校验。合成登记、资料和签发端，临时测试库。依次授权、复用同意、注销、手动重登、撤回，下一次心跳返回 401。此项未覆盖真实 App 或整条授权链。
- 离线安装需本机已有依赖缓存。安装测试从候选包读取服务端声明与模板，检查两个入口和 TypeScript 示例。仍需验证真实平台契约和托管存储，未访问生产环境。
