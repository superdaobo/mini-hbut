# Mini-HBUT 官网重做版（`website-next`）

独立新建项目，原 `../website` 与 `../apps/client` 未做任何修改。

## 架构亮点

1. **1:1 复刻 Igloo Inc（`igloo.inc`）冰雾空间与 3D 拆解手机主舞台**：`#A0A5B1` 冰灰雾气与程序化雪岭地形、居中可拆解磨砂 3D 手机结构层（纯白内核心辉光 + 浮动玻璃模块 + 星座连线数字坐标）、极简四角等宽字 HUD（零多余顶栏横幅）、点阵雾井与景深模糊空间遥测，以及深岩灰（`#14181f`）暗幕详情检视浮层与下载/关于章节。
2. **全站同步新版图形化 “M” 软件图标**：直接采用 `../apps/client/public/favicon.svg` 与 `app_icon.png` 的图形化 “M” 图标（已写入 `public/icon.svg`），全面替换旧校徽。
3. **开箱即用 + 1:1 源码实时热更新双引擎真机界面**：
   - 未同步静态包或首次直接打开时，内置 1:1 交互版 Mini-HBUT 全模块界面（课表、成绩、考试、电费、空教室、通知、校园码、设置与底栏）立即呈现并可完整操作；
   - 运行 `npm run dev` 会自动检测并同步 `public/app-demo/` 加载真实 Vue 3 客户端；运行 `npm run dev:live` 可开启 `apps/client` Vite `:1421` 源码级毫秒热同步。

## 启动与 1:1 实时联动

在 `D:\Documents\C_learn\成绩查询\tauri-app\website-next` 目录执行：

```powershell
# 1. 安装依赖
npm install

# 2A. 常规本地预览（自动同步新版 M 图标与 app-demo，默认 http://localhost:3001）
npm run dev

# 2B. 1:1 实时源码热更新模式（同时启动 apps/client Vite :1421 + website-next :3001）
#     修改 apps/client 任意界面代码，官网手机框内毫秒级 HMR 实时更新！
npm run dev:live

# 3. 从最新 ../apps/client 源码重新编译同步到 public/app-demo/
npm run sync:app-demo

# 4. 类型检查与静态导出构建（自动同步最新客户端，输出至 dist/）
npm run typecheck
npm run build
```

GitHub Pages 子路径构建：

```powershell
$env:GITHUB_PAGES='true'; npm run build
```
