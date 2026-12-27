# Playground Kit v1
无需 npm 或框架。在各游戏入口编译时引用这个目录的 `index.js` 和 `tokens.css`，详见 `docs/playground/contract-playground-kit.md`。不要由游戏请求 NAS 下载静态资产。舞台根元素独占一个游戏视口；CSS 对逻辑场景等比适配，原生按钮另在真实 CSS 像素层呈现。

```js
import { createHUD, createSafeStage, createAudio, createFixedLoop, installDebug } from '../../../../playground-kit/index.js'
import '../../../../playground-kit/tokens.css'
const root = document.querySelector('#game')
const stage = createSafeStage(root, { width: 360, height: 480 })
const hud = createHUD(root, { gameName: '游戏名' })
const sound = createAudio()
const loop = createFixedLoop({ update: dt => game.advance(dt), render: a => game.draw(stage.element,a) })
const debug = installDebug(game.hooks(), { loop })
root.addEventListener('pg:action', e => {
  if (e.detail.action === 'pause' && game.phase === 'playing') {
    game.phase = 'paused'; loop.pause(); hud.showPause(); debug.emit('pause',{source:e.detail.source})
  }
  if (e.detail.action === 'resume' && game.phase === 'paused') {
    game.phase = 'playing'; hud.clearOverlay(); hud.update({phase:game.phase}); loop.resume(); debug.emit('phase',{phase:game.phase})
  }
  // restart / exit / leaderboard 同样由调用者执行，绝不能在这里自行记账。
})
```
传入 game.hooks() 的所有函数均以闭包/已绑定对象提供。getHitboxes() 为每个真实互动格、角色、UI 提供实际 client 矩形；不要返回逻辑点或 DPR 像素。DOM 关键区域用 `[data-pg-controls]` 标记底部按钮带，舞台会预留其高度；上部 HUD 及 query `container=miniapp` 的宿主返回/胶囊区自动避让。result 可额外传 `leaderboard:false`（五子棋不出现个人分榜按钮）。真实手势中 unlock()；销毁时分别 destroy()，让活动窗口释放监听/RAF/音频，不会保留前局句柄。

`../../tools/playtest/tests/fixture.html` 是完整、可运行的 25 格控件例子。测试目录 `npm ci && npm test`；PowerShell 可先设置 `$env:PG_RECORD_FIXTURE='1'`，在六视口测试中另外录制一段 390×844 真实触屏点击和至少 20 次重开的录像。
