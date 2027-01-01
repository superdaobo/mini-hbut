# Mini-HBUT 微信小程序

本目录由 Mini-HBUT 贡献者依据 #1602 独立编写，按[主仓许可](../../LICENSE)（GPL-3.0-or-later）公开。未使用归属未确认的原型、配置和资源。首版无需登录即可查看 App 更新与校园网址。没有网络请求、学校账号登录、个人数据、云开发或演示模式。用户主动点击后才写入公开网址到剪贴板。

## 从干净检出构建

在 `apps/miniprogram` 执行。沿用主仓 Node.js 22 基线，实测 Node.js 24.12.0、npm 11.6.2。没有第三方包，锁文件版本 3。微信原生基础库目标为 3.7.1，项目参数见 `project.public.json`。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
npm start
npm test
```

- `npm run build` 是唯一的正式源码打包入口。读入清单内的 `src/` 和公开项目配置，统一 LF，生成 `dist/project.config.json` 和 `dist/miniprogram/`。没有其他构建模式。缺文件、配置无效、混入未批准文件或链接会报错退出。失败后不要使用旧产物，请在干净目录重新构建。
- `npm start` 重新打包，在 Node 中加载产物并执行 App、首页、通知、我的和详情页生命周期。此命令不启动微信客户端。
- `npm test` 包含重复构建、缺失依赖与配置、隐私边界、未关联页面、字体和剪贴板异常路径。主仓检出还会核对公开资料，单独分发本目录时跳过该项。
- 安装微信开发者工具后，可执行 `npm run check:wechat -- "<wcc 和 wcsc 所在目录>"`。实测开发者工具 2.02.2612020 自带的 `wcc-exec`。检查直接运行本地 WCC、WCSC，再用编译出的 WXML 渲染函数检查大字、真实按钮、页面跳转和无效详情。缺编译器会失败。不同工具版本的命令行和输出接口可能不同。

## 微信验收边界

构建产物是可导入的原生工程。请在隔离目录导入 **dist 的副本**，让开发者工具将本机设置留在副本内。无正式资质时仅在允许的本地测试模式下验证。仓库和构建脚本不提供 AppID、签名、上传、提审或发布功能，禁止提交开发者工具生成的本地文件。

本地检查未覆盖微信客户端和真机。获得单独授权与资质后，需在微信中冷启动，切换三个原生标签，打开通知详情并返回，检查剪贴板拒绝时的长按复制，以及深色、小屏大字、底部安全区和系统返回手势。正式资质及配置缺失时停止真机或发布验收。

## 内容与页面约定

`src/services/public.js` 只整理基线 `4fd3c025b` 的公开信息。通知按发布日期倒序，沿用[主 App 通知](../client/src/utils/home_notice_center.ts)的 `key / kind / kindLabel / title / summary / updatedAt`，另附正文、来源和原文链接。首页展示第一条，日期取自发布说明。仅展示随包内容，不推断实时状态、未读数或校园公告。

| 展示内容 | 仓内依据 |
| --- | --- |
| 学校官网、图书馆 | [官网常量](../client/src/utils/school_website_embed.ts)、[图书馆默认地址](../client/src/utils/app_settings.ts) |
| App 下载、第三方开源身份 | [主仓 README](../../README.md) |
| 扫码、空教室、推荐应用 | [v1.5.1](../../RELEASE_v1.5.1.md)、[v1.5.0](../../RELEASE_v1.5.0.md)、[v1.4.15](../../RELEASE_v1.4.15.md) |

`src/app.json` 管理原生导航，`src/app.wxss` 与 `src/theme.json` 沿用[主 App 配色与字号](../client/src/config/design-tokens.ts)。`pages/notifications/index` 用 `pages/notice/index?key=…` 打开本地通知，找不到时可回到通知标签。

- M10 由 `pages/me/index` 接入既有 App 关联。预留服务路径 `src/services/link.js`，需先明确关联状态、确认、失效和解除契约。当前仅展示未关联说明。
- M11 从 `pages/home/index` 接入个人只读内容。预留 `src/services/academic.js`，依赖 M10 的有效授权和上游只读字段、时效、错误约定。关联无效时只保留公共内容。

上述服务路径仅为约定，未注册空页或按钮。接入时需同步更新构建清单与测试。回退本功能可单独回退 #1602 提交，无数据迁移。
