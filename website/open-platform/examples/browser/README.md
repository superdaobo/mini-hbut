# 浏览器 SDK 2.0.0-rc.1

这是本地候选版。包根目录的旧版说明用于了解 0.1.0 接口，浏览器升级以本文为准。
在 SDK 目录执行 `npm pack`，在 JS 或 TS 工程中安装同一个文件。

```sh
npm install --save-exact /path/to/mini-hbut-campus-sdk-2.0.0-rc.1.tgz
```

- Node.js ≥22.15。浏览器使用 ESM 打包器，需要 Fetch、URL、AbortController 和 AbortSignal.throwIfAborted。TS 使用 DOM 类型和 NodeNext 或 Bundler 模块解析，实测版本为 5.9.3。
- 根入口与 `@mini-hbut/campus-sdk/browser` 导出同一个工厂和类型。原有 `/server` 入口只供 Node 后端使用。原先用同源脚本的社团页面可继续加载单文件 `src/browser.js`。
- 旧版 `getSession()`、`login()`、`logout()`、心跳、轮询和原生桥 v1 保留。登录时单次 `autoRetry` 优先于构造选项，自动重试会带 `reuse=1`。手动登录可传 `autoRetry: false`。
- 见 [JS 事件处理示例](./client.js) 和 [TS 状态判断示例](./profile.ts)。页面首次进入和从浏览器缓存恢复时调用 `restore()`。组件卸载时调用 `destroy()`。离页或退出会中止在途操作，调用方可忽略 `CLIENT_STOPPED` 和 `CLIENT_DESTROYED`，其他异常应提示用户。

## 登录和资料

`init()` 默认只读会话。首次未登录返回 `confirmation_required`。按钮点击后调用 `login({ scopes: ['openid', 'display_profile'], returnTo: '/club/join#form' })`。授权回跳后再次 `init()`。需要自动发起的入口可显式使用 `init({ autoLogin: true, scopes: ['openid'] })`。同一页面共用一个实例，同时调用时以首次参数为准。回调的 `auth=denied` 或 `auth=failed` 会停止自动发起。处理完可用浏览器历史接口清除该参数。

`logout()` 会立即停止本页恢复，在当前标签页按 `appPath` 记住退出，直到手动登录。存储不可用时仅本实例有效。退出请求失败应提示并允许重试，不能视为服务端已退出。后台标签页暂停轮询和心跳，打开 `autoHeartbeat` 后返回前台立即检查。

应用挂载在子目录时需配置 `appPath`（默认 `/`）。默认返回当前路径、查询和锚点，去除授权参数。只接受该应用内以单斜杠开头的路径。后端需校验并保存登录 POST 中的 `return_to`，依据 `scopes` 请求授权。旧服务端或旧桥可能忽略这些新字段，仍使用原来的落地页。

只有会话实际返回的 `granted_scopes` 才可用于展示资料。缺失或未同意时隐藏相关内容。应用内编号 `open_id` 对应 `sub`，`openid` 仅提供应用内编号和时间。`display_profile` 只读取 `nickname`、`avatar_url`，`profile_bio` 只读取 `bio`。申请追加资料请由用户主动点击，部分同意后请勿自动重试。
