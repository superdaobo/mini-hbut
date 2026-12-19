# website-next 空间视觉与工程规范

Mini-HBUT 正式官网设计与工程约束说明。仓库根下旧 `../website` 目录为**严格只读**历史目录。

## 技术栈基线（严守首屏体积预算）
- **核心框架**：Next.js 15（App Router，`output: 'export'` 静态导出至 `dist/`）· React 19 · TypeScript strict · Tailwind CSS v4（CSS-first `@theme`，令牌定义于 `src/app/globals.css`）。
- **轻量 3D 与交互**：`three` 0.182 + `@react-three/fiber` 9 + `lenis` 平滑滚动 + `lucide-react` 矢量图标。
- **首屏禁入重依赖（由 `scripts/check-website-budget.mjs` 硬门禁拦截）**：严禁向首屏 bundle 引入 `gsap`、`@react-three/drei`、Markdown 渲染器或全量未裁剪字体包，确保首屏总传输体积稳定控制在 Brotli `750 KB` 以内、单子集字体不超过 `60 KB`。

## 空间视觉与交互红线
1. **首屏极简四角 HUD 与 3D 舞台**：保持 Igloo 风格冰灰雾气、极简四角等宽 HUD（`src/components/igloo/IglooHud.tsx`，禁止在首屏顶部堆砌厚重大标题横幅）与高密度 Lusion 风格 3D 物理积木驱散（`src/components/igloo/IglooWorldCanvas.tsx`），向下滚动平滑过渡至深岩灰暗幕下载区与关于章节（保留「参与开发的 AI」致谢名单）。
2. **1:1 真实客户端真机视口（严禁假组件兜底）**：`src/components/igloo/LivePhoneViewport.tsx` 仅允许挂载真实 `apps/client` 编译产出的 `/app-demo/index.html` 或本地联调 `:1421` HMR（已彻底淘汰任何 React 手写假界面兜底），保留刘海与底部 Home 条安全区、手机/平板平滑形变，以及 `src/components/igloo/HeroAutoDirector.tsx` Nous 风格自动演示（用户操作即刻接管 + 12 秒静止续播）。
3. **品牌图标同源一致性**：全站 `public/favicon.ico`、`public/icon.png`（PNG 格式 Apple Touch Icon）与 `public/icon.svg` 均同源派生自 `apps/client/public/favicon.svg` / `app_icon.png` 新版图形化 **「M」** 图标，严禁回退旧校徽。
4. **文档与二级画廊排版**：30 篇 `/docs/**` 文档页、`/releases`、`/search` 与 `/privacy` 延续浅冷画廊底色（`#f0f1fa` 画布、`#ffffff` 15px 圆角卡片、`#14151a` 炭黑代码块、`#0016ec` 电光蓝点缀），所有站内链接统一使用兼容 GitHub Pages `/mini-hbut` `basePath` 的受控 `Link` / `SmartLink`。
