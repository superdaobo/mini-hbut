# 狐工游乐场：集成本地验收

本次从主仓 origin/main（4dfa0014d）集成 SDK / registry 契约、共享 kit、跨域 BFF、10 个游戏开发分支、大厅及三份调研。此记录是**本地技术验收，不是生产上线证明**。没有部署、操作真实账户或向生产写数据。

## 验证的边界

- 官网独立静态入口 `/playground/` 与游戏只加载同源签名发布清单的固定路径，NAS BFF 仅服务 API。一次性票据交换得到的 `wbs_` 只在父页内存；子页使用独立、校验 source/origin/游戏/版本的父 RPC。原生同应用入口仍使用原 host 协议。两款保留游戏的源目录与基线无差异；独立 SDK 打包传输、父页 44px 移动控件样式不要求在原游戏放登录凭据。
- 浏览器用真实无头 Chrome、真实双 origin BFF 与发布产物，身份和成绩服务是**本地合成夹具**。使用未签名模式构建，再以临时测试私钥仅在本机签署测试清单；没有使用发布私钥或伪造游戏完成事件。调试接口仅观察，不写状态、不改游戏时间。旧版合成用同一 DOM 和物理局跨四次真实时间段。
- 12 款 × 6 个视口 = **72 组**。共 **1,940 次**画面边界采样，无越界、浏览器异常和外部网络请求。新版断点检查共享 kit；保留两款按可见棋盘及控件几何检查，未往原游戏注入调试接口。短局可合法重新开始；每款累计真实交互 ≥20 秒，不代表每一短局都 ≥20 秒。
- 11 款计分游戏收到了合成服务的实际结算回执。9 个旧游戏刷新官方协议的本地成绩榜；2 个新游戏不以旧榜或全站 XP 冒充本游戏分数。五子棋同屏对局自然胜出，没有单人结算和单人榜。原无操作记忆牌超时曾误发零分结算，现经过实际计时回归，零操作不写账。

| 游戏 ID | 输入 | 真实游玩秒 | 画面采样 | 赛后检查 |
|---|---:|---:|---:|---|
| hecheng_hugongda | 95 | 84.8 | 321 | 94 次接住落子，刷新成绩 1220 |
| hbut_2048 | 1736 | 20.0 | 6 | 刷新成绩 580 |
| hbut_stack | 76 | 20.1 | 211 | 刷新最高分 200 |
| jump_out_hbut | 35 | 25.2 | 160 | 刷新最高分 73 |
| clumsy_bird_hbut | 63 | 34.1 | 201 | 刷新最高分 151 |
| hbut_match3 | 105 | 20.9 | 127 | 刷新最高分 3269 |
| hbut_miner | 18 | 30.0 | 174 | 刷新最高分 275 |
| hbut_parking | 148 | 20.0 | 161 | 24 关，刷新成绩 237611 |
| hbut_memory_match | 112 | 33.3 | 196 | 刷新最高分 360 |
| hbut_gomoku | 10 | 20.3 | 116 | 对战专区，终局不发个人结算 |
| hbut_campus_dash | 16 | 21.6 | 128 | 新作回执；本游戏正式榜未开放 |
| hbut_fox_trap | 34 | 21.4 | 139 | 新作回执；本游戏正式榜未开放 |

## 复现

1. 采用 Node 与已锁定的依赖；将 `MODULE_OUTPUT_ROOT` 指至测试机上的临时目录，`MODULE_SOURCE_CHANNEL=main`、`MODULE_VERSION=2026122701`。逐一执行 `node scripts/build_website_modules.mjs --modules=<game_id>`。同一目录积累上述 12 包并核对签名清单；原始 `hugongda_escape` 仍禁用，`hbut_monopoly` 不在大厅。完整 SDK SHA 与模块 metadata 来自正式打包脚本。
2. 在 `apps/client` 运行 `npm run check:architecture`、`npx vue-tsc --noEmit`，以及 `npx vitest run --maxWorkers=3 hbut_ clumsy_bird_ jump_out_ website_game_ _sdk game_catalog_frozen game_center_host_bridge usePlaygroundPanel`。结果：架构守卫全部通过，类型零错误，**42 文件 / 499 断言通过**；共享游玩工具 **14/14**。对齐 OCR 后端发布分支的 registry 后，前后端 12 游戏、2 新 manifest 契约一致。
3. `website-next` 从源码同步 app-demo、构建 Next 导出，运行 `npm run verify:docs`、`node scripts/check-arcade-export.mjs dist public/app-demo/index.html` 和 `npm run verify:budget`。文档核验 34 路由 / 419 源路径、Next 37/37；大厅导出 23 文件、62,287 字节、12 封面、官网首屏与 app-demo 零启动导入。原下载镜像详情改为打开时加载并实测链接；未放宽预算。实测 Brotli 移动 541.8 / 570KB，桌面 745.7 / 750KB（gzip 889.4 / 920KB）。
4. 设置 `FOX_BUILT_MODULES` 为上述产物目录，`FOX_WEBSITE_DIST` 为 Next 的 dist，`FOX_INTEGRATION_EVIDENCE` 为本地截图目录。在 `website/open-platform` 运行 `node --test --test-timeout=55000 --test-concurrency=4 tests/*.test.js`，**46/46，通过，无跳过**（包含无操作真实超时及下载镜像交互）。其余各游戏运行 `node tests/full-arcade-play.mjs <id>`；合成单独运行 `node tests/full-arcade-legacy-journey.mjs`，以 `play` 分段等待自然结束、再 `stop`，不重建页面或改时钟。输出 JSON / PNG 本地留存，不提交媒体。各游戏三轮调参与原始证据分别见该任务的 RESULT。
5. 后端 B1 另有 251 个目标测试、真实 PostgreSQL 17.6 的 30/30 测试记录；其中双写配置关闭，这与本地浏览器的夹具结果分开计算，对双写开启不做推论。

## 发布前的硬阻断

现有后端 `a37f6a3` 正向旧榜入队只看结算状态和全局双写开关，不足以证明新游戏永不投影。BFF 对两个新作的**开局与结算**均从固定上游检查元数据：明确全局双写关闭，或未来确认支持逐游戏过滤，才可放行；否则 HTTP 503，且不会转发开局票据请求或局结算。隔离测试覆盖开局后配置改变、旧游戏可玩和真实过滤能力的协议形状。不要为放行新作关闭全局双写。Kettu 应先让 OCR 真正按 registry 过滤，测试开启双写时老榜仍正常、新游戏不入旧榜，再补正式按游戏成绩榜。未实现前新作榜应明确 501；不得将本地模拟回执、全站 XP 或 GitHub 绿灯作为生产放行证据。
