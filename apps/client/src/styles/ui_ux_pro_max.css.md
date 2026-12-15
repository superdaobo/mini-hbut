# 界面样式入口

原来的单文件样式表已经拆分。修改主题、首页或底栏时，可以从这些文件开始。

| 范围 | 实现 |
| --- | --- |
| 主题选择与设备能力 | [ui_settings.ts](../utils/ui_settings.ts) |
| 全局玻璃背景、面板和交互控件 | [liquid-theme.css](surfaces/liquid-theme.css) 和 [liquid-controls.css](surfaces/liquid-controls.css) |
| 首页布局 | [home-layouts.css](surfaces/home-layouts.css) 和 [home-pocket.css](surfaces/home-pocket.css) |
| 底栏尺寸与控件间距 | [control-layout.css](surfaces/control-layout.css) |
| 滚动容器、课表与安全区 | [App.scoped.css](views/App.scoped.css) |

页面背景随主题切换。首页的课程区域与下方操作区使用各自的布局规则。调整底栏时需要一起检查触摸目标、系统安全区和页面末尾的可滚动空间。
