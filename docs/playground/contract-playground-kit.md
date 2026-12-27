# playground-kit v1 冻结契约
责任边界：B2 定义、B3 实现与推送 `feat/fox-playground-kit`、各游戏消费；D1 验收。本文是接口，不是已通过的实测报告。适用 7 款重做＋五子棋＋2 款新游；2048 与合成保持原页。图形参考同目录 research-A2-visual.md。

## 一个入口和 CSS
原生 ES module，唯一公开入口 `website/playground-kit/index.js`，独立样式 `website/playground-kit/tokens.css`。Vite 在构建时内联/打包依赖，成品不得依赖 NAS、源目录或异站 CDN 去取 kit；例如从 `website/modules-src/<id>/project/src/main.js` 引用 `../../../../playground-kit/index.js`。不依赖全局 Vue/React。所有销毁方法可重复调用；每个游戏一套实例，不把令牌、玩家身份或结算能力放在 kit。以下是模块的全部**必需** named exports（TypeScript 形状说明，并非要求运行 TS）。

```ts
type Unsub = () => void
type Theme = 'dark' | 'light'
type Phase = 'intro' | 'playing' | 'paused' | 'result'
type Rect = { x:number; y:number; w:number; h:number }
type Bounds = { id:string; label:string; x:number; y:number; w:number; h:number;
  inViewport:boolean; kind:'action'|'cell'|'entity'|'hud'; visible?:boolean; transitionUntil?:number }
type StageView = { viewport:Rect; safe:Rect; content:Rect; scale:number; dpr:number; reserved:Rect[] }
function createSafeStage(root:HTMLElement, opts?:{width?:number;height?:number;container?:boolean}):
  { element:HTMLElement; getMetrics():StageView; toClient(x:number,y:number):{x:number;y:number};
    onResize(cb:(v:StageView)=>void):Unsub; destroy():void }
function createHUD(root:HTMLElement, opts:{gameName:string}):
  { element:HTMLElement; update(v:{phase?:Phase;score?:number;level?:string;hint?:string}):void;
    showPause(reason?:string):void;
    showResult(v:{title:string;score:number;reason:string;reward?:string}):void;
    clearOverlay():void; combo(text:string):void; destroy():void }
function createAudio(opts?:{muted?:boolean}):
  { unlock():Promise<void>; setMuted(muted:boolean):void;
    play(cue:'tap'|'good'|'combo'|'fail'|'win', strength?:number):void; destroy():void }
function createFixedLoop(opts:{update:(dtSeconds:number)=>void;render:(alpha:number)=>void;
  stepMs?:number;maxSteps?:number}):
  {start():void;pause():void;resume():void;step(ms:number):void;setTimeScale(scale:number):void;destroy():void}
type GameHooks = {gameId:string;version:string;getState():object;getHitboxes():Bounds[];
  restart(opts?:{seed?:number;mode?:string;level?:number}):void;command(action:string,payload?:object):void;
  getTuning():Record<string,number>;setTuning(key:string,value:number):void}
function installDebug(hooks:GameHooks, opts:{loop:ReturnType<typeof createFixedLoop>;enabled?:boolean}):
  {emit(type:string,data?:object):void;destroy():void}
```

### 样式与舞台
- 默认暮色。由入口读取 `?theme=light|dark` 并设 `document.documentElement.dataset.pgTheme`，非法/缺省用 dark；奶油主题选择器 `[data-pg-theme="light"]`。不让未加载图片影响前景可读性。
- CSS 最少 `--pg-bg` #121A2A/#FAF5EC、`--pg-panel` #1E2B45/#EDE4D3、`--pg-ink` #F7F3EB/#3D2F2B、`--pg-muted` #A9B6C9/#5E6860、`--pg-accent` #F2C17A/#386451、`--pg-on-accent` #3D2F2B/#FAF5EC、`--pg-focus` #5CC8B5/#386451、`--pg-danger` #D97762/#973A2D；`--pg-radius-card:22px`, `--pg-radius-control:15px`, `--pg-hit-min:44px`，`--pg-safe-top/right/bottom/left` 对应四个 env(safe-area-inset-*)。动画遵守 prefers-reduced-motion。主题不通过反相 canvas 实现。
- root 中追加 `[data-pg-stage]`，默认逻辑场地 360×520，使用者可定；保持等比（contain），在 **可用区域** 内居中。getMetrics 的 viewport/safe/content/reserved 及所有 hitboxes 均为真实 CSS client 像素，与 getBoundingClientRect、Playwright 点击坐标同系；考虑 visualViewport.offsetTop/offsetLeft，不乘 DPR。DPR 只设置 canvas 后备像素。toClient 转逻辑点。监听 resize、visualViewport resize/scroll；100dvh 兼容有回退。
- 页面上部若有宿主返回/胶囊，整条 HUD 放在其下或使用 reserved 排除矩形，宿主 UI 不归游戏伪造。容器模式按 query container=miniapp 或显式 opts.container；无桥不假称原生。无测量时顶部左右分别保守预留 52×48、96×48（再加 safe-area）；底部预留 max(env(bottom),12px)。场地高度扣除实测 HUD 和操作区，不许把 44px 控件跟画布等比缩到不可点。15×15 等棋盘单元是 cell（不适用 44px，如适用则 320 宽物理不可实现），整盘全可达且无滚动；独立按钮一律 ≥44×44 CSS px。
- 横屏/窄屏先压缩 HUD 次要文案、用横排/换行，不能裁场地或末行；视差、饰物不得上报为可操作盒。每个核心 canvas 实体换算屏坐标，每个核心 DOM 控件用 rect 报，不能把整盘一盒冒充全格。

