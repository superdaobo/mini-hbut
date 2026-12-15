# 界面设置

`ui_settings.ts` 在应用启动时从 `hbu_ui_settings_v2` 读取设置。`normalizeSettings` 同时处理本地配置和导入的快照。`flushUiSettings` 保存归一化后的状态并更新根节点上的属性和 CSS 变量。

## 主题与布局

- 用 `appearanceTheme` 选择经典外观或 Liquid Glass。只有旧配置缺少主题且开启过实验底栏时，才会迁移到 Liquid Glass。显式选择始终优先。
- `resolveAppearance` 结合渲染档位和系统显示偏好决定是否启用动态折射。省电模式和不支持实时滤镜的设备保留轻量玻璃，设置中的主题不会被覆盖。
- `homeLayout` 决定首页内容顺序。此刻和单手始终把课程放在快捷入口前。简约首页读取 `workspaceLayout.home.widgetsOrder`。切换布局会保留简约版的排序。
- `profile` 只保存底栏样式和界面密度。修改它们不会改变配色、动画速度、首页布局或渲染档位。
- `fontScale` 的范围是 0.82 到 1.2，`motionScale` 的范围是 0.2 到 1.3。主题切换保留这两项设置。

## 验证

在客户端目录运行 `npx vitest run src/utils/ui_settings.spec.ts`，检查旧配置迁移、深浅色选择和设备降级。构建后可分别运行 `node scripts/ci/home_smoke.mjs --layouts` 和 `node scripts/ci/home_smoke.mjs --profiles`，检查历史排序、窄屏布局与设置持久化。
