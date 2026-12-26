# Mini-HBUT｜第 2 轮修复与 UI 精简交接报告

**交给 Kettu；本地集成完成，等待独立复验。** 最直观的变化是：学生遇到问题时，不必先懂日志。打开「设置 → 调试」只有「直接上传」与「复制日志」两个主要操作。管理员打开报告就能看留言、写备注并保存，技术细节默认折叠。此结论来自真实浏览器及隔离数据库，不是从界面源码推断。

## 1. 范围与版本

- 第 3 波三人通过 CreateNew 分别获得 A、B、C；三个 done 标志存在后，B 唯一成功 CreateNew integrator.lock。记录：`D:\wt\mh-log-20261226\coord\wave3-auto3-v2`。三人依约直接在同名集成分支追加提交；第 1 波的所有提交已在祖先历史，对已经合入的祖先没有重复 merge。
- 三仓分支均为 `feat/mh-fix-20261226-int`。以下 merge-base 基于机器已有的 origin/main；本次未 fetch，也不将它表述为线上当前状态。
- 实际最新 HEAD（实际值另存 `D:\wt\mh-log-20261226\evidence\wave3-final-heads.json`）；客户端的代码验收对象与仅含本报告的最终提交分列，避免让报告声称它能预先包含自己的 Git 哈希。

| 仓库（D:\wt\mh-log-20261226\ 下） | 验收版本 / 最终标识 | merge-base HEAD origin/main |
| --- | --- | --- |
| int-client | 代码：`1b9117c34347e1101b5688115839c7d9996db928`；交接提交：`<此报告自身：git log -1 --format=%H -- docs/handoff/dot-delivery-report-2.md>` | `513079e06358836911518bbfa14a3be40c45e531` |
| int-auth | `3aeb40192367f04d3c35b7ac292992d47e625c84` | `4385ce9b61a7a405d664ad393c1f221512b91768` |
| int-api（本轮无代码改动） | `2aeb2bd89de4bd65df3cce5f5cb604a3621f55f3` | `d43e383977f8dc50f8ee509d71c936133fd82f8c` |

探查及收口测试完成后，三仓 `git status --porcelain=v1` 都无输出；最终文档提交后再次核实并把逐仓完整 HEAD、空状态、两个报告副本哈希写入上述独立回执。主工作区只按要求写本报告，未更改原报告、代码、用户已有改动、主分支或任何历史。第 1 轮报告 SHA-256 为 `149dbb8c58f515a6816cebe9c0d35b0456750fcc893c065ba602050f5ddd9fe0`，写完后复核不变。

| 分工 | 原始提交 | 结果证据（绝对路径） |
| --- | --- | --- |
| A，网关、受限 PG、原包存储与脱敏 | int-auth `de4f396fb70dfa00db335fd7f6269c6e5ce37f76` | `D:\wt\mh-log-20261226\evidence\wave3-role-A.md` |
| B，客户端 Rust/配置/日志引擎 | int-client `1b9117c34347e1101b5688115839c7d9996db928` | `D:\wt\mh-log-20261226\evidence\wave3-role-B.md` |
| C，用户/管理端界面与验收 | int-client `7e000e0aa9c6bd0924e715d0462df11b6842765e`；int-auth `ea715124c6c28532528a4db524d1cd7b93fee619` | `D:\wt\mh-log-20261226\evidence\wave3-role-C.md` |
| B 收口：修正浏览器验收产物接线 | int-auth `3aeb40192367f04d3c35b7ac292992d47e625c84` | 原报告页用例固定读旧 dist，终端用例读指定 dist；两者现统一用本轮新构建。主动开启浏览器门禁但缺包/缺产物时报错，不以 skip 充数。修正后 375、1280 两次各 2/2。 |

## 2. Kettu 第 1 轮问题逐项对照

路径前缀：网关文件在 int-auth，`tests/` 表示该仓 pytest；前端 `src/` 和 `src-tauri/` 相对 int-client/apps/client。Rust 核心的 `core/` 为 `src-tauri/crates/mini-hbut-core/src/`。下列测试都是本轮新执行，不是沿用 Wave 2 绿灯。

| 编号 | 已落实的行为与位置 | 实测证据 |
| --- | --- | --- |
| B-P0-1 | `mini_hbut_student_auth/diagnostic_logs/routes.py:221`：关闭在线学号核验仍可读取既有 PG 绑定；没有 PG 时使用配置的持久化 SQLite，找不到可信绑定不放行。 | `test_restricted_pg_migration_and_disabled_school_verify_signed_upload`、`test_school_verify_disabled_reuses_configured_sqlite` 通过；另一次独立 PoP 上传返回 200，见 §4。 |
| B-P0-2 | `pg_pool.py`、`log_schema.py`、`diagnostic_logs/store.py`、`server_log_store.py`：网关 schema 包含两张新表（合计九张）及九个相关索引；先探测、缺表才补建，受限角色可直接用已预建表。缺权限明确报迁移、worker 退避。新增 `scripts/migrations/2026-12-26-add-diagnostic-and-server-log-tables.sql`。 | 上述 restricted PG 测试在独立 PG 中先验未迁移失败，owner 连续迁移两次，再验无 schema CREATE 的角色读绑定、写报告/备注/服务日志；`test_postgres_real_transaction_and_shared_pool` 验并发与回收。均真实执行、不跳过。 |
| B-P1-1 | `log.py:89`、`diagnostic_logs/{routes.py:98,bundle.py}`：顶层安全关联 ID 不再误当学号；嵌套敏感值仍掩码。 | `test_ingested_request_ids_are_searchable_and_timestamps_are_clamped` 在管理员 API 查中含连续数字的 ID 及纯数字 ID；独立 PG 查询 `req_1234567890abcdef` 唯一命中。 |
| B-P1-2 | `log_privacy.py`、`diagnostic_logs/{bundle,store}.py`、客户端 `src/utils/diagnostics/{redaction,bundle}.ts`：日期、秒/毫秒时间戳及数值保真；明确标注的学号仍掩码，管理员备注仅清控制符、限 8192 字。 | `test_date_message_admin_note_and_original_bytes_roundtrip`、`diagnostics.spec.ts`；独立 `safe_text` 实际打印日期未改写。 |
| B-P1-3 | `diagnostic_logs/routes.py:241,356`：先验大小、解压上限和授权，原始 gzip 原子落盘，大小/摘要算同一份 raw，鉴权下载逐字节返还；详情/导出读取时再脱敏。 | 上述 roundtrip 及 `test_idempotency_and_lifecycle_through_real_session` 检查原始字节相等、磁盘 SHA 与 DB 相等、导出不回显敏感夹具、下载审计正常。 |
| B-P1-4 | `src/utils/remote_config.ts:671` 要求远端 ticker/pinned/list/confirm 四数组均合法；第一 URL 残缺则试后备，远端全残缺保留好快照。`src/app/coordinators/RemoteConfigCoordinator.ts` 只根据经验证来源刷新独立公告，确认的空清单允许撤公告。 | `remote_config_snapshot.spec.ts` 用四种残缺响应、双源失效、只剩包内/默认及之后合法撤公告；相关远端配置与协调器 specs 通过。所有远端传输用模拟，不访问真实内容源。 |
| B-P1-5 | `core/runtime_log/academic.rs` 和 `core/http_client/academic/{grades,exams,schedule}.rs` 统一 start/成功/失败，记录耗时、条数、来源/回退与闭集错误码。`src/platform/native.ts:95` 给三项 invoke 同一 traceId，Tauri 与 Harmony 进入 task-local；无上游 ID 自建，不写响应正文。 | `three_academic_fetches_emit_correlated_success_and_failure_without_body` 实际本地成功/失败请求，每项都检查 start→success、start→failure、同 trace、非空 duration、稳定码与无响应原文；`native_sensitive_log.spec.ts` 走实际 invokeNative 边界。 |
| B-P1-6 | `core/runtime_log.rs:683`：带 since 取最早未读 N 条，不带游标仍取最近 N 条；`src/utils/debug_logger.ts:97` 从 0 升序续拉，每轮最多五页，有防无进展及清空时的并发隔离。 | `cursor_pages_do_not_skip_a_500_event_burst_and_tail_query_stays_latest` + `debug_logger.spec.ts`：1…500 连续，另测 1701 条分多轮，不丢不重复。 |

