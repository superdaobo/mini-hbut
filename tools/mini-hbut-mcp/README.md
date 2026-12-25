# Mini-HBUT 日程 MCP

让同一台电脑上的 Codex、Claude Desktop 或 Cursor 查询课表、下一节课和考试安排。服务使用标准输入输出（stdio），由 AI 客户端启动。它不监听新的网络端口。

## 先试用

在支持日程 MCP 的 GitHub Release 中单独下载 `Mini-HBUT-MCP.tar.gz`。在下载目录运行 `tar -xzf Mini-HBUT-MCP.tar.gz`，然后进入解压出的 `Mini-HBUT-MCP` 目录。普通用户无需安装 Node.js，安装或升级 App 也不会下载此附件。MCP 只在配置了它的客户端启动时运行。

需要 Node.js 22 或更高版本。拿到单文件包后，在 `mini-hbut-mcp.mjs` 所在目录运行下面对应的一行。命令只打印配置，不修改任何客户端文件。

```powershell
node ./mini-hbut-mcp.mjs --demo --print-config codex
node ./mini-hbut-mcp.mjs --demo --print-config claude
node ./mini-hbut-mcp.mjs --demo --print-config cursor
```

| 客户端 | 如何使用打印出的配置 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | 将 `[mcp_servers.mini-hbut]` 小节合并进 `~/.codex/config.toml`。示例要求调用前确认。 |
| [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) | 将 `mini-hbut` 这一项合并进 `claude_desktop_config.json` 的 `mcpServers`。Windows 下文件位于 `%APPDATA%\Claude`。 |
| [Cursor](https://cursor.com/docs/context/mcp) | 在 MCP 设置中打开 `mcp.json`，将 `mini-hbut` 这一项合并进 `mcpServers`。 |

保留原有的其他服务器。移动脚本或更换 Node 路径后，请重新生成配置。重新加载 MCP 或重启客户端，试着问“用 Mini-HBUT 查一下我今天和明天有什么课，下一场考试是什么时候？” 演示结果包含示例课程，来源为 `demo`。直接启动不带 `--print-config` 的服务会等待客户端发来协议消息。

## 使用本机缓存

1. 运行含日程签名支持的桌面版。先退出占用同一端口的旧版。自己在 App 内登录并打开课表、考试安排各刷新一次，保持 App 运行。
2. 把上面命令中的 `--demo` 换为 `--local`。用输出更新原先的配置。只选一种模式，避免误用真实数据。
3. 如确实需要查询上课地点或考场，请在启动参数里额外加入 `--with-locations`。模型不能自行打开这个开关。

**隐私提醒**  本机模式会把课程名、日期、时间、学期和同步时间交给 AI 客户端。客户端可能将工具结果发送给云端模型。建议在个人配置中接入可信客户端并保留逐次确认。关闭地点不会隐藏课程名。请勿向 AI 发送密码、令牌、Cookie 或数据库。

- `--demo` 完全使用动态生成的示例，不读取本机令牌，也不请求 App。
- `--local` 在收到有效工具调用后才读取本机令牌。仅查询当前登录账号的教务缓存。工具不提供登录、查档案、查分、提交或任意 HTTP 功能。
- 工具返回结果不含学号、教师、班级、座位号、认证头或原始响应。工具本身不保存查询结果。不同客户端可能各自记录对话和工具历史。
- 要停用，关闭或删除相应客户端中的 `mini-hbut` 配置并重启客户端。退出 App 后本机模式无法再读取安排。

## 工具

| 名称 | 可选参数 | 结果 |
| --- | --- | --- |
| `hbut_get_schedule` | `date` 默认为今天，`days` 为 1 至 7，默认 1 | 按日列出教学周、星期、合并连堂后的节次与时间。周一为 1。 |
| `hbut_get_next_class` | 无 | `ongoing` 列出正在上的课，`next` 列出接下来最早同时开始的课。跳过空周，最远查到缓存学期末。 |
| `hbut_get_exams` | `date` 默认为今天，`days` 为 1 至 120，默认 30 | 省略日期时排除今天已结束的考试。指定日期时按完整自然日查询。只有日期的考试保留，时间为 `null`。 |

日期使用 `YYYY-MM-DD`，时间统一按北京时间计算。返回正文与 `structuredContent` 一致。请留意 `source`、`syncedAt`、`from`、`through` 和 `warnings`。这里的课表仅含教务快照，不合并个人添加、删除或隐藏的课程和其他日程。超出教学周、信息不完整或数据过期时，不应据此推断有空。工具不会主动同步教务数据。学校临时调整后需要在 App 刷新。

## 常见问题

| 提示 | 解决办法 |
| --- | --- |
| `APP_UNAVAILABLE` 或 `TIMEOUT` | 确认桌面版在同一台电脑运行，已有本机服务启用，端口一致。 |
| `LOCAL_TOKEN_INVALID` 或 `APP_UPDATE_REQUIRED` | 使用配套的新版桌面端和同一系统用户。旧版不支持新的签名校验。无需将令牌写进配置。 |
| `NOT_LOGGED_IN` 或 `STUDENT_ONLY` | 在 Mini-HBUT 自行登录。个人排考仅供学生账号查询。 |
| `NO_LOCAL_DATA`、`MISSING_CALENDAR` 或 `INVALID_DATA` | 打开 App 中对应页面刷新，检查学期和校历是否有效。没有可验证的缓存时，工具不会宣称没课或没考试。 |
| `BAD_CONFIGURATION` | 检查端口和令牌文件路径。默认配置无需指定环境变量。 |
| `TOO_LARGE` | 缩短查询时间范围。若原始快照本身过大，请在 App 查看。 |

## 从源码构建

在仓库的 `tools/mini-hbut-mcp` 目录执行以下命令。构建会复用 App 中的周次、节次、连堂和考试时间逻辑，无需安装全局 MCP 工具。

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
node ./dist/mini-hbut-mcp.mjs --demo --print-config codex
```

运行 `python3 package.py` 会在 `dist` 生成独立的 `Mini-HBUT-MCP.tar.gz`。其中只有脚本、使用说明及许可文件，不包含桌面端、测试或任何用户配置。源码与主项目采用相同许可。桌面端按仓库正常方式编译，需包含 `bridge` 功能。

工具只对 `127.0.0.1:4399` 的 `GET /local/timetable` 和 `GET /local/exams` 发起请求。端口及令牌路径可在宿主启动环境中通过 `HBUT_HTTP_BRIDGE_PORT` 与 `HBUT_LOCAL_AGENT_TOKEN_PATH` 覆盖，后者仅接受本地绝对路径。Windows 默认从 `%APPDATA%/mini-hbut/local-agent-token` 读取。每次查询通过本机令牌计算限时签名并验证成功响应，不将长期令牌发给端口上的服务。其他 `/local/*` 端点不接受日程签名。

`npm test` 使用 [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) 客户端、随机回环端口和临时凭据。若要连同 Rust 路由、SQLite 缓存一起离线验证，先构建 MCP，然后在 `apps/client/src-tauri` 下运行下列命令。该测试会创建临时数据库，不需要打开 App 或登录。

```powershell
cargo test --locked --lib --features mobile-full,bridge mcp_native_smoke -- --ignored --test-threads=1
```
