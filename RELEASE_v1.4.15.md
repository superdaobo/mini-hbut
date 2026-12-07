# Mini-HBUT v1.4.15 更新说明

发布日期：2026-12-07

---

## ✨ 版本概览

相对 [v1.4.14](https://github.com/superdaobo/mini-hbut/releases/tag/v1.4.14)，本次更新覆盖 **应用中心与统一登录体验、湖工游乐场全平台加固、前端流畅度与课表跨日刷新、教师端与学习通深度升级，以及地图重设计与全仓稳定性修复**。

本版本主要完成：

1. **应用中心与首页「推荐应用」**：首页新增「推荐应用」区块与独立应用中心页，支持无权限独立子窗口启动、桌面端按学号隔离持久化容器与「用 Mini-HBUT 登录」静默确认闭环。
2. **湖工游乐场全平台修复与生产验签落地**：接通生产 Ed25519 模块验签链，修复 iOS 4398 超时白屏 / ATS 缺失、Android 游乐场入口异常、桌面 CSP 拦截、401 刷新与多款小游戏计分边界问题。
3. **流畅度、课表跨日刷新与暗色体验治理**：引入 `KeepAlive` 高频视图缓存与低性能设备特效降级；修复首页与课表首次打开 / 跨日仍显示昨日课表及选退课不刷新问题；修复绩点排名顶栏图标、版本更新弹窗与通知页胶囊等暗色模式细节。
4. **教师端能力大幅补齐**：新增教师工作量、学生考勤、学分统计、调停补、考试事务、班级 / 教室课表网格渲染、教师端一码通（补助钱包 / 流水 / 通知 / 网费 / 校园码）与学习通教师侧作业 / 考试入口。
5. **学习通与一码通体验深化**：学习通学习记录重做为 6 Tab / 16 维度可视化（含真实视频观看时长），进入课程速度由约 20s 降至约 2s；新增作业 / 考试只读查询与一码通余额明细 Tab。
6. **校园导览与小塔出行重设计**：校园地图、校园导览与小塔出行三页视觉重构，优化底部抽屉与暗色对比度，修复定位偏远时未自动回到校区的问题。
7. **原生启动优化与全仓稳定性批量修复**：优化原生启动与课表加载，修复学习通闪退、校园码异常、Android 桌面小组件、18 处 Tauri v2 IPC 参数键、Windows 凭据分片超限与数十项缓存 / 云同步一致性问题。

完整变更：[v1.4.14...v1.4.15](https://github.com/superdaobo/mini-hbut/compare/v1.4.14...v1.4.15)

---

## 🧩 应用中心与「用 Mini-HBUT 登录」

### 首页「推荐应用」与独立应用中心

- 首页新增「推荐应用」区块，与独立「应用中心」页共享动态目录（SWR 零闪烁缓存 + 定时与切前台静默刷新），并将内置「湖工游乐场」拆分至首屏推荐。
- 统一应用详情二级弹窗与应用中心网格布局，修正非授权角色与合规构建的入口可见性门禁。

关联：[#1407](https://github.com/superdaobo/mini-hbut/issues/1407) / [PR #1412](https://github.com/superdaobo/mini-hbut/pull/1412)、[#1408](https://github.com/superdaobo/mini-hbut/issues/1408) / [PR #1417](https://github.com/superdaobo/mini-hbut/pull/1417)、[#1253](https://github.com/superdaobo/mini-hbut/issues/1253) / [PR #1403](https://github.com/superdaobo/mini-hbut/pull/1403)

### 独立受控子窗口与登录授权闭环

- 已审核外部应用运行在独立无权限子窗口中，并同步硬化远端 `iframe` 沙箱，隔绝宿主敏感权限。
- 桌面端按学号哈希隔离持久化登录容器，登出或切号时彻底清理容器数据，避免账号串态。
- 客户端全局常驻监听登录授权事件，实现受控容器免手动点深链 UA 配对、无感 Casdoor 建号 / 换票以及「用 Mini-HBUT 登录」深链 / 扫码确认与自动回焦闭环。
- 本地二维码图片识别在原图解码失败时自动按 2x / 3x 放大重试，改善截图扫码成功率。

关联：[#1251](https://github.com/superdaobo/mini-hbut/issues/1251) / [PR #1402](https://github.com/superdaobo/mini-hbut/pull/1402)、[#1409](https://github.com/superdaobo/mini-hbut/issues/1409) / [PR #1413](https://github.com/superdaobo/mini-hbut/pull/1413)、[#1410](https://github.com/superdaobo/mini-hbut/issues/1410) / [PR #1414](https://github.com/superdaobo/mini-hbut/pull/1414)、[#1411](https://github.com/superdaobo/mini-hbut/issues/1411) / [PR #1416](https://github.com/superdaobo/mini-hbut/pull/1416)、[#1442](https://github.com/superdaobo/mini-hbut/issues/1442) / [PR #1446](https://github.com/superdaobo/mini-hbut/pull/1446)、[PR #1386](https://github.com/superdaobo/mini-hbut/pull/1386)、[PR #1387](https://github.com/superdaobo/mini-hbut/pull/1387)

---

## 🎮 湖工游乐场与生产模块验签

- **生产 Ed25519 模块验签**：接通生产模块发布签名与客户端生产信任根，保障模块包下载与运行链路完整性。
- **iOS / Android / 桌面全平台修复**：
  - 修复 iOS 湖工游乐场本地 4398 端口加载超时白屏、ATS 配置缺失与缓存验签复用问题。
  - 修复 Android 游乐场入口异常与小游戏 404 问题。
  - 允许桌面端 `http://tauri.localhost` 纳入模块内容 CSP 并放行官方游戏 API；补齐 401 单飞刷新、总面板就绪补刷、切号隔离与模块 CDN 防污染。
- **小游戏体验修正**：修复 2048、Flappy、消消乐、堆叠、挖矿、翻牌、挪车等小游戏的计分、死局重排、结束弹窗与排行榜乱序响应问题。

关联：[#1436](https://github.com/superdaobo/mini-hbut/issues/1436) / [PR #1451](https://github.com/superdaobo/mini-hbut/pull/1451) / [PR #1454](https://github.com/superdaobo/mini-hbut/pull/1454)、[#1443](https://github.com/superdaobo/mini-hbut/issues/1443) / [PR #1447](https://github.com/superdaobo/mini-hbut/pull/1447)、[PR #1449](https://github.com/superdaobo/mini-hbut/pull/1449)、[PR #1419](https://github.com/superdaobo/mini-hbut/pull/1419)、[PR #1404](https://github.com/superdaobo/mini-hbut/pull/1404)

---

## ⚡ 流畅度、课表刷新与界面打磨

### 视图缓存与特效降级

- 重构 `AppViewHost` 并对高频主视图启用 `KeepAlive` 缓存，切页更流畅，同时针对低性能移动端 WebView 与系统「减弱动态效果」提供自动渲染特效降级。
- 严格收口 `KeepAlive` 停用生命周期：切页自动关闭所有弹层、抽屉与全局监听，防止登出或停用卸载时把旧课表快照写回缓存，并同步收紧登录扫码轮询与 AI 流式输出清理。

### 课表跨日刷新与快捷交互

- 首页今日课表与课表页引入 SWR 缓存回源、跨日自动检测与并发请求令牌保护，修复首次打开或跨日恢复后仍显示昨日课表、以及换学期过渡期跨周混用旧学期元数据的问题。
- 选课 / 退课成功后自动标记课表失效，切回课表或首页时立即强制远端刷新；补齐离线回在线、无缓存会话过期恢复与云同步下载后的自动补刷。
- 课程详情支持点击教师名快捷跳转「给分记录」；非本学期不再显示「回到当前周」按钮；修复暗色模式翻周日期变蓝与滑动误选文字问题。

### 暗色模式与图标修复

- 修复「绩点排名」顶栏图标因字库子集缺失错显为异常字符的问题（统一使用 `leaderboard` 图标）。
- 补齐版本更新弹窗「接收开发版更新（Beta）」卡片及正式版 / 开发版胶囊、通知页底部「保活 / 调度」状态胶囊、课表抽屉按钮、设置调试日志与导出中心预览区域的暗色模式适配。

关联：[#1445](https://github.com/superdaobo/mini-hbut/issues/1445)、[#1452](https://github.com/superdaobo/mini-hbut/issues/1452)、[PR #1453](https://github.com/superdaobo/mini-hbut/pull/1453)、[#1321](https://github.com/superdaobo/mini-hbut/issues/1321)、[#1322](https://github.com/superdaobo/mini-hbut/issues/1322)、[#1323](https://github.com/superdaobo/mini-hbut/issues/1323)、[PR #1326](https://github.com/superdaobo/mini-hbut/pull/1326)、[PR #1328](https://github.com/superdaobo/mini-hbut/pull/1328)

---

## 👩‍🏫 教师端功能升级

- **教务与教学查询页补齐**：新增学生考勤、教师工作量、学分统计、调停补、考试事务、工作流、办事大厅、成绩录入与学习通学情等教师侧页面，并补齐首页四分类入口与导航接线。
- **教师课表三档与内嵌网格**：支持课表三档切换，班级课表与教室课表改为应用内嵌网格渲染并自动合并连堂课程，不再跳转外部浏览器；不可用的名册接口已按现网实测下线并给出明确空态提示。
- **教师端一码通与学习通**：接入补助钱包余额、本人交易流水、通知、网费、一码通校园码只读展示，以及学习通教师侧作业 / 考试 WebView 承载与签到提示。

关联：[PR #1378](https://github.com/superdaobo/mini-hbut/pull/1378)、[#1351](https://github.com/superdaobo/mini-hbut/issues/1351) / [PR #1396](https://github.com/superdaobo/mini-hbut/pull/1396)、[#1358](https://github.com/superdaobo/mini-hbut/issues/1358) / [PR #1398](https://github.com/superdaobo/mini-hbut/pull/1398)、[#1073](https://github.com/superdaobo/mini-hbut/issues/1073) / [PR #1399](https://github.com/superdaobo/mini-hbut/pull/1399)、[#1360](https://github.com/superdaobo/mini-hbut/issues/1360) / [PR #1400](https://github.com/superdaobo/mini-hbut/pull/1400)、[#1361](https://github.com/superdaobo/mini-hbut/issues/1361) / [PR #1401](https://github.com/superdaobo/mini-hbut/pull/1401)

---

## 📚 学习通、一码通与校园地图

### 学习通体验升级

- **学习记录全新改版**：支持 6 Tab / 16 项统计维度与图表可视化，视频 Tab 接入真实观看时长统计，修正课程列表误报离线与缺考 / 零分区分问题。
- **加载大幅提速**：进入课程加载作业 / 考试耗时由约 20s 缩短至约 2s，并补齐作业 / 考试「只查不做」只读页面、内嵌页缩放与主题跟随。
- **防反爬与隔离修复**：优化 Cookie 刷新去重与收件箱离线缓存隔离，解决异常退出与串缓存问题。

关联：[PR #1345](https://github.com/superdaobo/mini-hbut/pull/1345)、[PR #1346](https://github.com/superdaobo/mini-hbut/pull/1346)、[PR #1362](https://github.com/superdaobo/mini-hbut/pull/1362)、[PR #1363](https://github.com/superdaobo/mini-hbut/pull/1363)、[PR #1364](https://github.com/superdaobo/mini-hbut/pull/1364)、[PR #1365](https://github.com/superdaobo/mini-hbut/pull/1365)、[PR #1366](https://github.com/superdaobo/mini-hbut/pull/1366)、[#1381](https://github.com/superdaobo/mini-hbut/issues/1381)、[#1382](https://github.com/superdaobo/mini-hbut/issues/1382)、[PR #1383](https://github.com/superdaobo/mini-hbut/pull/1383)

### 一码通余额明细

- 新增一码通「余额明细」Tab，支持服务端按消费类型筛选，并修正 0 起始分页、交易总数汇总与校区时区日期偏差。

关联：[PR #1345](https://github.com/superdaobo/mini-hbut/pull/1345)、[PR #1404](https://github.com/superdaobo/mini-hbut/pull/1404)

### 校园地图、校园导览与小塔出行

- 拆分校园地图与校园导览模块并重做三页界面（含照片版展示与统一底部抽屉基础件），修复地图副标题乱码、暗色对比度与公告弹窗窄屏溢出。
- 小塔出行在系统定位远离校区时自动回到校园中心，避免地图打开一片空白。

关联：[#1375](https://github.com/superdaobo/mini-hbut/issues/1375) / [PR #1376](https://github.com/superdaobo/mini-hbut/pull/1376)、[PR #1404](https://github.com/superdaobo/mini-hbut/pull/1404)

---

## 🛡️ 稳定性与跨平台修复

- **用户反馈集中修复**：一次性修复学习通闪退、课表周次计算异常、小游戏 404、异常白屏兜底、校园码异常及 Android 桌面小组件同步与空课状态区分；优化原生冷启动与课表加载耗时。
- **跨端 IPC 与权限修复**：补齐 18 处 Tauri v2 `invoke` 的 camelCase 参数键，修复本地二维码解码、签到、后台通知调度、Android 电池优化设置页跳转与桌面屏幕唤醒锁状态上报问题。
- **凭据与数据一致性**：修复 Windows Keyring 2560B 分片超限导致会话无法持久化的问题；修复成绩缓存按学期串台、图书异常响应入缓存、空教室报错静默、云同步旧会话配置覆盖、导出漏自定义课程与更新器版本阈值判断等数十处边界问题；清除 404 死端点与校历扇出请求，并对暂未实现的空壳入口给出明确「暂未支持」提示。

关联：[#1433](https://github.com/superdaobo/mini-hbut/issues/1433) / [PR #1440](https://github.com/superdaobo/mini-hbut/pull/1440)、[PR #1419](https://github.com/superdaobo/mini-hbut/pull/1419)、[PR #1388](https://github.com/superdaobo/mini-hbut/pull/1388)、[PR #1448](https://github.com/superdaobo/mini-hbut/pull/1448)、[PR #1404](https://github.com/superdaobo/mini-hbut/pull/1404)、[#1334](https://github.com/superdaobo/mini-hbut/issues/1334)、[#1336](https://github.com/superdaobo/mini-hbut/issues/1336)、[PR #1340](https://github.com/superdaobo/mini-hbut/pull/1340)

---

## 🏗️ 工程、官网与安全底座

> 以下以工程治理、安全与配套站点为主，**不改变现有主登录入口**。

- **CSS 架构治理与门禁**：将暗色总样式表与 4 份大型视图 CSS 模块化拆分，削减 600+ 处冗余 `!important`，并将全仓 CSS 单文件上限收紧至 1000 行，纳入自动化架构门禁（[PR #1453](https://github.com/superdaobo/mini-hbut/pull/1453)）。
- **客户端学号核验（灰度）**：新增 `identity_school_verify` 与远程配置 `school_verify` 接线，**默认关闭**，仅在远端灰度开启后随登录校验，不影响现有登录路径（[PR #1332](https://github.com/superdaobo/mini-hbut/pull/1332)、[PR #1338](https://github.com/superdaobo/mini-hbut/pull/1338)、[PR #1339](https://github.com/superdaobo/mini-hbut/pull/1339)）。
- **依赖安全与构建环境**：清绿多项 RustSec 与前端依赖安全告警（含 `RUSTSEC-2026-0620`），升级 `xcap` 至 0.9 并解除多条 CI 工作流的旧版系统钉版（[PR #1380](https://github.com/superdaobo/mini-hbut/pull/1380)、[PR #1397](https://github.com/superdaobo/mini-hbut/pull/1397)、[PR #1405](https://github.com/superdaobo/mini-hbut/pull/1405)）。
- **新版官网与演示体验**：上线新版 3D 官网与交互演示，治理首屏包体积、加载进度条与 EdgeOne 强缓存头规则，并同步完善 `/app-demo` 客户端演示数据（[PR #1418](https://github.com/superdaobo/mini-hbut/pull/1418)、[PR #1427](https://github.com/superdaobo/mini-hbut/pull/1427)、[PR #1428](https://github.com/superdaobo/mini-hbut/pull/1428)、[PR #1429](https://github.com/superdaobo/mini-hbut/pull/1429)、[PR #1430](https://github.com/superdaobo/mini-hbut/pull/1430)、[PR #1432](https://github.com/superdaobo/mini-hbut/pull/1432)）。

---

## ⚠️ 已知限制

### 应用中心与身份核验边界

- 应用中心远端目录与「用 Mini-HBUT 登录」仅对已审核接入的第三方应用生效；`school_verify` 学号核验目前为远程灰度开关（默认关闭），现有教务 / 融合门户登录方式不变。
- 受控独立子窗口按学号哈希隔离登录态，桌面端支持完整独立容器；移动端受系统 WebView 限制，部分应用会降级由外部浏览器打开。

### 教师端接口边界

- 教务学生名册原接口在现网不可用，已下线入口并以明确空态提示替代；学习通教师侧作业 / 考试以 WebView 只读与跳转承载为主。

### 离线能力边界

- 离线模式仅保证「已同步缓存可读」，选课、预约、发邮件、云同步等写操作仍需联网；首次安装且未联网时展示明确空态提示。

### 图书馆预约

- 原生座位页主要用于查询，最终提交仍需通过官方页面完成人工行为验证，受学校开放时段与账号资格约束。

### Android 桌面小组件

- 已进一步修复同步与空课状态识别，但部分厂商 ROM 的后台省电策略仍可能影响自动刷新及时性。

### iOS TestFlight / App Store 合规构建

- 为符合上架分发策略，合规构建（`VITE_APP_STORE_BUILD=1`）在未登录与审核演示会话下会隐藏推荐应用、湖工游乐场、学习通、一码通及校园写操作；真实教务 / 门户登录后自动恢复全功能。因此 TestFlight 未登录视角与 GitHub Release 版本的功能可见范围并不相同。

---

## 📦 版本信息

- 版本号：**1.4.15**
- 发布标签：**v1.4.15**
- 上一正式版：[v1.4.14](https://github.com/superdaobo/mini-hbut/releases/tag/v1.4.14)
- 完整对比：[v1.4.14...v1.4.15](https://github.com/superdaobo/mini-hbut/compare/v1.4.14...v1.4.15)
- 支持平台：Android、iOS、Windows、macOS、Linux
- 仓库：https://github.com/superdaobo/mini-hbut

感谢每位参与反馈和测试的同学与老师。Mini-HBUT 是非官方校园工具，后续将继续完善师生共同使用的校园功能。
