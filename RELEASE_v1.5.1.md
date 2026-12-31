# Mini-HBUT v1.5.1 更新说明

发布日期：2027-01-01

---

## ✨ 版本概览

相对 [v1.5.0](https://github.com/superdaobo/mini-hbut/releases/tag/v1.5.0)，本次是 **1.5.1 功能完善与体验打磨更新**，重点覆盖 **AI 校园助手 Codex 风格工作台升级、首页一键扫码与昼夜校园背景、课表与考试日程同步修复、湖工游乐场原生容器与大厅改版、GitCode 下载镜像加速、应急增量热修底座，以及诊断反馈、本地 MCP 与鸿蒙工程底座推进**。

本版本主要完成：

1. **AI 校园助手重构升级**：后端流式输出与语音管道重构，界面 1:1 升级为 Codex 风格工作台，修复长输入断流、流式思维链误截断、中文公式渲染、双引擎 TTS 朗读与 iOS 抽屉安全区遮挡。
2. **首页扫码、昼夜背景与课表修复**：首页通知旁新增一键扫码入口，iOS 支持全画面实时扫码与多码选择；换上湖工大图书馆日暮景与巡司河致远亭昼夜背景并修复跨天闪屏与单手裁切；修复课表首屏排考同步、三种首页布局按实际时间合并考试与当天日程，以及校园地图缩放拖动越界。
3. **湖工游乐场改版与原生全屏容器**：海报大厅与十余款校园小游戏界面精简重构，iOS/Android/Windows 新增零 IPC 原生受控全屏容器、液态玻璃胶囊与自动登录闭环；应用中心目录改为完全由云端决定。
4. **下载加速与应急增量热修**：客户端更新优先使用已就绪的 GitCode 镜像线路并保留原线路兜底；为 Windows 与 Android 直发版新增经用户同意并签名校验的主界面应急增量热修与异常启动回退机制。
5. **通知、隐私诊断与本地 MCP**：精简首页天气与通知已读跟踪，升级隐私安全的问题反馈与全链路追踪诊断；新增独立分发的可选本机课表/排考只读 MCP 工具。
6. **跨平台工程、鸿蒙与官网底座**：抽取不依赖 Tauri 的 Rust 内核 `mini-hbut-core`，落地 HarmonyOS NEXT Stage 模型工程与上架合规校验流水线；打通发版自动并行 TestFlight 与 App Store 正式版发布流程，并全量刷新官网文档。

完整变更：[v1.5.0...v1.5.1](https://github.com/superdaobo/mini-hbut/compare/v1.5.0...v1.5.1)

---

## 🤖 AI 校园助手工作台升级

- **Codex 风格工作台**：重构校园助手后端流式输出与语音管道，客户端界面升级为 Codex 风格工作台，修复长输入断流与会话管理异常。
- **渲染与朗读修复**：修复流式输出过程中思维链被误截断的问题，完善中文 KaTeX 数学公式渲染，并在回复栏接入双引擎 TTS 朗读。
- **移动端适配**：修复 iOS 侧边抽屉安全区遮挡与边界交互问题。

关联：[#1587](https://github.com/superdaobo/mini-hbut/issues/1587) / [PR #1588](https://github.com/superdaobo/mini-hbut/pull/1588) / [PR #1589](https://github.com/superdaobo/mini-hbut/pull/1589)

---

## 🏠 首页、扫码与课表体验修复

### 一键扫码与 iOS 原生全画面扫码

- 首页通知旁新增一键扫码入口，扫码弹窗与搜索问答改为按需加载以控制首屏体积（[#1566](https://github.com/superdaobo/mini-hbut/issues/1566)）。
- iOS 新增全画面实时扫码与多码选择，支持扫码预览网址与纯文本，并补齐相机/相册权限说明与相册可识别码制，修复扫码闪退与窄屏底栏布局问题（[#1567](https://github.com/superdaobo/mini-hbut/issues/1567) / [PR #1561](https://github.com/superdaobo/mini-hbut/pull/1561) / [PR #1571](https://github.com/superdaobo/mini-hbut/pull/1571)）。

### 湖工大昼夜背景与首页布局

- 首页背景换装湖工大图书馆日暮景与巡司河致远亭实景，并按昼夜缓存、新图就绪后平滑切换（[#1568](https://github.com/superdaobo/mini-hbut/issues/1568)）。
- 修复单手布局下背景图局限在右下小窗的问题，改为顶部整片铺满展示（[PR #1586](https://github.com/superdaobo/mini-hbut/pull/1586)）。
- 修复跨天进入首页时先闪内置插画再跳回昨天背景图的回归问题（[#1591](https://github.com/superdaobo/mini-hbut/issues/1591) / [PR #1592](https://github.com/superdaobo/mini-hbut/pull/1592)）。

### 课表、排考与校园地图

- 修复课表首屏排考不同步，恢复精确学期考试并正常接收缓存与重连更新（[#1470](https://github.com/superdaobo/mini-hbut/issues/1470)、[#1564](https://github.com/superdaobo/mini-hbut/issues/1564)）。
- 三种首页布局按实际时间顺序合并考试与当天日程，统一考试徽标与待定时间展示（[#1565](https://github.com/superdaobo/mini-hbut/issues/1565)）。
- 修复校园地图缩放与拖动越界问题。

关联：[#1563](https://github.com/superdaobo/mini-hbut/issues/1563) / [PR #1570](https://github.com/superdaobo/mini-hbut/pull/1570)

---

## 🎮 湖工游乐场改版与原生全屏容器

### 原生全屏容器与液态玻璃体验

- iOS、Android、Windows 新增零 IPC 原生受控全屏容器与原生授权桥，移动端配备液态玻璃悬浮胶囊与安全区避让，修复 Android R8 打包规则及 iOS 胶囊约束导致的打开闪退（[#1545](https://github.com/superdaobo/mini-hbut/issues/1545) / [PR #1550](https://github.com/superdaobo/mini-hbut/pull/1550) / [#1551](https://github.com/superdaobo/mini-hbut/issues/1551) / [PR #1552](https://github.com/superdaobo/mini-hbut/pull/1552) / [PR #1554](https://github.com/superdaobo/mini-hbut/pull/1554)）。
- 优化容器内自动登录、授权批准即时反馈、回调直出防卡死与超时降级，修复未登录全屏死等遮罩及退出登录 Cookie 清理（[PR #1556](https://github.com/superdaobo/mini-hbut/pull/1556) / [PR #1562](https://github.com/superdaobo/mini-hbut/pull/1562) / [PR #1585](https://github.com/superdaobo/mini-hbut/pull/1585)）。

### 海报大厅与小游戏极简重构

- 湖工游乐场总面板迁至独立网页端并在原生容器内接入真实海报大厅与全部 12 款小游戏，重做液态玻璃主按钮、玻璃胶囊下拉菜单与全屏游戏子路由（[PR #1557](https://github.com/superdaobo/mini-hbut/pull/1557)–[PR #1560](https://github.com/superdaobo/mini-hbut/pull/1560) / [PR #1582](https://github.com/superdaobo/mini-hbut/pull/1582)–[PR #1584](https://github.com/superdaobo/mini-hbut/pull/1584)）。
- 按极简设计精简重做多款小游戏界面（含南湖围狐、暮色跑酷、暮色五子棋、校园记忆图鉴、茶场泊车、地底矿工、校园消消乐、天台跳跃、夜邮纸飞机、暮色叠塔等）并接入签名榜单校验（[PR #1580](https://github.com/superdaobo/mini-hbut/pull/1580)）。
- **云端应用目录**：应用中心目录改为完全由云端配置决定，移除本地内置游乐场与默认游戏兜底（[PR #1569](https://github.com/superdaobo/mini-hbut/pull/1569)）。

---

## ⚡ 更新下载加速与应急热修

- **GitCode 镜像线路 1**：客户端检查更新与下载安装包时优先使用已就绪的 GitCode 国内镜像，原 EdgeOne / GitHub 线路完整保留作自动回退；新增正式安装包同步到 GitCode 的独立镜像工作流与校验机制。
- **主界面签名增量应急修复**：为 Windows 与 Android 直发版增加经用户确认的主界面签名增量热修能力，支持补丁完整性校验、镜像重试与启动白屏自动回退；该能力仅用于极端故障时的应急止血，不影响正常版本升级与签名安全边界（[PR #1555](https://github.com/superdaobo/mini-hbut/pull/1555)）。

---

## 🔍 通知优化、诊断反馈与本地 MCP

- **首页通知与隐私诊断**：精简首页天气与通知已读状态追踪，保护通知内联摘要解析不残留标签片段；新增脱敏运行快照、设备绑定与签名问题报告上传，简化设置页问题反馈流程（[PR #1572](https://github.com/superdaobo/mini-hbut/pull/1572)）。
- **诊断链路治理**：收敛敏感信息脱敏误伤、合并高频轮询日志噪音、补全回退与失败原因命令名及全链路 Trace ID 关联（[#1573](https://github.com/superdaobo/mini-hbut/issues/1573) / [PR #1579](https://github.com/superdaobo/mini-hbut/pull/1579)）。
- **可选本地课表 MCP 工具**：新增独立打包分发的只读本地 stdio MCP 工具，可向本机 AI 客户端暴露课表、下一节课与排考快照（经签名本地桥接读取）；作为独立可选附件分发，不改变应用主界面且不打扰 macOS 自动更新（[PR #1553](https://github.com/superdaobo/mini-hbut/pull/1553)）。

---

## 🏗️ 工程、鸿蒙与官网底座

> 以下以跨端内核解耦、CI 发布治理与文档刷新为主，**不改变现有五端（Windows / macOS / Linux / Android / iOS）主登录与常规使用入口**。

- **Rust 内核解耦与 HarmonyOS NEXT 工程**：抽取不依赖 Tauri 的 `mini-hbut-core` 内核并统一 `SecretStore` 抽象；落地 HarmonyOS NEXT（API 12+ Stage 模型）原生薄壳、异步 NAPI 桥接、硬件级安全凭据、桌面服务卡片、`minihbut://` 深链、代理提醒、后台巡检与华为商店合规 CI 校验（[#1478](https://github.com/superdaobo/mini-hbut/issues/1478)–[#1516](https://github.com/superdaobo/mini-hbut/issues/1516)）。目前鸿蒙端处于内测/上架准备阶段，尚未作为 GitHub Release 五端通用包直接分发。
- **iOS 双通道发布流水线**：打通正式发版自动并行触发 TestFlight 与 App Store 正式版发布流程，兼容新版 App Store Connect 版本状态枚举（[PR #1473](https://github.com/superdaobo/mini-hbut/pull/1473)）。
- **官网与依赖治理**：全量焕新官网 30 篇文档与仓库根级说明、修复首页右上角菜单展开断层并补齐文档契约门禁（[PR #1476](https://github.com/superdaobo/mini-hbut/pull/1476)）；升级多项官网与前端依赖安全版本（[PR #1458](https://github.com/superdaobo/mini-hbut/pull/1458)、[PR #1459](https://github.com/superdaobo/mini-hbut/pull/1459)、[PR #1469](https://github.com/superdaobo/mini-hbut/pull/1469)、[PR #1581](https://github.com/superdaobo/mini-hbut/pull/1581)、[PR #1590](https://github.com/superdaobo/mini-hbut/pull/1590)）。

---

## ⚠️ 已知限制

### 外观、首页与扫码

- 默认仍为**经典外观 + 简约首页**；「液态玻璃」「此刻」「单手」需在首页编辑或「设置中心 → 外观」中主动切换。
- 原生全画面实时扫码目前重点针对移动端原生链路；部分老旧设备或系统未授予相机/相册权限时需在系统设置中手动开启。

### 湖工游乐场与应用目录

- 应用中心目录已改为完全由云端配置下发，离线首次启动或云端策略未下发时不展示默认内置游戏入口。

### 应急热修与本地 MCP

- 主界面签名增量应急热修仅面向 Windows / Android 直发版，应用商店合规构建不包含热更新能力。
- 本地课表/排考 MCP 工具为独立下载的可选桌面辅助组件，仅在用户主动配置本地桥接与 stdio 客户端后生效。

### 鸿蒙端状态

- HarmonyOS NEXT 版本仍在内测与上架合规推进中，需经 DevEco Studio / 华为应用市场渠道单独打包分发，不包含在 GitHub Release 常规五端安装包内。

### 离线边界、图书馆预约与小组件

- 离线模式仅保证「已同步缓存可读」，选课、预约、发邮件、云同步等写操作仍需联网。
- 图书馆原生座位页主要用于查询，最终提交仍需通过官方页面完成行为验证。
- Android 桌面小组件刷新及时性仍可能受部分厂商 ROM 后台省电策略影响。

### iOS 通知与合规构建

- iOS 系统通知插件的锁屏定时投递仍可能受设备时区影响（上游插件限制）。
- 合规构建（`VITE_APP_STORE_BUILD=1`）在未登录与审核演示会话下会隐藏推荐应用、湖工游乐场、学习通、一码通及校园写操作；真实教务 / 门户登录后自动恢复全功能。因此 TestFlight / App Store 未登录视角与 GitHub Release 版本的功能可见范围并不相同。

---

## 📦 版本信息

- 版本号：**1.5.1**
- 发布标签：**v1.5.1**
- 上一正式版：[v1.5.0](https://github.com/superdaobo/mini-hbut/releases/tag/v1.5.0)
- 完整对比：[v1.5.0...v1.5.1](https://github.com/superdaobo/mini-hbut/compare/v1.5.0...v1.5.1)
- 支持平台：Android、iOS、Windows、macOS、Linux（HarmonyOS NEXT 测试推进中）
- 仓库：https://github.com/superdaobo/mini-hbut

感谢每位参与反馈和测试的同学与老师。Mini-HBUT 是非官方校园工具，后续将继续完善师生共同使用的校园功能。
