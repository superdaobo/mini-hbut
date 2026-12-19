# Mini-HBUT 正式官网与文档中心（`website-next`）

Mini-HBUT 线上正式官网工程（Next.js 15 静态导出 `distDir: 'dist'`），由 GitHub Actions 双渠道并发部署至腾讯云 EdgeOne Pages（`https://hbut.6661111.xyz`）与 GitHub Pages（`https://superdaobo.github.io/mini-hbut`）。

> **目录红线**：开发官网页面、静态资源与全部 30 篇官方文档必须在 `website-next/` 内进行；同级旧 `../website` 目录属于只读历史遗产目录（承载 `website/modules-src/` 小游戏构建源及历史契约测试），禁止修改。

## 核心架构亮点

1. **Igloo 极简冰雾舞台与 Lusion 3D 物理积木**：采用 React 19 + Three.js + React Three Fiber 自研轻量着色器与几何体（零 `@react-three/drei` / `gsap` 重型首屏包袱），呈现极简四角等宽 HUD、高密度 3D 物理积木交互与深岩灰暗幕下载/关于章节。
2. **100% 真实 Vue 3 客户端嵌入（`/app-demo`）与 Nous 自动演示**：
   - 首屏真机视口（`src/components/igloo/LivePhoneViewport.tsx`）直接嵌入由 `../apps/client` 真实源码编译生成的 `/app-demo/index.html`（或开发期 `:1421` 实时 HMR），严禁使用任何手写假 React App Mock 替代；
   - 保留顶部刘海、底部 Home 安全区与手机/平板平滑形变切换；`HeroAutoDirector.tsx` 驱动桌面虚拟鼠标 / 移动触控手势自动演示，用户点击瞬间零延迟接管真实操作，静止 12 秒平滑续播。
3. **统一品牌视觉与静态资源保护**：
   - 全站站点图标、PNG `icon.png`（Apple Touch Icon）与 `favicon.ico` 严格同源引用新版图形化 **「M」** 图标；
   - `public/app-resources/dormitory/manifest.json` 为线上原生客户端拉取宿舍楼栋树的权威静态源，受部署流水线强制保护。
4. **全站 30 篇模块化文档与自动化门禁**：
   - 单一事实源 `src/content/docsFacts.ts` 驱动全站版本（当前对齐 `v1.5.0`）、端口与架构常量；
   - 配备首屏体积与 CDN 缓存头硬门禁（`scripts/check-website-budget.mjs`，首屏 Brotli <= 750 KB、单字体 <= 60 KB）及全站五方路由/源码路径文档契约硬门禁（`scripts/check-docs-contracts.mjs`）。

## 本地开发与构建命令

环境要求：**Node.js 22+（见仓库根 `.nvmrc`）**。在 `website-next/` 目录下执行：

```bash
# 1. 按锁文件安装依赖
npm ci

# 2A. 常规本地预览（默认监听 http://localhost:3001，自动校验 public/app-demo 就绪）
npm run dev

# 2B. 1:1 源码实时热更新联调（同时启动 apps/client :1421 HMR + website-next :3001）
npm run dev:live

# 3. 从 ../apps/client 重新编译同步 /app-demo 并压缩静态字体与图像资产
npm run sync:app-demo

# 4. 类型检查、文档契约与预算单测、完整生产静态构建（输出至 dist/）
npm run typecheck
npm run verify:docs
npm run test:docs
npm run test:budget
npm run build

# 5. GitHub Pages 子路径（/mini-hbut）静态导出验证
GITHUB_PAGES=true npm run build:only
```
