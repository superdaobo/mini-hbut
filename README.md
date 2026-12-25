# Mini-HBUT · 湖北工业大学跨平台校园助手

<p align="center">
  <img src="apps/client/src-tauri/icons/icon.png" width="128" height="128" alt="Mini-HBUT Logo">
</p>

<p align="center">
  <b>面向湖北工业大学本科生、研究生与教职工的开源本地优先全端客户端</b><br>
  基于 Tauri v2（Desktop &amp; Mobile）+ Rust + Vue 3.5 + Tailwind CSS v4 构建
</p>

<p align="center">
  <a href="https://github.com/superdaobo/mini-hbut/releases">
    <img src="https://img.shields.io/github/v/release/superdaobo/mini-hbut?style=flat-square" alt="Latest Release">
  </a>
  <a href="https://github.com/superdaobo/mini-hbut/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/superdaobo/mini-hbut/ci.yml?branch=main&style=flat-square" alt="Build Status">
  </a>
  <a href="#-license">
    <img src="https://img.shields.io/badge/license-GPL%20v3-blue?style=flat-square" alt="License">
  </a>
</p>

<p align="center">
  <a href="https://hbut.6661111.xyz">正式官网（真机在线演示）</a> ·
  <a href="https://hbut.6661111.xyz/docs">官方文档中心</a> ·
  <a href="https://apps.apple.com/app/id6787857278">Apple App Store</a> ·
  <a href="https://github.com/superdaobo/mini-hbut/releases">全平台下载</a> ·
  <a href="https://docs.qq.com/sheet/DQkdvWHJxQ3RwWlB4?tab=BB08J2">问题反馈</a>
</p>

---

## ✨ 核心亮点（对齐正式版 `v1.5.0`）

### 🎨 视觉、导航与国际化
- **可逆双主题与三套首页布局**：「经典 / 液态玻璃（Liquid Glass）」正交双主题，搭配「简约 / 此刻（Glance）/ 单手（Pocket）」三种独立首页布局。
- **本地课表直答与全局搜索**：首页支持直接本地回答「明早有课吗」等简单问句；桌面端支持 `Ctrl/Cmd + K` 拼音/别名全局检索。
- **三语响应式界面**：原生支持 **简体中文 / English / 日本語** 实时无刷新切换。

### 🎓 教务学业与时间画布（兼容 10 位本科生 & 9 位研究生学号）
- **时间画布课表 & AI 导课**：在同一周视图时间轴融合教务排课、分钟级「个人日程（Event）」与期末考试红色「考」字卡片；内置 16 色 JSON Schema 提示词支持多模态大模型截图一键导课及 `.ics` 日历导出。
- **成绩、排名与双模给分记录**：由纯领域库 `hbut-domain` 精确计算 GPA 与学分绩点；独立「给分记录」模块支持按**教师**或按**科目**检索历年分数段分布。
- **空教室学习时段规划 & 全套教务**：结合本周课程、日程与考试自动识别自习空档；覆盖实时选退课、全校班级课表、学业完成情况、培养方案、学生评教（只读核查+官方入口）、校历、校内信箱、学籍档案与免登智慧迎新。

### 🧑‍🏫 教师门户 V2（100% 严格只读安全白名单）
- **工号登录与硬件级只读保障**：教职工工号登录后受 Rust `readonly.rs` 静态白名单拦截一切写动词，零教务误改风险。
- **三档内嵌课表与 18 项教学视图**：课表主 Tab 原生支持「我的课表 / 班级课表 / 教室课表」三档应用内网格切换，完整覆盖授课教学班、监考、考勤统计、教学工作量、成绩录入进度、调停课记录、工作流与教师一码通。

