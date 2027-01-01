# 统一账号、应用中心与微信只读验收

2027-01-01，关联 #1598 和 #1610。**隔离联调已有证据，正式验收待完成。** 未合并、部署、公开发包或提交微信审核。

## 联合版本

按最新任务分支共同验证，工作树基线 4fd3c025b。各单保留独立 PR。先合入比较基线，再重新核对后续 PR 的差异。应用操作、权限清单与新版授权宿主需一并复测。

| 实施单 | 证据入口 | 核对结果 |
|---|---|---|
| #1599 · #1614 | website/open-platform/tests/playground-login.test.js | 新旧入口取消、失败、离线、重载、重复回调，无自动重登 |
| #1600 · #1617 | apps/client/src/utils/cloud_sync.js.md | 关闭后无自动上传、下载或统计。离线保留暂停意图，重新开启不同意微信读数 |
| #1601 · #1613 | [原始测量](interaction-baseline.md) | 23 组，覆盖冷、热、弱网与失败路径 |
| #1603 · #1619 | apps/client/src/features/school_login/consent-verification.md | 受控目录入口补问增量，扫码与非受控入口明确确认 |
| #1604 · #1620 | apps/client/docs/account-m05.md | 本人资料、并发编辑、撤权、社区导入和开发者申请 |
| #1605 · #1612 | website/open-platform/examples/browser | 同一包提供 JS、TS，校验取消、离页、退出和资料范围 |
| #1606 · #1615 | website/open-platform/examples/node | 以 #1612 为基线，常驻、云函数、并发回调和无通知撤权 |
| #1607 · #1616 | [接入实录](../../website/open-platform/docs/2.0/verification.md) | OpenAPI、Python、空工程独立接入及迁移 |
| #1602 · #1611 | apps/miniprogram/README.md | 从已确认需求独立构建，公共内容可核对来源 |
| #1608 · #1618 | apps/client/src/features/wechatLink | 以 #1611 为基线。关联、拒绝、双端解绑及暂停竞态 |
| #1609 · #1621 | apps/miniprogram/test/academic.test.mjs | 以 #1618 为基线。课表切周、考试学期、单独选择成绩、授权失效清屏 |
| #1610 | [前后样本与复测](interaction-candidate.md) | 以 #1613 为基线，含拒绝和主动报名回归 |

## 核验范围

- 在隔离联合工作树的 apps/client 运行 `npm run test:ci -- --maxWorkers=4 --shard=1/10` 到 `10/10`。首轮发现更多图标缺字及样式作用域问题，修正后对应分组通过。该轮 542 文件共 5710 项。新增的官网隐私隔离和调用统计分类另有专项验证。运行 `npm run typecheck`、`npm run build`、`npm run check:architecture`、`npm run check:tauri-command-grants` 通过。主端逻辑及设备证明有 Rust 测试。当前十位学号设备核验约束未扩大。
- 在 website/open-platform 运行 `npm test`，联合版本 120 通过、2 项需完整游戏和站点构建产物而跳过。运行 `pwsh -NoProfile -File tests/node-install.smoke.ps1`，从实际本地包安装，三入口、声明、常驻与函数均可加载，两份示例通过严格编译。Python 运行 `python -m unittest discover -s . -v` 共 10 项。独立复验由未参与实现的代理仅凭公开文档完成。使用回环模拟服务，不代表真实第三方已上线。
- 社团先检查登录，然后由用户主动点击提交报名。单独执行 `node --test --test-timeout=5000 scripts/interaction-baseline/integrated.test.mjs` 验证前端未自动提交，SDK 的 integration.test.js 验证两账号、重复提交、退出与回执。游乐场和认证、业务服务用合成身份在本地完成实际签名、授权、钱包历史、游戏会话及退出的跨仓回归。没有把游戏凭据提供给普通应用。
- 账号与业务的隔离验收验证了两实例重新打开、增量拒绝、旧版明确确认、撤权期间的读取、续期失效、同名不合并、保持旧玩家与结算归属。停用新版服务并在独立测试副本恢复后，身份资料版本仍可核对，已撤回同意与失效会话未复活。详细记录保留在相应仓库。
- 在 apps/miniprogram 执行 `npm run build`、`npm start`、`npm test`、`npm run check:wechat -- <本地编译器目录>`。36 个文件，7 页，37 项通过。用合成关联验证本人只读、历史学期、未知时间、零分、未获准成绩、离线和切号。正式构建禁用个人数据，未申请任何微信权限。

## 上线条件与回退

| 负责角色 | 上线前应取得的证据 | 失败时的处理 |
|---|---|---|
| 账号与业务维护者 | 完成数据访问前置验收、持久化和受众配置，确认当前用户及用途，核对历史业务归属 | 先关授权恢复和个人读取，撤回在途登录，保留撤权状态、原账号与账本 |
| 主客户端维护者 | Android、iOS、桌面原生窗口各自跑首登、复用、换号、撤权，双设备核对，检查读屏、大字、深色和安全区 | 回到旧版显式确认，保留隐私关闭选择，不恢复旧队列 |
| SDK 维护者与接入者 | 在获准的独立测试应用完成申请、回调、轮换、实例重启和退出，正常网络复测 | 锁定旧包和独立会话空间，禁止凭旧凭据恢复 |
| 小程序维护者 | 确认主体资质与合法来源，微信真机单机和扫码往返，已有快照首条真实内容复测 | 关闭个人读取和配对入口，保留有出处的公共页面 |
| 发布负责人 | 核验所有必需检查和真实网络 P95，分别授权发包、部署与提审 | 证据不足时不发布 |

真机及资质缺失项保持待验。Android 缺 NDK 完整构建，iOS 未在 Apple 环境编译。独立前端检查及本地微信编译不能替代原生验收。生产变更不在本次范围。
