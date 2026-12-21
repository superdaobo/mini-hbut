# 华为应用市场（HarmonyOS NEXT / AppGallery）审核说明 — Mini-HBUT 1.5.0

> 本文件供维护者在华为 AppGallery Connect（AGC）提交「审核备注（Review Notes）」与测试账号信息时直接复用，所有字段均与 `VITE_HARMONY_STORE_BUILD=1` 实际行为 100% 一致。

---

## 一、审核演示账号（100% 离线自包含，免校园网）

- **用户名 / 学号**：`reviewer`
- **密码**：`Test2026`
- **演示学号（虚构）**：`2026000001`

### 审核员体验路径

1. 启动应用，首次打开将弹出《用户协议与隐私政策》摘要弹窗（点击同意前**不发起任何非必要网络请求、不采集设备标识**）；点击「同意并继续」进入登录页。
2. 在登录页输入演示账号 `reviewer` / `Test2026` 并点击登录。
3. 登录成功后顶部显示横幅：**「当前为审核演示模式，页面使用虚构数据，不连接真实校园服务。」**
4. 可完整离线体验以下功能模块与鸿蒙原生特性：
   - **核心教务查询**：课表（周视图/日视图/自定义课程）、成绩查询与绩点统计、考试安排倒计时、空教室查询、学业进度、培养方案、校历；
   - **校园生活与工具**：宿舍电费余额与趋势（演示模式内置离线模拟宿舍树与双计费数据）、图书馆检索、校园地图 POI、通知与课前/考试代理提醒、数据导出中心（系统 Picker 免宽权导出）、设置、隐私与数据管理；
   - **账号注销与本地数据清空**：进入「我的 → 隐私与数据管理」，点击「清除全部本地数据 / 退出并注销本地记录」，可一键清除全部本地存储、硬件安全凭据、桌面卡片快照、后台巡检任务与系统代理提醒队列，并重置首启隐私同意态；
   - **鸿蒙桌面服务卡片与深色/大屏适配**：支持添加「今日课程」「宿舍电费」「近期考试」3 类桌面卡片，完整适配系统浅/深色切换、挖孔屏安全区与折叠屏/平板分栏布局。

> 演示会话（`isTestAccountSession()`）100% 使用本地内置虚构数据，绝不向学校教务系统或第三方服务器发起认证请求。

---

## 二、非官方开源工具声明（中英文）

- **中文**：
  > Mini-HBUT 是独立开发、社区维护的开源学生工具，不由任何学校或教育机构开发、运营、赞助或背书。
- **English**：
  > Mini-HBUT is an independently developed and community-maintained open-source student utility. It is not developed, operated, sponsored, or endorsed by any university or educational institution.

### 包名与品牌标识说明

- 应用包名 `com.hbut.mini` 与名称「Mini-HBUT」均为历史延续的开源技术标识符，旨在明确服务对象为高校学生日常课表与学习信息辅助整理，不代表任何高校官方机构授权或所有权声明。

---

## 三、全会话合规裁剪说明（零 AB 面承诺）

本版本通过编译期宏 `VITE_HARMONY_STORE_BUILD=1` 打包，并经 GitHub Actions `HarmonyOS Store Compliance CI` 静态门禁验证，**无论未登录、演示账号还是真实学号登录，功能边界完全一致，严禁任何 AB 面切换**：

1. **无应用内自更新与热更新**：禁用 GitHub / CDN 安装包下载与 `hot_update` 动态代码热替换；版本更新检查固定指向华为应用市场（`'huawei_appgallery'` 模式）。
2. **无动态远程模块 / 内置小游戏 / 自定义 JS**：编译期物理剔除 `MoreView`、`MoreModuleHostView`、`AppCenterView`、`GameCenterView`（产物零字节残留），不执行任何远程下发脚本。
3. **无未备案大模型 AI 对话与 UGC 社区**：编译期物理剔除 `AiChatView`、`ForumView`、`ConfigEditor`、`ServiceStatsView`。
4. **无收费 / 无广告 / 无外部引导打赏**：本应用完全免费、无广告、无内购订阅，全会话隐藏赞助/打赏二维码入口。

---

## 四、权限最小化与合规链接

- **声明权限（`entry/src/main/module.json5`）**：仅申请 `ohos.permission.INTERNET`（访问校园查询接口）与 `ohos.permission.PUBLISH_AGENT_REMINDER`（用户主动开启课前/考试代理提醒时使用）。
- **零宽权限**：不申请位置定位、通讯录、日历或外部存储读写宽权限；文件与图片导出均通过鸿蒙系统安全控件 `DocumentViewPicker` / `photoAccessHelper` 按单次用户授权保存。
- **支持与隐私链接**：
  - 官网主页：https://hbut.6661111.xyz
  - 隐私政策：https://hbut.6661111.xyz/privacy
  - 安全与隐私技术文档：https://hbut.6661111.xyz/docs/security-privacy
  - 开源仓库：https://github.com/superdaobo/mini-hbut
  - 工信部 ICP 备案号：`鲁ICP备2026039385号-1A`（查询：https://beian.miit.gov.cn/）

---

## 五、可直接粘贴至 AGC「给审核人员的备注」简版文案

```text
1. 审核演示账号：用户名 reviewer，密码 Test2026（完全离线虚构数据，无需校园内网即可体验课表、成绩、考试、电费、导出、深色模式与清除全部本地数据）。
2. 非官方声明：Mini-HBUT 是独立开发、社区维护的开源高校学生辅助工具，非学校官方应用，已在应用首启与「关于/隐私」页面清晰公示。
3. 合规特性：本鸿蒙商店包全会话禁用了应用内自更新、热更新、动态模块/小游戏、AI 对话、论坛及赞助入口，无任何 AB 面；文件导出全部采用系统 DocumentViewPicker / photoAccessHelper，未申请宽存储或定位权限。
4. 隐私与注销：首次启动未同意隐私政策前不发起任何非必要网络请求；可在「我的 -> 隐私与数据管理」一键彻底清除全部本地数据与安全凭据并退出。
```