| P2 | 状态、代码及验证 |
| --- | --- |
| 1 | 完成。`server_log_store.py` 归档回退统一到可写数据卷 `/data/school-verify/server-logs`，写失败计数/限频；`test_archive_fallback_volume_and_failure_counter`。 |
| 2 | 完成。`ProblemReportDialog.vue` 纯 Web 首选复制并给中文说明，不向浏览器开放原生直传。保留客户端三语；`dialog_smoke.py` 的 web/demo/guest/native/switch/settings 六场景全过。新 UI 规范以“复制”取代旧建议的“先导出”。 |
| 3 | 完成。`home_notice_center.ts` 成对移除危险块、去单个不完整标记并保留后续普通文字；非代码的残余 ** / __ 清理，代码字面量保留。`home_notice_center.spec.ts:77` 与双宽度 DOM 验证。 |
| 4 | 完成。`SettingsView.vue:186` 退出弹窗回「我的」并尝试聚焦可用账号输入；`MeView.vue:410` 未登录直接展示原有 LoginV3，保留 loginMode，默认学号密码，不导航去扫码。`boot_diagnostics.ts` 过时回写注释已改；设置用例 + dialog guest 检验。 |
| 5 | 完成。`admin/routes.py` 的 PG 失败回内存、重置来源游标；`admin-web/src/features/ops/log-terminal.tsx` 避免混页，提示一次。`test_pg_failure_restarts_memory_pagination_and_seconds_equal_ms` + `test_server_log_terminal`；浏览器故障切换用受控响应，见 §4，不等于对生产掉线演练。 |
| 6 | 完成。管理员选择未分类发 `resolution=__none__`；`diagnostic_logs/store.py` 只匹配空分类，默认无筛选不变。`test_reports_filter_uncategorized_without_excluding_all`、新 dist 撰写备注/改变分类后确实从未分类列表消失。 |
| 7 | 完成。`admin-web/src/features/diagnostic-logs/{report-detail,fields}.tsx` 关键词约 300ms 防抖；细化后的 UI 不再保留冗余 module/trace 输入框，单条详情的“完整链路”仍按 trace 过滤。`test_admin_browser_report_and_note` 对两视口断言链路和下载、导出链接。 |
| 8 | 完成。`log.py` / `admin/routes.py` 归一秒、毫秒；`diagnostic_logs/routes.py` 鉴权后按 IP 限流，默认 120 批/分，偏离服务器时间 ±10 分钟改用接收时间。`test_internal_ingest_has_per_ip_limit`、`test_ingested_request_ids_are_searchable_and_timestamps_are_clamped`、秒毫秒等价测试。 |
| 9 | 完成。跨仓产物 `sha256_zero_jwk` 现场调用 `pubkey_sha256`；`core/dispatch/system.rs:900` 把来自 web 的日志标 web，避免回环；NAS 套件只在假 docker/chown、临时目录执行 74/74。`wave3-final-browser/cross-check.json`、`debug_logger.spec.ts`、NAS JUnit。 |
| 10 | 完成。`src/styles/views/settings/diagnostics-and-panels.scoped.css` 单行标题；375/1280 两份实图。`native_sensitive_log.spec.ts:32` 从底层 mock 调实际 invokeNative，带密码/token 参数与异常原文，都未进入调试日志。 |
| 11 | 不适用，未作为“已完成缺陷”计数：交接指令写 1–12，但 `kettu-acceptance-review-1.md` 第 2.C 实际只有 1–10。未自行编造编号。 |
| 12 | 同上，原清单没有独立的第 12 项；新增用户/管理端要求单列下一节，均有独立证据。 |

## 3. UI 验收：如何复查

| 入口 | 默认看到什么；隐藏什么 | 验收 |
| --- | --- | --- |
| 学生 → 设置 → 调试 | 单行标题＋两行内说明；两个主要按钮横排。详细日志默认折起，展开才见搜索、全部/告警错误、导出/清空；模块、来源、链路、启动诊断再收进次级入口。复制含脱敏日志、启动摘要；无日志仍有可复制内容。 | 375/1280 实际 Dashboard/Settings、两按钮断言，`dialog_smoke.py` settings 验复制及筛选。 |
| 学生 → 直接上传 | 仅可选留言，无时间和 trace 输入、无技术错误码。原生可空留言直传；未登录去「我的」，纯 Web 可复制；失败中文说明和复制兜底；成功只给提交态、简洁提示、编号及两个操作。打包保留当前时间与可用 traceId。 | `dialog_smoke.py` 六场景覆盖空留言与账号切换；实图使用假回执 `R20261226-TEST0001`，不与真实本地 PG 回执混淆。 |
| 管理员 → 用户问题报告 | 搜索自动查询、状态即选即生效，其余默认收起。桌面四列、整行打开；手机是卡片，顶端不是大筛选表单。 | 375px 三条合成报告可见；前两张卡的上下边界都在 900px 视口内。1280px 表格和实际过滤、分页入口正常。 |
| 报告详情 | 留言 → 版本/平台/时间 → 状态/分类/备注 → 紧邻的保存按钮；不再分散在首尾。设备信息与运行日志初始收起，点开再看导出、下载、关键字、错误筛选、单次链路。 | 双宽度鼠标操作→保存提示→后端读回备注、版本 2 与新分类；验证保存按钮 y 在备注框下方。 |
| 管理员 → 日志终端 | 默认中文搜索、级别、时间，暂停/导出保留，高级字段折叠；翻更早历史在底部。 | 双宽度浏览器测暂停、导出、翻页、完整链路及 PG→内存后不混 ID。 |

截图目录（规范称“7 张”，逐名列了 8 张，全部提供）。下列均来自本轮对当前源码和新管理端构建的浏览器复验；每张 PNG 的字节数、尺寸、SHA-256 另见 `D:\wt\mh-log-20261226\evidence\wave3-final-screenshots.json`。保留旧版截图对照，不覆盖 Wave 1/2 原图。