### 🏕️ 校园生活、开放生态与本地优先安全
- **双计费电费 & 双轨图书馆预约**：同楼层照明+空调电表自动合并与月度趋势（宿舍字典经 `app-resources` 远程热更新）；提供原生静音仓/研讨室预约与超星官方验证码选座双入口。
- **双地图导览、小塔出行 & 校园网认证**：高清照片版「校园地图」+ 腾讯地图版「校园导览（POI 语音、路线、校车、打卡明信片）」+「小塔出行」共享电动车实时找车 + 锐捷 ePortal / 深澜 Srun 原生校园网认证。
- **湖工游乐场 V2 & 应用中心（Casdoor OIDC）**：`127.0.0.1:4398` 跨源沙箱承载 12 款 Ed25519 签名模块（含在线双人联机五子棋、积分/湖工币与漂流瓶）；应用中心对接 `https://sso.hbut.site` 统一学生认证，桌面端提供零 Tauri IPC、按学号哈希隔离存储的受控子窗口与免点深链登录。
- **系统密钥环隔离、离线秒开与毛玻璃小组件**：密码存入操作系统原生 Keyring / `AndroidKeyStore`（SQLite 仅存 `"__keyring__"` 哨兵）；全链路离线快照兜底、内存加密数据库备份、WorkManager / BGTask 静默巡检及 Android / iOS 多尺寸毛玻璃桌面小组件。

---

## 📱 五端统一支持矩阵

| 平台 | 运行时底座 | 发布产物与安装渠道 | 状态 |
| :--- | :--- | :--- | :--- |
| **Windows** | Tauri v2 Desktop (WebView2) | `Mini-HBUT_<ver>_x64-setup.exe` / `_x64_zh-CN.msi` | ✅ 正式发布 |
| **macOS** | Tauri v2 Desktop (WKWebView) | `Mini-HBUT_<ver>_universal.dmg`（Apple Silicon + Intel） | ✅ 正式发布 |
| **Linux** | Tauri v2 Desktop (WebKitGTK 4.1) | `Mini-HBUT_<ver>_amd64.AppImage`（便携式，无 `.deb`） | ✅ 正式发布 |
| **Android** | Tauri v2 Mobile | `Mini-HBUT_<ver>_arm64.apk` | ✅ 正式发布 |
| **iOS / iPadOS** | Tauri v2 Mobile | **Apple App Store（ID `6787857278`）** / **TestFlight** / `.ipa` | ✅ 已上架商店 |

