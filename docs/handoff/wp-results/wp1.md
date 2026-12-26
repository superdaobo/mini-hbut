# WP1 交接｜首页天气、公告与配置来源

| 项目 | 值 |
| --- | --- |
| 主仓（未改） | `D:\Documents\C_learn\成绩查询\tauri-app` |
| 专属 worktree | `D:\wt\mh-log-20261226\client-wp1` |
| 本地分支 | `feat/mh-fix-20261226-wp1` |
| 基线 | `513079e06358836911518bbfa14a3be40c45e531`（认领后 fetch 的 `origin/main`） |
| 代码 HEAD | `fe64843548a53611b39137a84c2d91c8be833f64` |
| 结果提交 | 本文件单独提交；完整文档提交号见 `git log -1 --format=%H -- docs/handoff/wp-results/wp1.md`。 |

## 交付内容

- 天气有数据时只显示图标和温度。读屏仍能读出天气状况，点击仍开原详情；无数据保留重试和加载提示。窄屏不折行。
- 通知卡片支持行内加粗、斜体、代码等；标题转纯文本；空摘要回退正文，去掉重复首行、块级标记、链接目标与 HTML 属性。摘要限两行。只有打开列表才加载 DOMPurify（Vite 将其与 Markdown 分在同一块）；加载失败或不支持则通过 Vue 插值显示纯文本，不注入未消毒标记。
- 已读使用独立的 `hbu_home_notice_read_v1`，按条目键、时间和内容指纹区分版本。打开面板不标记；从铃铛或首页搜索打开详情只消掉该条，最后一条读完或点「全部已读」清除总红点。最多持久化 500 条 FIFO；同一屏即便超过 500 条也能全部标读，重启后按 500 条上限恢复。强制确认不走这条写入路径。
- 详情改为自然高度，窄屏上限 `min(78dvh, 680px)`，宽屏 `min(72dvh, 680px)`，长正文内部滚动。返回保留列表，关闭退出当次交互。
- 配置优先使用 `${PRIMARY_BACKEND_ORIGIN}/school/remote-config.json`，失败按原顺序走 GitCode API v5、raw、代理；保留本地打包兜底。无新增 npm 依赖。

## 改动清单

以下 15 个文件均相对 `apps/client/src/`：

- `app/composables/useAnnouncementModalNavigation.ts`
- `components/AnnouncementDetailModal.vue`
- `features/home/useHomeNoticeCenter.ts`
- `styles/surfaces/home-layouts.css`
- `styles/views/Dashboard.scoped.css`
- `templates/views/Dashboard.html`
- `utils/home_notice_center.spec.ts`
- `utils/home_notice_center.ts`
- `utils/home_notice_read.spec.ts`
- `utils/home_notice_read.ts`
- `utils/i18n/messages/en.ts`
- `utils/i18n/messages/ja.ts`
- `utils/i18n/messages/zh-CN.ts`
- `utils/remote_config_defaults.ts`
- `utils/remote_config_gitcode_source.spec.ts`

## 测试与可复核证据

以下命令的工作目录为本 worktree 的 `apps/client`，均使用 60 秒外层超时保护，超时停止本次进程树；无超时。使用已有的 node_modules Junction，不安装新依赖。

1. **Vitest：10 文件，55 通过 / 0 失败**（最终版本）。命令：
   ```powershell
   node node_modules/vitest/vitest.mjs run --maxWorkers=2 src/utils/home_notice_center.spec.ts src/utils/home_notice_read.spec.ts src/utils/remote_config_gitcode_source.spec.ts src/styles/home_dashboard_contract.spec.ts src/styles/liquid_glass_primitives.spec.ts src/utils/i18n_coverage.spec.ts src/app/coordinators/RemoteConfigCoordinator.spec.ts src/utils/website_demo_fa_icons_contract.spec.ts src/utils/remote_config_snapshot.spec.ts src/app/viewHostResolver.spec.ts
   ```
2. **类型检查通过**：`node node_modules/vue-tsc/bin/vue-tsc.js --noEmit -p tsconfig.json`，退出码 0。显式暂存的文件通过 `git diff --cached --check`。
3. **真实 Chromium：1 个完整离线场景通过 / 0 失败**。使用专属浏览器上下文、真实 Dashboard 和本地 Vite；拦截所有对外请求。此 Windows 机复跑：`node "$env:TEMP\mh-wp1-wave1-20261226\notice-dom.cjs"`（临时脚本不随 Git 分支提交）。可人工复核：准备 3 条本地公告，一条正文首行重复标题且含粗体和多余 HTML 属性，一条长正文可从首页搜索定位，一条短正文。逐项打开、返回、全部已读，刷新；再保持时间/ID 只改正文并刷新。
   - 375×750：按钮仅 `22°C`，详情仍显示天气状况；另用 `-10°C` 和模拟 44px 扫码位验证顶部不挤压。短公告详情实测 **214px**，长公告 **585px**；1024×900 下长公告 **648px**，两种尺寸长正文均能内部滚动。
   - 列表真实 DOM 渲染 `<strong>`，无块级标签、外链或原始属性；详情栏标题也不露出 Markdown 标记。列表中 3→2（打开甲并返回）→1（搜索乙）→0（全部已读），刷新仍为 0，强确认原值不变。只改正文后恢复 1 个红点，逐条读完后两个层级都消失。
   - 初次调试中的回环 DNS 规则、演示账号夹紧空快照和过窄的 Markdown DOM 选择器已修正；上述数字来自最终脚本成功运行，而非静态推断。
4. **`npm run check:architecture` 整体退出 1**：`check_arch_guards.mjs` 全部通过；随后 `check_god_files.mjs` 唯一失败是未改的 `src/utils/api.ts` 有 **1003 行（上限 1000）**。已从基线提交直接读取并验证同为 1003 行，不跨包修复。
5. 完整 production build、全量 Vitest 交给 WP-INT（并行阶段仅运行针对性用例）。Rust 无改动，未运行 Cargo。未做真机相机、生产配置可达性或 NAS 部署测试。

## 集成提醒

- 正常合入本分支即可，无额外接线；现有 Dashboard 组合式绑定内提供 `hasUnreadHomeNotices`、条目与全部已读动作，未改边界外的 `Dashboard.vue`。详情打开事件是搜索副本与原始公告指纹对齐的交汇点。
- 主章程行为/写入范围偏差：0。请 WP-INT 区分上述基线架构门禁与本包测试，并在最终构建检查首屏包体；不要为消除红点清空强确认记录。未 push、未部署、未写生产数据。
