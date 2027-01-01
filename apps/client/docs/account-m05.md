# #1604 公开资料与应用授权复核记录

## 调用与边界

- “我的”保留校方资料入口。仅在线学生的主应用展开面板时读取公开资料或授权。编辑草稿只在当前组件内保存。开始切号、身份变化或退出即卸载。
- 受信主窗调用 `src/features/account/accountApi.ts` 的 `accountAction<T>(action, payload)`。成功检查 `ok === true`，业务错误读取 `reason`，通信或身份错误捕获异常。不要记录参数、返回值或原始错误。无网页桥接、跨窗转发、自动创建密钥或自动重试。
- A01 验证学校已绑定设备。A03 提供 `profile/get` 和 `profile/update`。A02 提供 `grants/list`、`grants/revoke`、`consent/inspect` 和 `consent/decide`。M04 负责在确认刚点击同一目录应用时传入可信的 `launch_app_id`，扫码、外部来源及无法证明来源时省略且不得请求 resume。M05 不发起登录或授权。
- M10 可调用 `wechat/status`、`wechat/preview`、`wechat/confirm`、`wechat/pause`、`wechat/resume`、`wechat/unlink`、`wechat/logout`。上述操作走本人签名路径。开发者中心仅开放 `developer/action`，固定映射至 `/school/developer/action`。
- B02 在上层通过 Vue 的 `provide(legacyPreviewKey, loader)` 注入本人历史资料读取函数，键由 `src/features/account/profile.ts` 导出。函数不接收账号参数，只返回当前用户可导入的昵称、简介和符合 A03 的图片数据。缺失或空值保留草稿原值。未注入时入口隐藏。预览和确认填入均不写入，另点保存才提交变化的公开字段。社区记录、权限和所有权不随之迁移。
- 应用中心和获准社区需在重新读取时消费上游当前资料，权限交集由服务端计算。本单不修改应用中心、本机记住偏好或历史社区存储。

## 合成数据复核

在 `apps/client` 运行，单次测试限时 60 秒，构建预先完成。未接触生产接口、真实数据库或系统密钥。

```powershell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run test:ci -- src/features/account src/components/MeView.spec.ts src/platform/tauri_invoke_args_contract.spec.ts src/platform/native_sensitive_log.spec.ts src/utils/app_i18n.spec.ts src/utils/test_account.spec.ts src/utils/testflight_test_account_contract.spec.ts
npm run typecheck
npm --ignore-scripts run build -- --emptyOutDir=false
node scripts/check_tauri_command_grants.mjs
node scripts/check_god_files.mjs
node scripts/check-frontend-safety.mjs
cargo build --manifest-path src-tauri/Cargo.toml --offline --locked -p mini-hbut-core --tests
$test = Get-ChildItem src-tauri/target/debug/deps/mini_hbut_core-*.exe | Sort-Object LastWriteTime -Descending | Select-Object -First 1
& $test.FullName school_verify::account
cargo check --offline --locked --manifest-path src-tauri/Cargo.toml -p hbut-helper --lib
rustc --edition 2021 --test src-tauri/tests/command_registry.rs -o src-tauri/target/registry1604.exe
Push-Location src-tauri
try { ./target/registry1604.exe --test-threads=1 } finally { Pop-Location }
```

- 前端 53 项通过。覆盖不可用身份、迟到响应、Unicode、头像缩放和清空、保存失败、版本冲突、导入选择、授权空态、重复点击和失败重读。
- Rust 冷编译触及测试时限，改为先构建再执行测试程序。固定路径、签名正文、换号拦截与冲突响应 2 项通过。命令注册 2 项通过。原基线漏记 11 条既有命令，按原注册顺序补入。权限清单对齐 329 条。原生静态检查有 22 条未使用代码等警告。
- 隔离浏览器用模拟宿主和合成回包，320px 容器、24px 根字号、深色玻璃主题。展开公开资料，预览旧昵称后取消，原值保持。再次确认只填入草稿，保存后显示成功。模拟换号，面板收起，新账号展开显示“同学”。授权页展示用途、字段和使用记录，确认撤回后显示空态。两页未见横向溢出。
- 待父会话在隔离环境复验真实宿主的顶层注入与子窗拒绝、设备绑定、双设备更新、跨端撤权和续期失效、应用中心及社区重新读取、B02 数据源、微信与开发者中心调用。回退时撤销本单客户端提交，无数据迁移。
