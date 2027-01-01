# #1603 应用中心授权交互记录

基线 `4fd3c025b`。仅使用合成目录、模拟账号接口和本地浏览器。没有向学校、应用运营方或线上账号服务发请求。

## 本地复验

在 `apps/client` 运行以下命令。状态测试由 Vitest 模拟 M05 的账号模块。

```powershell
npm run test:ci -- src/features/appCenter src/features/school_login src/features/mini_app_host src/app/coordinators/NotificationCoordinator src/config/role_capabilities src/platform/deep_link
cargo test --manifest-path src-tauri/Cargo.toml --offline --locked -p mini-hbut-core --lib school_verify::login
```

- 前端 238 项通过。覆盖直接打开与更多、角色和渠道限制、重复点击、首次确认、增量权限、换号、过期、拒绝、超时、旧版记住、外部扫码和容器反馈。
- Rust 登录单测 17 项通过，1 项按原标记忽略。旧版字段增项不能静默批准。异常新版标记不能降级。单独用 rustc 编译容器的 URL 处理函数和对应断言，验证启动保留子页、取消仅保留游戏定位参数、回调地址不会被重放。
- 桌面浏览器使用实际授权组件和合成状态。1280 像素宽度下居中，标题先获焦，按钮高 48 像素。Tab、Escape、拒绝及关闭后的焦点恢复通过。桌面原生容器单测在 60 秒内未完成链接，仍需实机确认原窗口回焦和轮询。
- 暗色、25 像素根字号下，320 像素宽屏和 390 × 844 视口均贴底，无横向溢出，按钮高 58 像素。模拟缺少原生 dialog 的 WebView，关闭后遮罩消失且焦点回到入口。

## 待联调

| 平台 | 检查内容 |
| --- | --- |
| Android | 在隔离包验证系统浏览器页、容器主框架、系统返回键、TalkBack 和导航栏安全区。 |
| iOS | 在隔离包验证浏览器页、WKWebView 主框架与子框架、侧滑、VoiceOver 和底部安全区。 |
| 桌面与手机 | 合入 M05 后接 A02 与 M06，核对首登一次确认、已授权恢复、撤销和新增字段、弱网及取消不循环，验证回到实际游戏子页。 |

只有刚打开的新受控窗口、宿主转发、同一应用与在线核验账号匹配，才会提交启动应用编号。点击有效期 30 秒且仅消费一次。复用窗口、普通手机系统浏览器、外部深链和扫码仍明确确认。目标页由原页面持有，主应用只通知原容器继续处理，不接受网页给出的跳转地址。