| 截图（指定绝对路径） | 实际尺寸 |
| --- | --- |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-user-debug-375.png` | 375×750 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-user-debug-1280.png` | 1280×900 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-user-upload-dialog.png` | 375×750 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-user-upload-success.png` | 375×750 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-admin-list-375.png` | 375×900 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-admin-list-1280.png` | 1280×900 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-admin-detail-1280.png` | 1280×900 |
| `D:\wt\mh-log-20261226\evidence\ui-simplified-admin-log-terminal.png` | 1280×900 |

`D:\wt\mh-log-20261226\evidence\client-browser-v2.cjs` 保留了旧脚本的全部关键场景。实测：375px 模拟 −10°C 与 44px 扫码控件时单行；加粗正文无 Markdown 残标；未读数 3→2→1→0；同 ID 同时间但修订的公告重新显示；搜索、返回、全部已读与强确认分离；短详情高 214px，长详情在 375×750 为 585px、1280×900 为 648px，并能在弹窗内滚动。另有六张天气、公告短/长相关辅助实图，位于 `evidence\wave3-final-browser\`。

## 4. 独立冒烟、跨仓及真实 PG

1. **独立再做一次，不是复述单元测试。** 一次性脚本由操作系统 TEMP 运行，新建只监听 127.0.0.1 的随机端口 PG，经 `SHOW data_directory` 核实是刚创建的目录后才写；生成临时设备密钥、预置绑定，用 `MINI_HBUT_SCHOOL_VERIFY_ENABLED=false` 关闭在线核验，把合法 Ed25519 PoP 报告交给真实 FastAPI TestClient。返回 **HTTP 200**，本地回执 **R20261226-3C5AC36D**。随后打印 **safe_text: 2026-12-26 成绩页刷新失败**；用内部合成令牌投递事件，管理员按 `req_1234567890abcdef` 原值得到 **1 个 PG 精确匹配**，source=pg。最后关闭自己的连接池与私有集群。证据 `wave3-final-independent-pg.log`（完整一次性脚本位置见附录）。
2. **正式跨仓组 84 passed，0 failed，0 skipped。** 一次命令包含 test_diagnostic_logs / test_diagnostic_logs_pg / test_wave2_integration / test_server_logging / test_app_factory / test_log_redaction 六文件。用真实 Pg + 最新 Rust helper`hbut_helper_lib-1a12abb5a82822cb.exe`，先以 `--list` 确认含 `diagnostics::tests::wave2_loopback_upload`。Rust 发出的签名在 Python 验证；Python 固定格式的签名由 Rust 互验。OCR reporter 向本地网关发实际回环 HTTP；1601 条服务日志按 4 页查回，不与实时环形缓存混淆。本地回执 **R20261226-62EF1E04**；测试里的 Casdoor 故障响应是模拟的，不依赖真实 Casdoor、账号、教务或 OCR 上游。
3. **权限测试不是把测试账号设成超级用户。** 临时 owner 做幂等迁移、运行角色无 schema CREATE，凭必要表 DML 和序列 USAGE 就能完成写报告、查绑定、存与查回服务日志。权限不足时不会悄悄变成正常空列表。代码和完整 JUnit 均可逐项复查。
4. **截图证据与上传证据分开。** 带 TEST 的截图仅展示页面状态；实际回执和真实数据库证据是上两条。独立 Chromium 验证默认两个按钮与折叠状态；收口人另打开 375px 学生首屏、手机管理员清单、上传/成功界面和桌面详情核对布局。

## 5. 测试与构建总览

- 客户端 Vitest：按 `vitest.ci.config.ts` 收集 src 全部 525 个 *.spec.ts，17 组逐文件去重、交集为空，**5479 passed，0 failed，0 skipped**。`typecheck`、`check:architecture`、生产 Vite build 均退出 0，开发守卫未改宽；指向该构建的 `test:smoke:home` **31/31**。额外 dialog smoke 六场景、UI v2 双宽度均过。
- 网关：tests 下全部 67 个 test_*.py，核心 6 文件 84、其他 59 文件 1470、管理端 2 文件 2；去重 **1556 例全过**，同一组浏览器还在另一宽度复跑。NAS 另有 4 文件 **74/74**（41 文档/产物、23 shell、10 隔离彩排）。OCR/api 按本轮指定接口回归并补健康/错误信封 **51/51**；未把 OCR 仓与本波无关的其余测试、真实 MySQL/云服务描述为已跑。
- Rust：`runtime_log` 11/11；`http_client::` 267 通过、1 个显式标记为手动的性能测试；`academic` 更宽过滤 191 通过，与前者有重叠，不合计。手动性能用例已精准单跑 1/1。`hbut-helper diagnostics::` 11 通过、1 个特意要求网关环境的 loopback 用例由上面 PG 联调显式 `--ignored --exact` 运行通过。`cargo check --locked --offline -p hbut-helper --lib --no-default-features --features mobile-full,bridge` 成功。非本轮的所有 Rust targets/原生发布安装包不在此结论内。
- 管理端构建实际执行 tsc 和 Vite；为保护已有 dist，前端使用 npm --ignore-scripts **只跳过会主动递归删除 dist 的 prebuild 清理钩子**，仍真实执行 package.json 中相同 Vite production build。前后端构建均用全新输出目录、emptyOutDir=false。管理端测试与首页 smoke 分别指向全新产物，并非复用旧 build。
- 所有 pytest/Vitest 单命令 60 秒硬限；每个 pytest 均 `-B -p no:cacheprovider --basetemp=<新的目录>`。Rust 300 秒；浏览器脚本与构建另设限。测试子进程移除继承的生产 DSN/令牌，禁止 Python/Node 远连，只用临时文件/合成数据/loopback。NAS 彩排会写临时 Dockerfile，故在当前 Git 跟踪内容的独立副本上用假 docker/chown，未执行真实部署。
- **如实留痕**：首次 NAS shell 未设置 Windows 必需的 `SA_TEST_SH`，23 个跳过不计通过；显式设为 `D:\Program\Git\usr\bin\sh.exe`、从该目录运行后 23/23。首次 Rust 手动性能过滤词未匹配任何用例，0 条不计通过，改精确全名跑到 1 条。初次管理端报告用例虽绿但硬编码 dist，修正接线、按新产物重跑后方计正式结论。所有尝试都有独立日志，见附录。

## 6. 安全边界、上线前置与回退（仅供维护者操作）

1. 先备份现有数据库和持久卷；由数据库/schema owner 执行 `int-auth/scripts/migrations/2026-12-26-add-diagnostic-and-server-log-tables.sql`。按脚本头为应用角色给 schema USAGE、指定表 DML 与序列 USAGE；不必给普通运行账号 CREATE。先在隔离/预发布核实迁移、服务和降级，再由维护者决定生产上线。
2. 核对 `MINI_HBUT_DATABASE_URL` 与既有受信任绑定库；没有 PG 时核对 `MINI_HBUT_SCHOOL_VERIFY_STORE_PATH` 指向已有可持久化 SQLite，而不是新空库。数据卷 `/data/school-verify` 可写持久；可显式设置 `MINI_HBUT_DIAGNOSTIC_LOG_DIR`、`MINI_HBUT_SERVER_LOG_DIR`。上报限流变量 `MINI_HBUT_SERVER_EVENTS_PER_IP_PER_MINUTE` 默认 120，网关内部上报保持鉴权，不对公网暴露。不要在报告或日志中填入实际令牌或数据库连接串。
3. 原包下载会按要求保留收到的原始字节。旧客户端若曾遗漏脱敏，原包仍可能含私密信息。保留管理员授权、下载审计、备份 ACL 与保留期限；一般排障优先看二次脱敏后的详情/导出。旧版已经重新压缩或丢失的信息无法恢复。trace 贯穿已验的三条教务命令，不对其他命令做额外承诺；离线客户端/进程内缓冲容量等原有边界依旧有效。
4. 本次没有真机，相机/移动系统权限、真实校园网络、实际 NAS 卷/容器权限、真实 Casdoor 或正式账号未验。在预发布做实际终端抽验后再考虑上线。若回退版本，先暂停切流/写入，恢复上一已验证镜像或客户端，不直接删表、数据或旧记录；新增表及索引兼容保留，是否恢复备份由数据所有者决定。
5. **明确未 push、未 SSH/部署 NAS 或生产、未写生产库、未修改 Casdoor、未全局安装/卸载依赖**。本报告没有授权部署；下一步给 Kettu 下达“请做第 2 轮复验”。

## 附录 A. 本轮命令与执行证据

基准证据目录：`D:\wt\mh-log-20261226\evidence`；每行日志实际位于此目录。下表是 **收口人在取得唯一锁后执行的全部 52 个测试/构建进程**，不把三位开发者较早的日志混入复验结果。完整命令在附录 B；机器可读索引 `wave3-final-run-index.json`，每项另有 `wave3-final-*.result.json` 和 pytest JUnit XML。运行器 `wave3_final_suite.py`，本地离线保护在 `offline/`。共同环境：

~~~text
PYTHONDONTWRITEBYTECODE=1
WP5_PG_BIN=D:\Program\postgresql\bin
WP_INT_OCR_ROOT=D:\wt\mh-log-20261226\int-api
WP_INT_RUST_TEST_EXE=D:\wt\mh-log-20261226\cargo-target-shared\debug\deps\hbut_helper_lib-1a12abb5a82822cb.exe
WP5_BROWSER_SMOKE=1
WP5_CHROMIUM=CHROME_PATH=C:\Users\yangd\AppData\Local\ms-playwright\chromium_headless_shell-1228\chrome-headless-shell-win64\chrome-headless-shell.exe
MINI_HBUT_TEST_ADMIN_WEB=1
MINI_HBUT_TEST_BROWSER_CHANNEL=msedge
MINI_HBUT_TEST_ADMIN_WEB_DIST=D:\wt\mh-log-20261226\evidence\wave3-final-dist-admin
WP_INT_VIEWPORT=375 或 1280（浏览器两轮）
WP_INT_EVIDENCE=D:\wt\mh-log-20261226\evidence\wave3-final-browser
PLAYWRIGHT_PACKAGE=D:\Documents\C_learn\成绩查询\tauri-app\identity-platform\e2e\package.json
CARGO_TARGET_DIR=D:\wt\mh-log-20261226\cargo-target-shared
CARGO_NET_OFFLINE=true  CARGO_INCREMENTAL=0  CARGO_PROFILE_DEV_DEBUG=0  CARGO_PROFILE_TEST_DEBUG=0  CARGO_BUILD_JOBS=6
SA_TEST_SH=D:\Program\Git\usr\bin\sh.exe（NAS shell）
~~~

WP_INT_RUST_TEST_EXE 用于实际调用原生测试的网关组；MINI_HBUT_TEST_ADMIN_WEB_DIST 为最终受测路径，非 UI 组使用分支默认 dist。每个 pytest 临时目录均首次创建，不能拿同路径复跑覆盖旧证据。

| 日志文件（均在 evidence 目录） | 超时 s | 耗时 s | 退出 | 通过 / 跳过（或结果） |
| --- | ---: | ---: | ---: | --- |
| `wave3-final-admin-1280.log` | 60 | 13.79 | 0 | 2 / 0 |
| `wave3-final-admin-375.log` | 60 | 18.40 | 0 | 2 / 0 |
| `wave3-final-admin-build.log` | 160 | 16.45 | 0 | 通过（无测试计数） |
| `wave3-final-admin-fresh-1280.log` | 60 | 13.18 | 0 | 2 / 0 |
| `wave3-final-admin-fresh-375.log` | 60 | 17.21 | 0 | 2 / 0 |
| `wave3-final-api.log` | 60 | 9.60 | 0 | 51 / 0 |
| `wave3-final-arch.log` | 90 | 1.71 | 0 | 通过（无测试计数） |
| `wave3-final-browser.log` | 140 | 16.83 | 0 | 双视口断言通过；无跳过 |
| `wave3-final-build.log` | 240 | 15.03 | 0 | 通过（无测试计数） |
| `wave3-final-dialog.log` | 90 | 7.80 | 0 | 6 / 0 |
| `wave3-final-gateway-01.log` | 60 | 52.52 | 0 | 147 / 0 |
| `wave3-final-gateway-02.log` | 60 | 33.44 | 0 | 185 / 0 |
| `wave3-final-gateway-03.log` | 60 | 26.12 | 0 | 80 / 0 |
| `wave3-final-gateway-04.log` | 60 | 5.05 | 0 | 195 / 0 |
| `wave3-final-gateway-05.log` | 60 | 5.43 | 0 | 122 / 0 |
| `wave3-final-gateway-06.log` | 60 | 4.53 | 0 | 69 / 0 |
| `wave3-final-gateway-07.log` | 60 | 4.73 | 0 | 164 / 0 |
| `wave3-final-gateway-08.log` | 60 | 4.05 | 0 | 193 / 0 |
| `wave3-final-gateway-09.log` | 60 | 8.23 | 0 | 182 / 0 |
| `wave3-final-gateway-10.log` | 60 | 4.23 | 0 | 133 / 0 |
| `wave3-final-home31.log` | 360 | 152.60 | 0 | 31 / 0（真实页面场景） |
| `wave3-final-independent-pg.log` | 60 | 7.37 | 0 | 真实 PG 200、1 命中；无跳过 |
| `wave3-final-nas-docs.log` | 60 | 23.41 | 0 | 41 / 0 |
| `wave3-final-nas-rehearsal.log` | 60 | 31.93 | 0 | 10 / 0 |
| `wave3-final-nas-shell-fixed.log` | 60 | 18.88 | 0 | 23 / 0 |
| `wave3-final-nas-shell.log` | 60 | 2.07 | 0 | 0 / 23；旧尝试，不计为通过 |
| `wave3-final-pg-cross.log` | 60 | 36.19 | 0 | 84 / 0 |
| `wave3-final-rust-academic.log` | 300 | 1.61 | 0 | 191 / 1 ignored |
| `wave3-final-rust-check.log` | 300 | 1.80 | 0 | 通过（无测试计数） |
| `wave3-final-rust-helper.log` | 300 | 1.86 | 0 | 11 / 1 ignored |
| `wave3-final-rust-http.log` | 300 | 3.35 | 0 | 267 / 1 ignored |
| `wave3-final-rust-perf-real.log` | 300 | 1.70 | 0 | 1 / 0 ignored |
| `wave3-final-rust-perf.log` | 300 | 1.24 | 0 | 0 / 0 ignored；零匹配不计通过，见 perf-real |
| `wave3-final-rust-runtime.log` | 300 | 1.21 | 0 | 11 / 0 ignored |
| `wave3-final-typecheck.log` | 150 | 25.21 | 0 | 通过（无测试计数） |
| `wave3-final-vit-00.log` | 60 | 4.34 | 0 | 136 / 0（19 文件） |
| `wave3-final-vit-01.log` | 60 | 7.76 | 0 | 310 / 0（32 文件） |
| `wave3-final-vit-02.log` | 60 | 6.07 | 0 | 408 / 0（32 文件） |
| `wave3-final-vit-03.log` | 60 | 6.71 | 0 | 227 / 0（32 文件） |
| `wave3-final-vit-04.log` | 60 | 5.39 | 0 | 409 / 0（32 文件） |
| `wave3-final-vit-05.log` | 60 | 7.02 | 0 | 374 / 0（32 文件） |
| `wave3-final-vit-06.log` | 60 | 5.42 | 0 | 620 / 0（32 文件） |
| `wave3-final-vit-07.log` | 60 | 5.94 | 0 | 341 / 0（32 文件） |
| `wave3-final-vit-08.log` | 60 | 6.47 | 0 | 375 / 0（32 文件） |
| `wave3-final-vit-09.log` | 60 | 5.48 | 0 | 279 / 0（32 文件） |
| `wave3-final-vit-10.log` | 60 | 5.74 | 0 | 298 / 0（32 文件） |
| `wave3-final-vit-11.log` | 60 | 6.14 | 0 | 369 / 0（32 文件） |
| `wave3-final-vit-12.log` | 60 | 5.56 | 0 | 323 / 0（32 文件） |
| `wave3-final-vit-13.log` | 60 | 6.78 | 0 | 269 / 0（32 文件） |
| `wave3-final-vit-14.log` | 60 | 5.61 | 0 | 256 / 0（32 文件） |
| `wave3-final-vit-15.log` | 60 | 5.27 | 0 | 253 / 0（32 文件） |
| `wave3-final-vit-16.log` | 60 | 4.84 | 0 | 232 / 0（26 文件） |

## 附录 B. 可核对的实际 argv（各个分片完整展开）

下列是子进程实际 argv 的 Windows 命令行表示及 cwd。首次 mkdir 的输出目录、pytest 临时目录和 JUnit 文件在复跑时应使用新的名字，不要删除任何旧目录。

### admin-1280

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-admin-1280-fdc6ba255 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-admin-1280.xml tests/test_diagnostic_logs_ui.py tests/test_server_log_terminal.py
~~~

### admin-375

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-admin-375-ac7c5180b --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-admin-375.xml tests/test_diagnostic_logs_ui.py tests/test_server_log_terminal.py
~~~

### admin-build

~~~text
cwd: D:\wt\mh-log-20261226\int-auth\admin-web
"C:\Program Files\nodejs\npm.cmd" run build -- --outDir D:\wt\mh-log-20261226\evidence\wave3-final-dist-admin --emptyOutDir=false
~~~

### admin-fresh-1280

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-admin-fresh-1280-f78b89101 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-admin-fresh-1280.xml tests/test_diagnostic_logs_ui.py tests/test_server_log_terminal.py
~~~

### admin-fresh-375

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-admin-fresh-375-ba857f6ce --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-admin-fresh-375.xml tests/test_diagnostic_logs_ui.py tests/test_server_log_terminal.py
~~~

### api

~~~text
cwd: D:\wt\mh-log-20261226\int-api
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-api-dc364b65c --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-api.xml tests/test_diagnostic_reporting.py tests/test_cors_policy.py tests/test_health_split.py tests/test_health_build_sha.py tests/test_game_platform_routes.py::TestErrorEnvelope::test_error_envelope_contains_request_id tests/test_game_platform_routes.py::TestErrorEnvelope::test_client_request_id_is_echoed
~~~

### arch

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\npm.cmd" run check:architecture
~~~

### browser

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" D:\wt\mh-log-20261226\evidence\client-browser-v2.cjs
~~~

### build

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\npm.cmd" --ignore-scripts run build -- --outDir D:\wt\mh-log-20261226\evidence\wave3-final-dist-client --emptyOutDir=false
~~~

### dialog

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B src/utils/diagnostics/dialog_smoke.py
~~~

### gateway-01

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-01-b81410e6a --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-01.xml tests/test_admin_dashboard.py tests/test_analytics_and_stores.py tests/test_apps_registry.py tests/test_b1_deploy_bootable.py tests/test_casdoor_probes.py tests/test_config.py
~~~

### gateway-02

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-02-fe070bb92 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-02.xml tests/test_config_device_prefix.py tests/test_contract_doc_verify_shape.py tests/test_debug_exchange.py tests/test_debug_routes.py tests/test_device_proxy.py tests/test_device_revoke.py
~~~

### gateway-03

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-03-b7bee6ffe --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-03.xml tests/test_docs_gating.py tests/test_errors_envelope.py tests/test_health_routes.py tests/test_identity_v2_acceptance.py tests/test_identity_v2_migrate.py tests/test_identity_v2_rollback_drill.py
~~~

### gateway-04

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-04-fd7086423 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-04.xml tests/test_oidc_authorize.py tests/test_oidc_bridge_autotrigger.py tests/test_oidc_casdoor_compat.py tests/test_oidc_claims.py tests/test_oidc_clients.py tests/test_oidc_config.py
~~~

### gateway-05

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-05-f6c49c8a9 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-05.xml tests/test_oidc_discovery.py tests/test_oidc_keys.py tests/test_oidc_ocr_verifier.py tests/test_oidc_ocr_verifier_wiring.py tests/test_oidc_public_client.py tests/test_oidc_refresh_grant.py
~~~

### gateway-06

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-06-884df6bf4 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-06.xml tests/test_oidc_school_bridge.py tests/test_oidc_store.py tests/test_oidc_token.py tests/test_oidc_userinfo.py tests/test_oidc_wiring.py tests/test_open_sdk.py
~~~

### gateway-07

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-07-32b0966cc --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-07.xml tests/test_open_sdk_renew.py tests/test_pg_stores.py tests/test_readme_status_contract.py tests/test_remote_config_and_telemetry.py tests/test_school_campus_session.py tests/test_school_casdoor_provisioner.py
~~~

### gateway-08

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-08-80736392f --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-08.xml tests/test_school_client_golden.py tests/test_school_config.py tests/test_school_device_pop.py tests/test_school_flow_integration.py tests/test_school_login_approve.py tests/test_school_login_contract_doc.py
~~~

### gateway-09

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-09-9efa2fd83 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-09.xml tests/test_school_login_demo_guide_doc.py tests/test_school_login_demo_page.py tests/test_school_login_requests.py tests/test_school_policy.py tests/test_school_session.py tests/test_school_subject_store.py
~~~

### gateway-10

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-gateway-10-ac65b1547 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-gateway-10.xml tests/test_school_verifier.py tests/test_school_verify_contract_doc.py tests/test_school_verify_endpoint.py tests/test_school_verify_smoke.py tests/test_verified_subject.py
~~~

### home31

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\npm.cmd" run test:smoke:home
~~~

### independent-pg

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B C:\Users\yangd\AppData\Local\Temp\wave3-standalone-19c057e794e84b5c8bd1681d25d4ca57.py
~~~

### nas-docs

~~~text
cwd: D:\Program\Git\usr\bin
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-docs-db350ec46 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-nas-docs.xml C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-src-d4bu7bk0\deploy\nas\tests\test_b1_launch_doc.py C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-src-d4bu7bk0\deploy\nas\tests\test_deploy_artifacts.py
~~~

### nas-rehearsal

~~~text
cwd: D:\Program\Git\usr\bin
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-rehearsal-fe8f926e0 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-nas-rehearsal.xml C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-src-d4bu7bk0\deploy\nas\tests\test_rehearsal.py
~~~

### nas-shell-fixed

~~~text
cwd: D:\Program\Git\usr\bin
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-shell-fixed-005d587ba --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-nas-shell-fixed.xml C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-src-d4bu7bk0\deploy\nas\tests\test_b1_launch_script.py
~~~

### nas-shell

~~~text
cwd: D:\Program\Git\usr\bin
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-shell-a59d12245 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-nas-shell.xml C:\Users\yangd\AppData\Local\Temp\mh-w3-nas-src-d4bu7bk0\deploy\nas\tests\test_b1_launch_script.py
~~~

### pg-cross

~~~text
cwd: D:\wt\mh-log-20261226\int-auth
C:\Users\yangd\AppData\Local\Programs\Python\Python313\python.exe -B -m pytest -q -p no:cacheprovider --tb=short --disable-warnings --show-capture=no -o addopts= -rs --basetemp=C:\Users\yangd\AppData\Local\Temp\mh-w3-pg-cross-a783218b3 --junitxml=D:\wt\mh-log-20261226\evidence\wave3-final-pg-cross.xml tests/test_diagnostic_logs.py tests/test_diagnostic_logs_pg.py tests/test_wave2_integration.py tests/test_server_logging.py tests/test_app_factory.py tests/test_log_redaction.py
~~~

### rust-academic

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p mini-hbut-core --lib academic
~~~

### rust-check

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE check --locked --offline -p hbut-helper --lib --no-default-features --features mobile-full,bridge
~~~

### rust-helper

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p hbut-helper --lib --no-default-features diagnostics::
~~~

### rust-http

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p mini-hbut-core --lib http_client::
~~~

### rust-perf-real

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p mini-hbut-core --lib http_client::academic::teacher::teaching::tests::teacher_concurrency_measure_simulated_io -- --exact --ignored
~~~

### rust-perf

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p mini-hbut-core --lib schedule -- --ignored
~~~

### rust-runtime

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client\src-tauri
C:\Users\yangd\.cargo\bin\cargo.EXE test --locked --offline -p mini-hbut-core --lib runtime_log
~~~

### typecheck

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\npm.cmd" run typecheck
~~~

### vit-00

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/app/coordinators/RemoteConfigCoordinator.spec.ts src/components/SettingsView.spec.ts src/config/app_store_policy.spec.ts src/platform/native_sensitive_log.spec.ts src/styles/home_dashboard_contract.spec.ts src/utils/boot_diagnostics.spec.ts src/utils/campus_network_app_store.spec.ts src/utils/debug_logger.spec.ts src/utils/diagnostics/diagnostics.spec.ts src/utils/home_layout_diagnostics.spec.ts src/utils/home_notice_center.spec.ts src/utils/home_notice_read.spec.ts src/utils/i18n_coverage.spec.ts src/utils/phase1_security_contract.spec.ts src/utils/remote_config.spec.ts src/utils/remote_config_app_store.spec.ts src/utils/remote_config_gitcode_source.spec.ts src/utils/remote_config_snapshot.spec.ts src/utils/updater_app_store_gate.spec.ts
~~~

### vit-01

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/app/coordinators/GradeCoordinator.spec.ts src/app/coordinators/IdentityCoordinator.spec.ts src/app/coordinators/LifecycleCoordinator.spec.ts src/app/coordinators/NotificationCoordinator.spec.ts src/app/coordinators/accountSwitch.spec.ts src/app/coordinators/accountSwitchOnline.spec.ts src/app/coordinators/identityCoordinatorFlow.spec.ts src/app/coordinators/loginCooldown.spec.ts src/app/coordinators/loginOutcome.spec.ts src/app/coordinators/logout_game_identity_resilience.spec.ts src/app/coordinators/sessionGate.spec.ts src/app/coordinators/sessionNetworkFastFail.spec.ts src/app/coordinators/sessionOnlineState.spec.ts src/app/coordinators/startupView.spec.ts src/app/viewHostResolver.spec.ts src/components/CampusCodeView.spec.ts src/components/CampusPhotoMapView.spec.ts src/components/ClassroomView.binding.spec.ts src/components/ClassroomView.spec.ts src/components/Dashboard.spec.ts src/components/ExportCenterView.spec.ts src/components/GradeDistributionView.spec.ts src/components/MeView.spec.ts src/components/MoreModuleHostView.ios_fallback.spec.ts src/components/MoreView.profile.spec.ts src/components/SmartOrientationView.spec.ts src/components/TowerGoView.spec.ts src/components/TransactionHistory.spec.ts src/components/ViewErrorBoundary.spec.ts src/components/chaoxing_hub_ios_contract.spec.ts src/components/electricity_flow.spec.ts src/components/game-center/__tests__/points_tab.spec.ts
~~~

### vit-02

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/components/interaction_race.spec.ts src/components/library-reserve/catalog.spec.ts src/components/library-reserve/library_reserve_embed_contract.spec.ts src/components/library-reserve/reserve_panel_contract.spec.ts src/components/library-reserve/roomCatalog.spec.ts src/components/library-reserve/seatCatalog.spec.ts src/components/offline_nocache_contract.spec.ts src/components/templates/TModal.spec.ts src/components/towergo/useTowerGoMap.spec.ts src/composables/certProbe.spec.ts src/composables/useChaoxingCheckin.spec.ts src/composables/useLiquidDockPhysics.spec.ts src/composables/useModalOverlay.spec.ts src/composables/useViewportBreakpoint.spec.ts src/config/accessible_view.spec.ts src/config/allowed_domains.spec.ts src/config/harmony_store_compliance.spec.ts src/config/role_capabilities.spec.ts src/domain/calendarDay.spec.ts src/domain/classroomSlot.spec.ts src/domain/courseLocation.spec.ts src/domain/electricity.spec.ts src/domain/examAgenda.spec.ts src/domain/examTime.spec.ts src/domain/grades.spec.ts src/domain/meterUsage.spec.ts src/domain/studyPlan.spec.ts src/features/academic/academicRequests.spec.ts src/features/academic/academicSession.spec.ts src/features/academic/teachingEvaluation.spec.ts src/features/academic/useClassroomDeadline.spec.ts src/features/academic/useTeachingEvaluation.spec.ts
~~~

### vit-03

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/features/academic/visibleRetry.spec.ts src/features/ai/aiBridge.spec.ts src/features/ai/chat-model.spec.ts src/features/ai/useAiSessions.spec.ts src/features/appCenter/AppCenterView.spec.ts src/features/appCenter/appCatalog.spec.ts src/features/appCenter/appCenterNavigation.spec.ts src/features/appCenter/components/AppDetailModal.spec.ts src/features/appCenter/components/HomeRecommendedApps.spec.ts src/features/appCenter/rememberedApps.spec.ts src/features/appCenter/useAppCenterCatalog.spec.ts src/features/appCenter/windowBridge.spec.ts src/features/campus-guide/api/normalize.spec.ts src/features/campus-guide/api/phase2-normalize.spec.ts src/features/campus-guide/api/sign.spec.ts src/features/campus-guide/api/wisdom_client_timeout.spec.ts src/features/campus-guide/map/marker-dodge.spec.ts src/features/campus-guide/map/polyline-decoder.spec.ts src/features/campus-guide/services/navigation-service.spec.ts src/features/campus-guide/utils/geo.spec.ts src/features/campus-map/campus_map_contract.spec.ts src/features/campus-map/composables/usePhotoMapViewport.spec.ts src/features/campus-map/data/courseBuilding.spec.ts src/features/campus-map/useCampusMap.spec.ts src/features/chaoxing/composables/useChaoxingCourseList.spec.ts src/features/chaoxing/composables/useChaoxingCourseNav.spec.ts src/features/chaoxing/composables/useChaoxingTasks.spec.ts src/features/chaoxing/utils/normalize.spec.ts src/features/electricity/ElectricityMeterCard.spec.ts src/features/electricity/dormTree.spec.ts src/features/electricity/meterHistory.spec.ts src/features/forum/utils/format.spec.ts
~~~

### vit-04

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/features/forum/utils/media.spec.ts src/features/forum/utils/polls.spec.ts src/features/home/agenda.spec.ts src/features/home/agendaNow.spec.ts src/features/home/agendaQuestion.spec.ts src/features/home/homeCatalog.spec.ts src/features/home/homeInsights.spec.ts src/features/home/homeRoutine.spec.ts src/features/home/quickEntries.spec.ts src/features/home/serviceGlyphs.spec.ts src/features/home/studyPeriods.spec.ts src/features/home/useAgendaScrub.spec.ts src/features/home/weatherData.spec.ts src/features/home/workspaceOrder.spec.ts src/features/identity/authHistoryErrors.spec.ts src/features/identity/authHistoryRegression.spec.ts src/features/identity/authHistoryViewRegression.spec.ts src/features/identity/components/identityComponents.contract.spec.ts src/features/identity/dataAuthzErrors.spec.ts src/features/identity/deviceBinding.spec.ts src/features/identity/identityIntentStore.spec.ts src/features/identity/identityIssuers.spec.ts src/features/identity/identitySecurityContract.spec.ts src/features/identity/identitySessionEvents.spec.ts src/features/identity/learningDataConsent.spec.ts src/features/identity/oidc/oidcErrors.spec.ts src/features/identity/oidc/oidcFlow.spec.ts src/features/identity/qr/decodeIdentityQrImage.spec.ts src/features/identity/qr/identityQrCrossDeviceFlow.spec.ts src/features/identity/qr/identityQrScanState.spec.ts src/features/identity/qr/parseIdentityQr.spec.ts src/features/identity/v2/identityV2Errors.spec.ts
~~~

### vit-05

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/features/identity/v2/identityV2Flow.spec.ts src/features/identity/v2/rebindCode.spec.ts src/features/mini_app_host/containerBridge.spec.ts src/features/more/useModuleAccess.spec.ts src/features/more/useModuleDocument.spec.ts src/features/more/usePlaygroundPanel.spec.ts src/features/notification/backgroundSync.spec.ts src/features/notification/notificationActivity.spec.ts src/features/schedule/components/ScheduleAddArrangementDialog.spec.ts src/features/schedule/components/ScheduleAddCourseDialog.spec.ts src/features/schedule/components/ScheduleCourseDetail.spec.ts src/features/schedule/components/ScheduleEventDetail.spec.ts src/features/schedule/components/ScheduleManageCoursesDialog.spec.ts src/features/schedule/composables/useScheduleData_snapshot.spec.ts src/features/schedule/composables/useScheduleData_visibility.spec.ts src/features/schedule/composables/useScheduleEventData.spec.ts src/features/schedule/composables/useScheduleEventDetail.spec.ts src/features/schedule/composables/useScheduleEvents.spec.ts src/features/schedule/composables/useScheduleExamData.offline.spec.ts src/features/schedule/composables/useScheduleExamData.spec.ts src/features/schedule/composables/useScheduleImport.spec.ts src/features/schedule/composables/useScheduleSemester.spec.ts src/features/schedule/composables/useScheduleSessionRecovery.spec.ts src/features/schedule/composables/useScheduleSync.spec.ts src/features/schedule/composables/useScheduleTarget.spec.ts src/features/schedule/schedule_card_title_wrap.spec.ts src/features/schedule/schedule_conflict_display.spec.ts src/features/schedule/schedule_conflict_setting.spec.ts src/features/schedule/schedule_editor_wiring.spec.ts src/features/schedule/schedule_grid_event_layer.spec.ts src/features/schedule/schedule_grid_exam_layer.spec.ts src/features/schedule/schedule_grid_lines.spec.ts
~~~

### vit-06

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/features/schedule/schedule_interaction_854.spec.ts src/features/schedule/schedule_week_visual_contract.spec.ts src/features/schedule/utils/blankSelection.spec.ts src/features/schedule/utils/calendarEvents.spec.ts src/features/schedule/utils/eventTypes.spec.ts src/features/schedule/utils/examTypes.spec.ts src/features/schedule/utils/exportCenterSchedule.spec.ts src/features/schedule/utils/globalClassSchedule.spec.ts src/features/schedule/utils/importColors.spec.ts src/features/schedule/utils/importCommit.spec.ts src/features/schedule/utils/importConflict.spec.ts src/features/schedule/utils/importDiagnostics.spec.ts src/features/schedule/utils/importMerge.spec.ts src/features/schedule/utils/importParser.spec.ts src/features/schedule/utils/importPipeline.spec.ts src/features/schedule/utils/importPreview.spec.ts src/features/schedule/utils/importPrompt.spec.ts src/features/schedule/utils/layout.spec.ts src/features/schedule/utils/semester.spec.ts src/features/schedule/utils/teacherQuery.spec.ts src/features/schedule/utils/timeGeometry.spec.ts src/features/schedule/utils/timelineLayout.spec.ts src/features/schedule/utils/weeks.spec.ts src/features/school_login/SchoolLoginEntry.spec.ts src/features/school_login/scanResult.spec.ts src/features/school_login/schoolLogin.spec.ts src/features/teacher/__tests__/normalizeTeacherData.spec.ts src/features/teacher/__tests__/teacherApi_singleflight.spec.ts src/features/teacher/__tests__/teacherCampusCode.spec.ts src/features/teacher/__tests__/teacherOneCode.spec.ts src/features/teacher/__tests__/teacherProfile.spec.ts src/features/teacher/__tests__/teacherSnapshotStore.spec.ts
~~~

### vit-07

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/features/teacher/__tests__/teacher_cache_ttl.spec.ts src/features/teacher/__tests__/teacher_exams.spec.ts src/features/teacher/__tests__/teacher_exams_reminders.spec.ts src/features/teacher/__tests__/teacher_notification_readonly.spec.ts src/features/teacher/__tests__/teacher_reminder_scope.spec.ts src/features/teacher/__tests__/teacher_scope.spec.ts src/features/teacher/__tests__/teacher_sync_status.spec.ts src/features/teacher/__tests__/teacher_teaching.spec.ts src/features/teacher/__tests__/teacher_teaching_error_kind.spec.ts src/features/teacher/__tests__/useTeacherHome.spec.ts src/features/teacher/composables/useTeacherChaoxingWebview.spec.ts src/features/teacher/utils/teacher_semesters.spec.ts src/platform/adapters/capacitor.spec.ts src/platform/adapters/harmony.spec.ts src/platform/adapters/tauri.spec.ts src/platform/adapters/web.spec.ts src/platform/background_check_contract.spec.ts src/platform/capacitor/widget.spec.ts src/platform/capacitor/widget_native_android.spec.ts src/platform/capacitor/widget_theme_mode.spec.ts src/platform/deep_link.spec.ts src/platform/deep_link_config_contract.spec.ts src/platform/notification_actions.spec.ts src/platform/overlayBack.spec.ts src/platform/runtime.spec.ts src/platform/tauri_invoke_args_contract.spec.ts src/stores/__tests__/auth_role.spec.ts src/stores/__tests__/phase4_stores.spec.ts src/styles/bottom_tab_bar_safe_area.spec.ts src/styles/dark-preset.spec.ts src/styles/liquid_glass_primitives.spec.ts src/styles/safe_area_top_contract.spec.ts
~~~

### vit-08

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/styles/tailwind_max_width_contract.spec.ts src/styles/wide_shell_contract.spec.ts src/utils/_sdk_core.spec.ts src/utils/_sdk_game_network_status.spec.ts src/utils/_sdk_hbut_stack_integration.spec.ts src/utils/_sdk_host_origin_failclosed.spec.ts src/utils/_sdk_legacy_fidelity.spec.ts src/utils/_sdk_modes.spec.ts src/utils/_sdk_p1_contract.spec.ts src/utils/_sdk_request_id.spec.ts src/utils/_sdk_standalone_boundary.spec.ts src/utils/_sdk_submit.spec.ts src/utils/academicNotification.spec.ts src/utils/academic_session_expiry_contract.spec.ts src/utils/academic_views_surface_contract.spec.ts src/utils/ai_model_unavailable_contract.spec.ts src/utils/ai_view_boot_contract.spec.ts src/utils/android_launcher_icon_contract.spec.ts src/utils/android_network_security_contract.spec.ts src/utils/android_sdk_setup_contract.spec.ts src/utils/android_widget_contract.spec.ts src/utils/api_offline_fastfail.spec.ts src/utils/api_reliability.spec.ts src/utils/app_i18n.spec.ts src/utils/app_motion_contract.spec.ts src/utils/app_shell_scroll_contract.spec.ts src/utils/apple_app_update.spec.ts src/utils/axios_adapter/schedule_event.spec.ts src/utils/backend_defaults_contract.spec.ts src/utils/backend_endpoints.spec.ts src/utils/backend_failover.spec.ts src/utils/background_notification.spec.ts
~~~

### vit-09

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/boot_diagnostics_inline_contract.spec.ts src/utils/boot_inline_probe.spec.ts src/utils/boot_splash_hold.spec.ts src/utils/bridge_auth.spec.ts src/utils/bridge_media_capability.spec.ts src/utils/cache_warmup.spec.ts src/utils/calendar_session_swr_contract.spec.ts src/utils/campus_code_refresh.spec.ts src/utils/campus_goal_fixes_contract.spec.ts src/utils/campus_guide_bridge_contract.spec.ts src/utils/campus_network_contract.spec.ts src/utils/campus_probe.spec.ts src/utils/capture_service.spec.ts src/utils/chaoxing_class_home_contract.spec.ts src/utils/chaoxing_class_relogin_contract.spec.ts src/utils/chaoxing_inbox_channel.spec.ts src/utils/chaoxing_login_helper.spec.ts src/utils/chaoxing_reserve_contract.spec.ts src/utils/chaoxing_sso_session_contract.spec.ts src/utils/classroom_result.spec.ts src/utils/classroom_snapshot.spec.ts src/utils/cloud_sync_data_integrity.spec.ts src/utils/cloud_sync_exam_restore.spec.ts src/utils/cloud_sync_failover.spec.ts src/utils/cloud_sync_grades_authority_contract.spec.ts src/utils/cloud_sync_payload_contract.spec.ts src/utils/cloud_sync_teacher_role.spec.ts src/utils/clumsy_bird_hbut_experience.spec.ts src/utils/clumsy_bird_hbut_sdk_migration.spec.ts src/utils/codeql_layering_contract.spec.ts src/utils/config_editor_backend_groups.spec.ts src/utils/coordinate.spec.ts
~~~

### vit-10

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/copy_text.spec.ts src/utils/course_color.spec.ts src/utils/credential_storage_migrate.spec.ts src/utils/dark_mode_round2_contrast.spec.ts src/utils/debug_bridge.spec.ts src/utils/demoAcademicTime.spec.ts src/utils/dependency_audit_contract.spec.ts src/utils/desktop_close_behavior_contract.spec.ts src/utils/dev_verification_seams_contract.spec.ts src/utils/dorm_selection.spec.ts src/utils/electricity_month_series.spec.ts src/utils/electricity_usage_ui.spec.ts src/utils/exam_realtime_refresh_contract.spec.ts src/utils/exams_signature_contract.spec.ts src/utils/export_center_dark_contrast.spec.ts src/utils/forum_api.spec.ts src/utils/forum_backend_failover.spec.ts src/utils/forum_cache.spec.ts src/utils/forum_view_identity_contract.spec.ts src/utils/game_catalog_frozen.spec.ts src/utils/game_center/api_reexport_contract.spec.ts src/utils/game_center/auth_retry.spec.ts src/utils/game_center/drift.spec.ts src/utils/game_center/global_rank.spec.ts src/utils/game_center/identity_sync.spec.ts src/utils/game_center/panel_points_sync.spec.ts src/utils/game_center/points.spec.ts src/utils/game_center/quick_entries.spec.ts src/utils/game_center/request_id.spec.ts src/utils/game_center_app_version_stamp.spec.ts src/utils/game_center_backend_failover.spec.ts src/utils/game_center_canary.spec.ts
~~~

### vit-11

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/game_center_canary_typo.spec.ts src/utils/game_center_canary_wiring.spec.ts src/utils/game_center_capabilities.spec.ts src/utils/game_center_envelope_error_priority.spec.ts src/utils/game_center_flags.spec.ts src/utils/game_center_guest_identity.spec.ts src/utils/game_center_host_bridge.spec.ts src/utils/game_center_install_id.spec.ts src/utils/game_center_launch.spec.ts src/utils/game_center_leaderboard.spec.ts src/utils/game_center_legacy_rank_context_migration.spec.ts src/utils/game_center_module_env.spec.ts src/utils/game_center_module_env_host_fallback.spec.ts src/utils/game_center_origin_policy.spec.ts src/utils/game_center_p0_identity.spec.ts src/utils/game_center_service_origin.spec.ts src/utils/game_center_wiring_contract.spec.ts src/utils/game_rank_rankapi_failclosed.spec.ts src/utils/grade_distribution.spec.ts src/utils/grade_distribution_home_contract.spec.ts src/utils/grade_distribution_pending.spec.ts src/utils/grade_distribution_prefill_contract.spec.ts src/utils/grade_distribution_query.spec.ts src/utils/grade_domain_contract.spec.ts src/utils/grade_navigation_contract.spec.ts src/utils/grade_teacher_async_contract.spec.ts src/utils/grade_view_header_contract.spec.ts src/utils/hard_reload_guard.spec.ts src/utils/hbut_2048_sdk_migration.spec.ts src/utils/hbut_gomoku_client_version.spec.ts src/utils/hbut_gomoku_relay_rebind_contract.spec.ts src/utils/hbut_gomoku_request_id.spec.ts
~~~

### vit-12

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/hbut_gomoku_trust_contract.spec.ts src/utils/hbut_match3_game.spec.ts src/utils/hbut_match3_rank_contract.spec.ts src/utils/hbut_match3_sdk_migration.spec.ts src/utils/hbut_memory_match_game.spec.ts src/utils/hbut_memory_match_rank_contract.spec.ts src/utils/hbut_memory_match_sdk_migration.spec.ts src/utils/hbut_miner_game.spec.ts src/utils/hbut_miner_rank_contract.spec.ts src/utils/hbut_miner_sdk_migration.spec.ts src/utils/hbut_monopoly_game.spec.ts src/utils/hbut_monopoly_rank_contract.spec.ts src/utils/hbut_monopoly_sdk_migration.spec.ts src/utils/hbut_parking_game.spec.ts src/utils/hbut_parking_rank_contract.spec.ts src/utils/hbut_parking_sdk_migration.spec.ts src/utils/hbut_stack_game.spec.ts src/utils/hbut_stack_rank_contract.spec.ts src/utils/hecheng_hugongda_rank_contract.spec.ts src/utils/hecheng_hugongda_rank_error.spec.ts src/utils/hecheng_hugongda_sdk_migration.spec.ts src/utils/home_module_sessions.spec.ts src/utils/home_search.spec.ts src/utils/home_today_timeline_layout_contract.spec.ts src/utils/icon_font_subset_contract.spec.ts src/utils/identity_access_token.spec.ts src/utils/identity_device_token.spec.ts src/utils/identity_legacy_retired.spec.ts src/utils/identity_oidc_token.spec.ts src/utils/identity_sign_canonical.spec.ts src/utils/identity_silent_session.spec.ts src/utils/identity_token_provider.spec.ts
~~~

### vit-13

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/identity_v2_dev_seam.spec.ts src/utils/ios_camera_usage_patch.spec.ts src/utils/ios_deep_link_scheme_patch.spec.ts src/utils/ios_launcher_icon_contract.spec.ts src/utils/ios_local_networking_patch.spec.ts src/utils/ios_location_usage_patch.spec.ts src/utils/ios_select_theme_contract.spec.ts src/utils/ios_testflight_workflow_contract.spec.ts src/utils/jump_out_hbut_sdk_migration.spec.ts src/utils/legacy_background_migration.spec.ts src/utils/library_reserve_home_contract.spec.ts src/utils/liquid_glass_lens.spec.ts src/utils/local_cache_storage.spec.ts src/utils/local_reminder_scheduler.spec.ts src/utils/login_error_display_contract.spec.ts src/utils/login_errors.spec.ts src/utils/login_role.spec.ts src/utils/login_success_channel_contract.spec.ts src/utils/markdown_runtime_contract.spec.ts src/utils/me_quick_links_contract.spec.ts src/utils/moduleAccess.spec.ts src/utils/module_artifact_pipeline.spec.ts src/utils/module_center.spec.ts src/utils/module_controlled_request.spec.ts src/utils/module_dev_loopback_contract.spec.ts src/utils/module_fetch_wiring_contract.spec.ts src/utils/module_grant_no_escalation.spec.ts src/utils/module_isolation_contract.spec.ts src/utils/module_publisher_manifest_contract.spec.ts src/utils/module_signing_error_i18n.spec.ts src/utils/module_t07_closeout_contract.spec.ts src/utils/module_t07_contract.spec.ts
~~~

### vit-14

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/more_modules/cdn_guard.spec.ts src/utils/more_modules/frame_sandbox.spec.ts src/utils/more_modules/launch_url.spec.ts src/utils/more_modules/manifest_signature_passthrough.spec.ts src/utils/more_modules/module_storage.spec.ts src/utils/more_modules_resilience.spec.ts src/utils/more_panel_module_contract.spec.ts src/utils/more_panel_points_auth_contract.spec.ts src/utils/msi_installer_contract.spec.ts src/utils/night_mode.spec.ts src/utils/notification_delivery_contract.spec.ts src/utils/notification_event_ledger.spec.ts src/utils/notification_monitor_concurrency.spec.ts src/utils/notify_inbox_baseline.spec.ts src/utils/nsis_installer_contract.spec.ts src/utils/p0_multi_module_contract.spec.ts src/utils/performance_request_contract.spec.ts src/utils/personal_reminder_plan.spec.ts src/utils/personal_reminder_store.spec.ts src/utils/phase2a_bridge_runtime_contract.spec.ts src/utils/phase3_architecture_contract.spec.ts src/utils/phase4_application_cache_contract.spec.ts src/utils/portal_account.spec.ts src/utils/pr_gate_contract.spec.ts src/utils/privacy_about_ui_contract.spec.ts src/utils/ranking_view_contract.spec.ts src/utils/release_readiness_contract.spec.ts src/utils/remembered_username.spec.ts src/utils/restore_website_cdn_assets_contract.spec.ts src/utils/sample_module_parse.spec.ts src/utils/scheduleDemoIsolation.spec.ts src/utils/schedule_drawer_dark_mode_contract.spec.ts
~~~

### vit-15

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/schedule_offline_banner_contract.spec.ts src/utils/schedule_prefetch_lock_guard.spec.ts src/utils/schedule_prefetch_order.spec.ts src/utils/schedule_upload_endpoint.spec.ts src/utils/schedule_visibility.spec.ts src/utils/schedule_visibility_outlets.spec.ts src/utils/school_inbox_content.spec.ts src/utils/school_verify.spec.ts src/utils/school_website_back_contract.spec.ts src/utils/school_website_embed.spec.ts src/utils/semester_fast_path.spec.ts src/utils/semester_fast_path_contract.spec.ts src/utils/service_health_shape.spec.ts src/utils/service_stats_dark_contrast.spec.ts src/utils/service_stats_view_contract.spec.ts src/utils/session_credential_detection_contract.spec.ts src/utils/session_credentials.spec.ts src/utils/session_flags.spec.ts src/utils/shell_hotfix.spec.ts src/utils/smart_orientation_entry_contract.spec.ts src/utils/statistics_environment.spec.ts src/utils/student_info_offline_contract.spec.ts src/utils/study_deadlines.spec.ts src/utils/submit_testflight_contract.spec.ts src/utils/teacher_academic_query_contract.spec.ts src/utils/teacher_readonly_allowlist_contract.spec.ts src/utils/teaching_eval_contract.spec.ts src/utils/tencent_map_csp_contract.spec.ts src/utils/tencent_map_loader.spec.ts src/utils/test_account.spec.ts src/utils/testflight_test_account_contract.spec.ts src/utils/theme-bridge.spec.ts
~~~

### vit-16

~~~text
cwd: D:\wt\mh-log-20261226\int-client\apps\client
"C:\Program Files\nodejs\node.EXE" node_modules/vitest/vitest.mjs run --config vitest.ci.config.ts --maxWorkers=3 --reporter=dot src/utils/towergo_api.spec.ts src/utils/towergo_bridge_contract.spec.ts src/utils/towergo_home_contract.spec.ts src/utils/towergo_location_log.spec.ts src/utils/towergo_map.spec.ts src/utils/ui_settings.spec.ts src/utils/updater_channel.spec.ts src/utils/updater_download_sources.spec.ts src/utils/usage_tracking_contract.spec.ts src/utils/weather_visuals.spec.ts src/utils/website_appstore_cta_contract.spec.ts src/utils/website_demo_bridge.spec.ts src/utils/website_demo_fa_icons_contract.spec.ts src/utils/website_game_modules_contract.spec.ts src/utils/website_game_text_safety.spec.ts src/utils/widgetAppearance.spec.ts src/utils/widget_bridge.spec.ts src/utils/widget_snapshot_bench.spec.ts src/utils/widget_snapshot_mask_a11y.spec.ts src/utils/widget_snapshot_pickRows.spec.ts src/utils/widget_snapshot_rolling_index.spec.ts src/utils/widget_snapshot_schedule_index.spec.ts src/utils/widget_snapshot_schema.spec.ts src/utils/widget_snapshot_week_anchor.spec.ts src/utils/windows_release_dry_run_contract.spec.ts src/utils/windows_taskbar_icon_contract.spec.ts
~~~
