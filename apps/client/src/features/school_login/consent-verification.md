# #1603 应用中心授权交互记录

基线 `4fd3c025b`。仅使用合成目录、模拟账号接口和本地浏览器。没有向学校、应用运营方或线上账号服务发请求。

## 本地复验

在 `apps/client` 运行以下命令。状态测试由 Vitest 模拟 M05 的账号模块。

```powershell
npm run test:ci -- src/features/appCenter src/features/school_login src/features/mini_app_host src/app/coordinators/NotificationCoordinator src/config/role_capabilities src/platform/deep_link
npm run typecheck
python -B scripts/patch_android_native_test.py
cargo test --manifest-path src-tauri/Cargo.toml --offline --locked -p mini-hbut-core --lib school_verify::login
cargo test --manifest-path src-tauri/Cargo.toml --offline --locked -p mini-hbut-core --lib school_verify::app_catalog
cargo check --manifest-path src-tauri/Cargo.toml --offline --locked -p hbut-android-runtime --target aarch64-linux-android
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --offline --locked --lib --no-default-features
```

- 前端回归 17 个文件、255 项通过，覆盖直接打开与更多、角色和渠道限制、重复点击、首次确认、增量权限、换号、过期、拒绝、超时、旧版记住、外部扫码和容器反馈。完整类型检查通过。
- Rust 目录单测 7 项通过。另用 rustc 单独执行 sdk_navigation.rs 中的 4 项测试，验证登记唯一、来源精确匹配、授权回调限制、同窗二次授权和 iOS 资源规则。格式和桌面 Clippy 通过，仍有仓库警告。
- Rust 登录单测 17 项通过，1 项按原标记忽略。旧版字段增项不能静默批准。异常新版标记不能降级。单独用 rustc 编译容器的 URL 处理函数和对应断言，验证启动保留子页、取消仅保留游戏定位参数、回调地址不会被重放。
- 桌面浏览器使用实际授权组件和合成状态。1280 像素宽度下居中，标题先获焦，按钮高 48 像素。Tab、Escape、拒绝及关闭后的焦点恢复通过。桌面原生容器单测在 60 秒内未完成链接，仍需实机确认原窗口回焦和轮询。
- 暗色、25 像素根字号下，320 像素宽屏和 390 × 844 视口均贴底，无横向溢出，按钮高 58 像素。模拟缺少原生 dialog 的 WebView，关闭后遮罩消失且焦点回到入口。

## 普通手机应用补验

- 390 × 844 视口下使用实际列表、角色规则和详情组件，以延迟七秒的模拟打开函数验证。点击图标立即显示“正在打开…”，启动计数为 1，重复启动和更多按钮暂时禁用。切换合成教师身份后学生专用条目及其更多按钮均不可见。点普通应用的更多可显示详情，启动计数仍为 0。
- 只有数值 `sdk_version: 2` 才选择新版普通应用入口。原生宿主重新读取目录，核对上架条目、启动地址、允许来源和当前学生账号。未升级应用沿用原系统浏览器入口。若独立存储不可用，用户可从更多明确选择浏览器打开。
- 每次创建独立视图。Android 使用 [AndroidX 独立配置](https://developer.android.com/reference/androidx/webkit/ProfileStore)，iOS 使用 [WKWebView 临时数据存储](https://developer.apple.com/documentation/webkit/wkwebviewconfiguration/websitedatastore) 和 [WebKit 内容规则](https://webkit.org/blog/3476/content-blockers-first-look/)。普通应用不会加载游戏脚本或取得主窗 IPC。
- 合成回跳通过开窗编号、账号、应用和本次请求核对后才送检，提交前再查原宿主。首次确认和已授权恢复都只向原视图发一次成功反馈，拒绝或关闭销毁临时视图，后台无重试。UA 只触发授权页既有的导航行为。业务应用仍须主动发起标准授权流程。
- 本机单独检查了移动端共用 Rust 逻辑和 Android JNI 的类型。Android 完整构建缺少 NDK 的 aarch64-linux-android-clang，未编译 Kotlin。Windows 未编译 iOS Objective-C。没有原生端到端实测。

## 独审复验（基于 e72046534）

- 同一窗口内，退出重登、到期重登或申请增量权限都要重新进入已核验的顶层授权页。每次收到新回执，旧反馈和旧超时任务无法操作新请求。只有首次请求有资格使用目录点击，后续检查和决定都不传 `launch_app_id`，必须手动确认。Android 和 iOS 的页面切换保护做了源码契约检查。
- 桌面拒绝时先发送决定，收到结果或等待满 3 秒再通知原窗口。合成测试验证等待期间无法重复决定，迟到的结果不会再次唤醒。
- Android 脚本测试 4 项通过，覆盖生成、旧规则升级和重复运行。显式保留 SdkContainer 全部成员。本机没有 Release 产物，仍须核对实际 DEX 中的 dispatch、nativeEvent 及混淆映射。

## 待联调

| 平台 | 检查内容 |
| --- | --- |
| Android | 在隔离包验证系统浏览器页、容器主框架、系统返回键、TalkBack 和导航栏安全区。 |
| iOS | 在隔离包验证浏览器页、WKWebView 主框架与子框架、侧滑、VoiceOver 和底部安全区。 |
| 桌面与手机 | 合入 M05 后接 A01/A04 目录、A02 与 M06，核对首登一次确认、已授权恢复、撤销和新增字段、弱网及取消不循环，验证回到实际业务页及游戏子页。 |

只有刚打开的新受控窗口、宿主转发、同一应用与在线核验账号匹配，才会提交启动应用编号。点击有效期 30 秒且仅消费一次。复用窗口、普通手机系统浏览器、外部深链和扫码仍明确确认。目标页由原页面持有，主应用只通知原容器继续处理，不接受网页给出的跳转地址。
