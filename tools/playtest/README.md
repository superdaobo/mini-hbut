# Fox Arcade 本地游玩工具
`npm ci --ignore-scripts --no-audit --no-fund`，安装有 Chrome 的本机执行 `npm test`；单测和真实无头浏览器分别可用 `npm run test:unit`、`npm run test:browser`。此包固定 playwright 版本，不下载浏览器，不访问 NAS，不使用账号。录像另需本机匹配的 Playwright ffmpeg（缺时显式报错，不宣称录像成功）。

```js
import {openBrowser,openTrial,PlayerBot,VIEWPORTS} from './player-bot.mjs'
import {attachBoundsGuard} from './bounds-guard.mjs'
const browser=await openBrowser()
const trial=await openTrial(browser,{gameId:'my_game',url:'http://127.0.0.1:4173/?debug=1',viewport:VIEWPORTS[1],record:true})
try {
 await trial.page.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__))
 const guard=await attachBoundsGuard(trial.page) // 棋盘应另传 {expectedCells:49}
 try {
  const bot=new PlayerBot(trial.page,{seed:17,delay:140})
  // 实际游戏按返回 hitboxes 决定动作；这只是点击协议示例，不是游戏通关策略。
  const result=await bot.play(({boxes})=>{const b=boxes.find(x=>x.kind==='action'&&x.visible!==false)
   return b?{kind:'click',x:b.x+b.w/2,y:b.y+b.h/2}:null},{maxMs:15000})
  await trial.json('run-17',result);await trial.screenshot('result-17')
 } finally { await guard.stop() } // stop 会抛出全过程中最早的问题，不能吞错
} finally {try{await trial.close()}finally{await browser.close()}}
```
默认输出到 `D:\wt\fox-arcade-evidence\<game_id>\`；测试或非 Windows 可用 FOX_ARCADE_EVIDENCE 指定本地路径。包含 build/source、种子、软件版本及输入策略后才可比较记录。游戏卡片自行提供 grid/entity 的真实屏幕矩形；工具额外采集 kit 按钮。纯网页 fixture 只证明底座，不代表任何成品已验收。每条游戏单仍须从真实输入获得 50+ seed 样本、三轮有依据的参数修正、六视口完整证据。应用内 Playwright 以 channel=chrome、headless=true；禁止调前台、更改系统音量、访问生产或上载录像。
