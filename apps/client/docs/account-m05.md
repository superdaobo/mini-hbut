# #1604 公开资料与应用授权复核记录

## 调用与边界

- “我的”保留校方资料入口。仅在线学生的主应用展开面板时读取公开资料或授权。编辑草稿只在当前组件内保存。开始切号、身份变化或退出即卸载。
- 受信主窗调用 `src/features/account/accountApi.ts` 的 `accountAction<T>(action, payload)`。成功检查 `ok === true`，业务错误读取 `reason`，通信或身份错误捕获异常。不要记录参数、返回值或原始错误。无网页桥接、跨窗转发、自动创建密钥或自动重试。
- A01 验证学校已绑定设备。A03 提供 `profile/get` 和 `profile/update`。A02 提供 `grants/list`、`grants/revoke`、`consent/inspect` 和 `consent/decide`。M04 负责在确认刚点击同一目录应用时传入可信的 `launch_app_id`，扫码、外部来源及无法证明来源时省略且不得请求 resume。M05 不发起登录或授权。
- M10 可调用 `wechat/status`、`wechat/preview`、`wechat/confirm`、`wechat/pause`、`wechat/resume`、`wechat/unlink`、`wechat/logout`。上述操作走本人签名路径。开发者中心仅开放 `developer/action`，固定映射至 `/school/developer/action`。
- B02 由 `src/features/account/communityImport.ts` 接入。沿用已启用的论坛主端点，导入只用本人 Identity 会话。每一步先通过 `/me/summary` 核对归属，三个 POST 均在 `/api/forum/me/profile/v1/import/` 下。preview 传空对象，cancel、confirm 只传本次 preview_id。确认即提交历史昵称，随后重读本人摘要和公开资料。客户端不提交候选文本，不迁移头像、简介、历史内容、权限或归属。冲突、过期或丢包后清除候选，核对公开资料，禁止重放。
- 论坛从 `profile.display_v1` 和 `author_display_v1` 读取本次授权字段，头像只接受 JPEG 数据，简介独立授权。旧版不返回授权投影时中性展示，旧登录保留归属和管理员字段，公开资料统一由“我的”编辑。打开论坛时清理旧论坛展示、响应及明文令牌缓存，管理员凭据仍单独存取。展示资料请求不读写持久缓存，换号按账号重建论坛。
- 应用中心消费授权结果的逻辑由 M04 集成，本单不改本机记住偏好。

## 合成数据复核

在 `apps/client` 运行，单次测试限时 60 秒，构建预先完成。未接触生产接口、真实数据库或系统密钥。

```powershell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run test:ci -- src/features/account src/features/forum src/utils/forum src/utils/app_i18n.spec.ts src/components/MeView.spec.ts src/app/viewHostResolver.spec.ts src/utils/i18n_coverage.spec.ts src/platform/tauri_invoke_args_contract.spec.ts src/platform/native_sensitive_log.spec.ts src/utils/test_account.spec.ts src/utils/testflight_test_account_contract.spec.ts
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

- 前端 19 个测试文件共 174 项通过，包含开发者中心 24 项。覆盖不可用身份、迟到响应、头像处理、保存冲突、撤权、授权字段独立读取、旧版中性展示、无 Identity 时拒绝导入、预览时换号、取消、过期、确认丢包和防重。
- Rust 冷编译触及测试时限，改为先构建再执行测试程序。固定路径、签名正文、换号拦截与冲突响应 2 项通过。命令注册 2 项通过。原基线漏记 11 条既有命令，按原注册顺序补入。权限清单对齐 329 条。原生静态检查有 22 条未使用代码等警告。
- 隔离浏览器使用模拟宿主和合成回包。第一轮检查 320px 容器、24px 根字号及深色玻璃主题，换号后显示“同学”，撤权后显示空态。接通 B02 后用 390px 容器复核。展开公开资料，预览、取消、再次预览、确认，观察到四次对应请求。确认后昵称已保存，简介保持。打开论坛，列表、详情及回复使用新昵称。模拟撤权后刷新，详情、回复、本人和他人主页回到“同学”，旧昵称和简介未回填。
- 待隔离联调真实宿主、设备绑定、本人 Identity 作用域、B02 服务端适配和同进程路由、双设备更新、跨端撤权及应用中心读取。姓名判定依赖可信服务端，客户端不获取学籍资料。回退时逆序撤销本单客户端提交，无数据库迁移。已确认的公开昵称由本人另行修改。

## A04 开发者中心

1. 在已验证登录的可信主应用进入“我的 → 开发者中心 → 申请接入”。未登录、教师、演示、离线、普通网页和嵌入页面不显示该入口。所有操作复用 `accountAction('developer/action', payload)`，无新增 IPC 授权。
2. 填写名称、简介、运营方和正式地址。例如使用合成地址 `https://example.invalid/app` 和 `https://example.invalid/callback`。必须同源、HTTPS，不能带查询或片段。填写应用内身份的用途，按需添加昵称和头像、简介的用途。提交后查看审核状态、说明、是否上架、申请资料和生效资料。新增权限重新提交审核，版本冲突时手动刷新后再操作。
3. 分别核对沙箱与正式环境的客户端编号、请求与错误统计。生成或更换密钥、停用都须再次确认环境。密钥只在本次弹窗显示。关闭、离开页面、切号或切后台后清除，轮换回包迟到也不会再次显示。没有弹窗支持时不发起轮换。
4. 沙箱就绪后，选择“沙箱测试”，仅用合成测试密钥、测试回调和所选权限验证样例。客户端只发送 probe 动作，不访问用户填写的地址。测试输入提交即清空。最近请求和操作记录可在详情底部展开。

在 `apps/client` 用 `npm run test:ci -- src/features/account/developer.spec.ts` 单独复验。测试替换本人命令并阻断 fetch，覆盖申请、增项、版本冲突、分环境操作、样例、异常和密钥清理。隔离浏览器使用模拟宿主，禁用外联，330px 宽、20px 根字号，实测申请、沙箱轮换、关闭后弹窗内容清空、停用及版本更新。未使用真实配置或凭据，未连接 A04 实际服务。待隔离环境联调审核流和真机生命周期。
