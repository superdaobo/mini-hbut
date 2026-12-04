# website-next 设计与工程规范（Igloo Inc 1:1 Spatial System）

Mini-HBUT 官网重做版。原站 `../website` 与客户端源码 `../apps/client` **只读，禁止修改**。

## 技术栈
Next.js 15（App Router，`output: 'export'` 静态导出）· React 19 · TypeScript strict · Tailwind CSS v4（CSS-first，令牌在 `src/app/globals.css` `@theme`）· three 0.182 + @react-three/fiber 9 + @react-three/drei 10 · gsap 3 + ScrollTrigger · lenis · lucide-react。

## Igloo Inc 1:1 空间视觉规则
- **主场景冰雾空间**：`igloo-mist #a0a5b1` 冰灰雾气、雪岭山脉与单 `<Canvas>` 全屏 3D 可拆解磨砂手机（`src/components/igloo/IglooWorldCanvas.tsx`），向下滚动平滑过渡至点阵雾井（`.igloo-dot-grid` + 景深虚化遥测词）与深岩灰体积虚空（`igloo-void #14181f` → `#262d38`）。
- **极简四角等宽 HUD**：零笨重顶栏大字与横幅；四角等宽字与四脚括号控件（`.igloo-bracket-btn`），全站统一使用新版图形化 **“M” 图标**（`public/icon.svg` / `public/icon.png`）。
- **双引擎 1:1 真机视口**：`LivePhoneViewport.tsx` 优先挂载实时 Vite HMR（`:1421`）或真实 Vue 3 `public/app-demo/index.html`，在尚未编译/同步静态包时即时无缝呈现 `BuiltInMiniHbutApp.tsx` 全模块可交互界面，绝不出现 404 黑框。
- **文档与二级页**：延续高可读浅冷画廊底色（`#f0f1fa` / `#ffffff` / `#14151a` 炭黑代码块），统一使用新版图形化 “M” 图标与平滑目录锚点。
