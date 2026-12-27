# 南湖环线 · 湖工跑酷（C09）

新模块 `hbut_campus_dash`，order=12。小狐沿南湖门、图书馆、实验楼跑向 304 m 终点。点按/空格起跳，空中再点二段跳；下划或 ↓ 滑铲，横划或 D 冲刺磁场。原创 SVG 画了暮色校园、湖面/远山/校舍三层景深、狐狸及每一种障碍道具；轻主题改为奶油茶纸。世界宽 540，角色中心 x=129（23.9%），身体前方约 74% 用于预判；障碍从最右边完整出现，速度平滑趋近 158 逻辑像素/秒封顶。

躲栏杆/单车/低伞棚获得里程分；茶点券、滑板护盾、磁铁、节奏带和 177 m 夜巡段均有触发记录。只有真实闪避后才开始计分，挂机 0 分且不结算。冲刺时安全穿过障碍、磁吸收券和滑着通过节奏带获得额外技巧分。HUD 先暂停再确认退出，发带游戏 ID 与协议版本的宿主消息。

## 重现与数据边界

在 `project` 下执行 `npm ci --no-audit --no-fund`、`npm run build`、`npm test`：洁净安装和构建成功，70/70 测试通过（含 64 个静止种子必撞、双跳/暂停/限速/确定性/契约）。`vue-tsc --noEmit --skipLibCheck --target ES2022 --module ESNext --lib ES2022,DOM src/tuning.ts` 通过。脚本 `tools/play-runner.mjs` 使用仓库 `tools/playtest`（或 `FOX_PLAYTEST_KIT`），始终 headless Chrome，仅允许回环资源，每次限时 55 秒。以下均是实际运行方法：

```text
node tools/play-runner.mjs batch Final 301 8
# 连续起始种子 309、317、325、333、341 各 8；349 跑 4，共 52 个不同种子
node tools/play-runner.mjs prove VerifiedRoute 1 1
node tools/play-runner.mjs quality PerfReady 1 1
node tools/play-runner.mjs trace primed-trace 1 1
node tools/play-runner.mjs gallery H375 0 1
node tools/play-runner.mjs video H390 1 1
node tools/play-runner.mjs gallery H412 2 1
node tools/play-runner.mjs gallery H768 3 1
node tools/play-runner.mjs gallery H1280 4 1
node tools/play-runner.mjs gallery H320 5 1
```

机器人观察 SVG 上可见障碍的位置、方向和跑者运动，投递真实键盘、鼠标、触屏输入。不用 debug 改分、传送、跳关或生成有利道具。批量测试只用种子重开、Playwright 浏览器时钟推进；相同比较组的行动延迟与误触算法保持不变。录像/首帧另用墙钟实测。

## 三轮修改（相同 8 个种子 77–84）

|版本|P50 / P90|均分|实际观察和针对性变化|
|---|---:|---:|---|
|基线 R0|10.133 / 31.700 s|1158.88|3 次撞单车、1 次撞伞、4 次通关。新手在车前 59 ms 起跳；迟缓者有一次晚 24 ms，体验偏苛。|
|R1|10.133 / 31.700 s|1173.25|起跳 346→365、二跳 288→298，着陆缓冲 65→115 ms；前 3 次仅给已经起跳的贴边脚尖微量宽容，挂机仍撞。单车死因 3→2，种子 78 从单车后推进到低伞。竖屏加入路线卡和前方动作提示。|
|R2|10.133 / 31.700 s|1174.25|针对伞棚，滑铲 650→870 ms，下划超过 16px 立即触发，不再等松手；实测按住未松手时还有 0.87 s，750 ms 后仍有效。死因仍为 2 单车、2 伞、4 通关，但种子 81 走得更远。|
|R3|10.133 / 31.700 s|1359.25|针对普通/高手同分，磁场 1100→1420 ms、半径 80→105，并奖励真正带磁场穿越、吸券和滑铲过带。普通/高手均分由 2004/1998 变为 2269/2473；迟缓者并不会自动获得此奖励。|

最终 52 局（301–352）：P50 **31.333 s**，P90 **31.667 s**；均分 **1537.54**。终点 29、碰低伞 10、单车 9、栏杆 4。每类 13 局：盲玩 **462.85**（1 通）、普通 **2007.31**（11 通）、300 ms 延迟+10%误触 **1230.15**（4 通）、高手 **2449.85**（13 通）。护盾实际消耗 10 次。另一次真实零输入 4.533 s 撞上首栏，0 分。

## 路况与性能证据

- 六视口最终连续守卫 398 次，0 越界，含动作按钮 ≥44px；批量另有 6716 次动态采样。早先 320×568 的线路装饰卡虽然没挡按钮，却压住 HUD 文字；视觉审查后改成按剩余垂直空间隐藏，并加上线路卡/说明卡实际几何重叠检查。最终 36 张 PNG（每尺寸 6 张：开场、暂停、两个动作、结算、榜单），一段 **15.48 秒**实录。
- 首次冷启动原会把地图、字体和音频初始化压到输入时，首帧有 128–346 ms 延迟。改为开场实际加载并绘制地图，得到稳定绘制后再启用入口；本机按钮可用后进入游戏首绘 **19.4 ms**、首个真实 keydown 到下帧 **2.7 ms**，独立连续 6 次输入 0.4–2.7 ms。2.1 s headless rAF 原始均值 296.2 fps（不代表手机显示器刷新率）。75 次物理模拟重开的有效游戏时间 305.3 s：同一帧位 DOM 节点恒定 203，采样堆 2.88 / 3.07 / 3.08 / 3.09 MB；非 5 分钟墙钟长跑。
- 真实输入触发六个断点：`distance>=10`、`player.y>12`、`combo>=2`、`score>=420`、`level>=2`、`distance>=177`。验证赛程记录所有四种拾取、2 次冲刺、4 次节拍闪避、夜巡及终点。
- 证据：`D:\wt\fox-arcade-evidence\hbut_campus_dash\` 下 `R0..R3-77.json`、`Final-*.json`、`VerifiedRoute.json`、`PerfReady.json`、`primed-trace.json`、`H*-metrics.json` 与 `page@8720104e482827ece154386c44d0a372.webm`。均不提交 Git。

## 正式链路

从本模块 `module.json.arcade_contract` 创建 B1 公共 adapter。仅 verified 主机正式局、至少一次有效闪避才执行 SDK 结算；metric 为整数 `distance_m`，extra 仅 `comboPeak/shieldsUsed/dodges`。只显示来源 v2、board=verified 的成绩；不可用/练习时直说不可用，不用旧榜、全局 XP 或本地伪榜替代。D1 需用本地 BFF 验证 CDN 宿主注入 parent_rpc_v1 和真正结算/排名；此游戏机器人未向生产发请求。