### DOM、事件与暂停
- HUD 追加 `[data-pg-hud]`，可观察字段 `[data-pg-field=score|level|hint]`；弹层 `[data-pg-overlay=pause|result]`，原生 button 使用 `data-pg-action=pause|resume|restart|exit|leaderboard`、可见中文名、焦点返回触发点。冻结动作事件 **`pg:action`**，在 root 冒泡派发 CustomEvent，detail 为 `{action:'pause'|'resume'|'restart'|'exit'|'leaderboard',source:'button'|'keyboard'|'host'|'visibility',reason?:string}`。游戏是 phase 的唯一拥有者；点击只发意图，游戏切 phase、停表和物理，再调用显示方法。连击横幅用 combo 并尊重减少动效，结算只显示后端回执中的奖励，不自己算 coin。
- 首次进入 intro→用户开始→playing。ESC/宿主返回/切后台 blur 或 visibility hidden 的任一分支均只暂停一次。切回前台保持暂停，用户点击“继续”才 resume；不补过去的时间。宿主先检查当前活动 frame.source 与固定 origin 后传 `mini-hbut:game-sdk:back`；适配器转为 pg:action(pause,host)。paused/result 中退出让外层执行，游戏不直接关 WebView。
- Web Audio 须在真实手势 unlock，没解锁/浏览器不支持/被系统拒绝时 play 安静返回，mute 立即生效。只用短原创非音乐音色；不加载游戏原声、采样或远程音轨。结果状态视觉有数值与文字，不依赖音效。
- 固定 dt 默认 1000/60ms，dtSeconds 总为 stepMs/1000，累加器最多 8 步/帧，超额丢弃不追补；render(alpha) 插值系数 0..1，pause/resume 清掉墙钟间隔。step 仅执行整步＋保留余量，不制造游戏结果；scale 仅允许有限 0.25..4。

## Debug 与证据
生产无 debug 控制时只暴露只读 getState/getHitboxes/getEventLog/getTuning、gameId/version；仅受控开发/明确本地测试模式 `?debug=1` 挂完整方法。公开原站远端数据与调试得分不得无提示混用；测试用本地空授权或固定夹具，不得触生产接口。以下名字不允许游戏各自改写：
```ts
interface PlaygroundDebug {
 gameId:string; version:string; getState():object; getHitboxes():Bounds[];
 setSeed(seed:number):void; restart(opts?:{seed?:number;mode?:string;level?:number}):void;
 setTimeScale(scale:number):void;step(ms:number):void;command(action:string,payload?:object):void;
 setBreakpoint(predicateId:string):void;onBreakpoint(cb:(info:{predicateId:string;event:object})=>void):Unsub;
 getEventLog():Array<{t:number;type:string;data:object}>;getTuning():Record<string,number>;
 setTuning(key:string,value:number):void;
}
```
- installDebug 暴露为 window.__PLAYGROUND_DEBUG__。getState 须可序列化，包含 phase、score、level、seed、逻辑时间及玩法有效状态；读 API 返回快照而非真实可变引用。setSeed(seed) 等价 restart({seed})；seed 为有限整数，伪随机可重放。每游戏 tuning 集中，参数白名单＋上下界；不接受任意字段、函数或字符串求值。
- debug.emit(type,data) 记录最近 200 件事件，t 单调 ms，必要记录 input、phase、combo、collision、score、pause、settled 及关卡事件。断点使用受限解析/白名单，如 score>=500、level>=3、combo>=5、player.y<safeTop；不 eval，越阈单次通知，未知谓词报清晰错误，空字符串清空。onBreakpoint 返回注销函数。destroy 清除属于本实例的全局、监听、帧、音频节点与事件缓冲。
- 工具 `tools/playtest/bounds-guard.mjs` 导出 `assertBounds(boxes, metrics)`（失败 throw，包含 id、viewport、矩形、原因），以及 `attachBoundsGuard(page,opts?) → Promise<{check():Promise<void>;stop():Promise<void>}>`。guard 每 ≤200ms、phase/暂停/换关/结算立即查；visible=false 仅给实际隐藏对象，有限入退场上限 300ms，不能隐藏整盘逃检。独立按钮检查 44px、全部关键盒检查可视、安全区域/宿主保留区与 home 区，棋盘逐格。轮询异步错误在下一次 check/stop 必须抛出。
- 6 视口（375×667、390×844、412×915、768×1024、1280×800、320×568），Chrome headless 实际 pointer/key/touch 操作。游戏每款三轮：改前证据→调参→重测；总计 50+ 不同种子、盲玩、300ms 延迟＋10%误触、80ms 熟练模式，记 P50/P90、得分、失败原因/通过率。记录首屏、游玩、高潮、暂停、结算、榜/对战替代页；15–30秒视频、20 次重开资源趋势。测试 harness 不改 state/分数通关，不把仅截图宣称为真游玩。