- **国内高速下载**：访问 [官网下载页](https://hbut.6661111.xyz/#download) 或 [历史版本页](https://hbut.6661111.xyz/releases)（自动调度腾讯云 EdgeOne 国内 CDN 与多线路 GitHub 加速镜像）。

---

## 🧱 仓库多工程结构与目录边界

```text
mini-hbut/
├── apps/client/                # 核心五端客户端（Vue 3.5 + Vite 6 + Tailwind v4 + Tauri v2）
│   ├── src/                    #   前端分层源码（stores / app/coordinators / features / components）
│   ├── src-tauri/              #   Rust 四层内核与 Workspace（hbut-domain / hbut-android-runtime / background 插件）
│   ├── scripts/                #   客户端构建、权限白名单同步、原生补丁与 <1000 行门禁脚本
│   └── remote_config.json      #   远程配置权威模板（含 backend.groups 主备两域容灾契约）
├── website-next/               # 【正式官网与文档中心】Next.js 15 静态导出 + 3D WebGL + 1:1 /app-demo 真机嵌入
├── website/                    # 【只读历史目录】保留 website/modules-src/ 12 款小游戏源码及历史 CI 契约测试
├── cloudflare/worker/          # 跨端加密云同步边缘网关（Cloudflare Workers）
├── docs/architecture/          # Casdoor OIDC、应用中心生命周期与架构演进规范档案
├── scripts/                    # 仓库根级发版校验、模块 Ed25519 签名打包与 SecretGuard 敏感扫描脚本
├── release.py                  # 正式版版本号与标签发布辅助脚本（详见 release.md）
└── edgeone.json                # EdgeOne Pages CDN 强缓存与路由协商头配置
```

> ⚠️ **目录维护红线**：线上正式官网与全部 30 篇文档均位于 `website-next/`（双推 EdgeOne 与 GitHub Pages）；根目录下的旧 `website/` 属于**只读遗产目录**（除专门开发 `website/modules-src/` 小游戏外，严禁修改旧 `website/` 目录以免破坏历史发版契约）。

---

## 💻 本地开发快速上手

### 环境要求
- **Node.js 22+**（严格对齐根目录 [`.nvmrc`](./.nvmrc)）
- **Rust stable**（见 [`apps/client/src-tauri/rust-toolchain.toml`](./apps/client/src-tauri/rust-toolchain.toml)）
- 移动端按需准备：Android SDK / NDK（Android 构建）、macOS + Xcode 16+（iOS 构建）

### 1. 启用提交前安全钩子（首次克隆推荐执行一次）

```bash
node scripts/install_githooks.mjs
```

### 2. 开发客户端（`apps/client/`）

```bash
cd apps/client
npm ci

# 仅启动前端 Vite（默认监听 http://localhost:5173，可通过 TAURI_DEV_VITE_PORT 覆盖）
npm run dev

# 启动 Tauri v2 桌面端完整联调（自动拉起本地 127.0.0.1:4399 HTTP Bridge）
npm run tauri dev

# 构建桌面端或移动端安装包
npm run tauri build
npm run tauri android build
npm run tauri ios build
```

Windows x64 和 Android ARM64 直发版可选用[主界面紧急修复](./docs/emergency-hotfix.md)。文档包含独立公钥配置、差量签发、验证和撤回流程。

### 3. 开发正式官网与文档中心（`website-next/`）

```bash
cd website-next
npm ci

# 启动官网本地预览（默认 http://localhost:3001）
npm run dev

# 启动双端实时热更新联调（同时拉起客户端 :1421 HMR，官网首屏真机毫秒级同步）
npm run dev:live

# 类型检查、首屏体积预算单测与生产静态构建
npm run typecheck
npm run test:budget
npm run build
```

---

## 🔐 开放生态：应用中心、Casdoor OIDC 与本机 Agent

1. **第三方校园应用接入（Identity V2）**：现网统一基于 **Casdoor 4.20（`https://sso.hbut.site`）** 标准 Authorization Code + PKCE 协议与公开已审核应用目录 **`GET https://mini.hbut.site/school/apps/catalog`**（注：早期自建 V1 应用写接口已 `410 Gone` 退役）。详见官方文档 [应用中心与开放接口](https://hbut.6661111.xyz/docs/api) 与 [Casdoor OIDC 接入指南](https://hbut.6661111.xyz/docs/identity-oidc)。
2. **本机只读 Agent 接口（`127.0.0.1:4399/local/*`）**：同一台电脑上的 AI Agent、MCP 工具或 NoneBot2 机器人可凭 `%APPDATA%/mini-hbut/local-agent-token` 中的 64 位 `LocalToken` 零网络请求只读获取当前登录账号的档案、成绩单、周课表与学生排考。详见 [本地 Agent 接入指南](https://hbut.6661111.xyz/docs/local-agent)。
3. **[可选日程 MCP](tools/mini-hbut-mcp/README.md)** 只在需要连接 Codex、Claude Desktop 或 Cursor 时单独下载 Release 附件 `Mini-HBUT-MCP.tar.gz`。App 安装和升级不包含这个工具。

> 免责声明：Mini-HBUT 是第三方开源师生工具，非湖北工业大学官方行政软件。安全策略与贡献规范详见 [SECURITY.md](./SECURITY.md) 与 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 📄 License

本项目基于 [GNU General Public License v3.0 or later](./LICENSE) 开源发布。你可以自由使用、研究、修改和分发本软件，但任何修改后的衍生分发版本必须同样以 GPL v3 协议完整公开源代码。
