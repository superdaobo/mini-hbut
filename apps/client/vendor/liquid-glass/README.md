# Liquid Glass UI

此目录保存 [GlassTabBar](https://liquidglass.onemorethink.dev/r/tab-bar.json)、[GlassButton](https://liquidglass.onemorethink.dev/r/button.json) 以及 [GlassSelect](https://liquidglass.onemorethink.dev/docs/select.md) 共用的 `glass-popup.tsx` 的原版源文件，来自 [bilalgursen/liquid-glass 的 64e81488](https://github.com/bilalgursen/liquid-glass/tree/64e81488d06060c6e5d3a4625a25d8fcf31afc0b/src/components/liquid-glass)。发布包附带[许可文本](../../public/assets/licenses/liquid-glass.txt)。

明暗切换使用同一提交中 [Sweep](https://liquidglass.onemorethink.dev/docs/sweep.md) 的 [glass-wave-model.ts](https://github.com/bilalgursen/liquid-glass/blob/64e81488d06060c6e5d3a4625a25d8fcf31afc0b/src/components/liquid-glass/glass-wave-model.ts)，原文来自 Jakub Antalik 的 Distortion Waves。发布包另附[许可文本](../../public/assets/licenses/distortion-waves.txt)。保留波面与粒子轨迹计算，页面明暗交接和绘制由应用负责，避免为一次切换加载第二套 WebGL 渲染器。

升级时应同时更新相关注册表条目及其指定的 UI SDK 版本。对照同一提交中各文件的 Git blob ID 校验原文，避免换行符变化。应用适配放在 `src/features/appearance`，组件配置和交互通过上游公开参数传入。

无箭头的偏好设置使用 `GlassPopupAnchor` 和 `GlassPopupSurface`。Vue 持有按钮、选项、焦点和键盘操作，两个画布由同一个 `useGlassPopup` 驱动。

开关的按压和滑动使用同一版本 [Switch](https://liquidglass.onemorethink.dev/docs/switch.md) 的 `controls/glass/physics.ts`。保持 Vue 原生表单语义，按帧只驱动本控件的滑轨和透镜。

客户端的 Vite 插件 `glassOnDemand` 在构建时清空 4.0.7 的 `LAST` 预热列表，避免在 Windows 上空闲时额外编译两份全功能着色器。实际用到的程序仍走原版编译、预热和绘制路径。升级时请重新测试停留 6 秒后刷新、切换布局、跨页面拖动底栏以及无 WebGL2 的回退路径。
