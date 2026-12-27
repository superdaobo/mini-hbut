import '../../../../playground-kit/tokens.css'
import './style.css'
import mark from './assets/night-post.svg'
import {createSafeStage,createHUD,createFixedLoop,createAudio,installDebug} from '../../../../playground-kit/index.js'
import {MiniHBUTGame} from '../../../_sdk/src/index.js'
import {CLUMSY_BIRD_ADAPTER} from './utils/game_sdk_adapter.js'
import {W,H,PX,defaults,limits,makeFlight,dailySeed,resultOf} from './game/flight.js'
import {makeScene} from './game/scene.js'

const MODULE_ID='clumsy_bird_hbut',id=MODULE_ID,q=new URLSearchParams(location.search),root=document.querySelector('#app')
const validLocal=['localhost','127.0.0.1','[::1]'].includes(location.hostname),test=validLocal&&q.get('debug')==='1'
const manualClock=test&&q.get('manual_clock')==='1'
const host=q.get('host_origin'),embedded=window.parent!==window
const hud=createHUD(root,{gameName:'夜航南湖'}),audio=createAudio()
const controls=document.createElement('div')
controls.dataset.pgControls='';controls.className='flight-controls'
controls.innerHTML='<button data-pg-action="takeoff" id="action"><b>寄出纸飞机</b><span>开始夜航 ↗</span></button><button data-pg-action="route" id="route">每日邮路</button>'
root.append(controls)
const stage=createSafeStage(root,{gameId:'clumsy_bird_hbut',width:W,height:H}),canvas=document.createElement('canvas'),art=document.createElement('div')
canvas.tabIndex=0;canvas.setAttribute('aria-label','飞行区：轻点抬头，按住后松开冲刺');stage.element.append(canvas)
art.className='flight-ticket';art.innerHTML='<div class="issue"><i></i> NANHU AIR POST <em>航空邮简 / 04</em></div><h1>纸飞机<span>夜航南湖</span></h1><div class="ticket-note"><span>湖工夜邮局　折翼航线</span><b>点一下抬头　·　长按松手冲刺</b><small>穿金环递信，绿环补充一层护盾。</small></div>'
stage.element.append(art)
const strip=document.createElement('aside');strip.className='route-strip';strip.innerHTML='<img alt=""><div><small>NANHU AIRMAIL　/　航线手册</small><b></b></div><i>04</i>';strip.querySelector('img').src=mark;root.append(strip)
const place={shelf:'一号书廊',willow:'二号柳岸',clock:'三号钟楼'}
const stamp=document.createElement('div');stamp.className='flight-stamp';stage.element.append(stamp)
const action=controls.querySelector('#action'),route=controls.querySelector('#route'),tune={...defaults}
const draw=makeScene(canvas,document.documentElement.dataset.pgTheme==='light',matchMedia('(prefers-reduced-motion:reduce)').matches)
let sim,dbg,run,gen=0,mode='daily',best=0,boardSeq=0,statusText='',seed=dailySeed(),started=false,frameStats={renders:0},lastHud='',firstBest
const localBest=()=>{try{return Math.max(0,parseInt(localStorage.getItem('clumsy_bird_best')||'0',10)||0)}catch{return 0}}
const rememberLocal=n=>{try{localStorage.setItem('clumsy_bird_best',String(n))}catch{}}
// A local test never initiates any SDK or production requests. CDN parent transport
// is selected by the shared SDK; a direct HTTP visit without a host is practice.
const hosted=!test && ((embedded && host && host!=='null' && host!=='*') || (!validLocal && q.has('rank_api') && q.has('student_id')))
const sdk=hosted?MiniHBUTGame.create({ gameId: MODULE_ID, adapter: CLUMSY_BIRD_ADAPTER }):null
if(!sdk&&!test)best=localBest()
if(sdk)firstBest=sdk.ready.then(async()=>{
  if(!sdk.capabilities.leaderboard)return
  const board=await sdk.leaderboard({board:'classic',scope:'school',limit:20})
  if(board.success){const me=board.entries?.find(row=>row.is_self);if(me)best=Math.max(best,Number(me.metric_value)||0,Number(me.score)||0)}
}).catch(()=>{})
const S=()=>sim.state
const reasons={lake:'纸翼掠过了湖面',roof:'飞出了云层航线',shelf:'碰到了书廊的书架',willow:'擦到了岸边柳梢',clock:'碰到了钟楼的拱门'}
function drawFrame(){frameStats.renders++;draw(S(),S().phase==='intro')}
const loop=createFixedLoop({update:dt=>{sim.tick(dt);updateHud()},render:drawFrame})
function updateHud(force=false){
  const s=S(),title=mode==='daily'?'每日邮路':'自由航线',caption=s.phase==='intro'?'轻点抬升，按住蓄力':s.shield?'气泡护盾已装载':s.dashLeft>0?'正在冲刺':s.holding&&s.charge>=tune.charge?'蓄力已满 · 松开冲刺':s.coolLeft>0?'回气 '+s.coolLeft.toFixed(1)+' 秒':'长按蓄力 · 松开冲刺'
  const key=[s.phase,s.score,s.level,s.gatesPassed,caption,title].join('|');if(!force&&lastHud===key)return;lastHud=key
  strip.querySelector('b').textContent=s.phase==='intro'?'书廊 → 柳岸 → 钟楼':('前方：'+(place[s.gates.find(g=>!g.passed)?.type]||'下一个邮门'))
  hud.update({phase:s.phase,score:s.score,level:title+' / 航段 '+String(s.level).padStart(2,'0'),hint:caption})
  art.hidden=s.phase!=='intro';stamp.hidden=s.phase==='intro';stamp.textContent='NANHU  /  '+String(s.gatesPassed).padStart(3,'0')+' 寄达'
  controls.hidden=['paused','result'].includes(s.phase)
  action.firstElementChild.textContent=s.phase==='intro'?'寄出纸飞机':'轻点抬头';action.lastElementChild.textContent=s.phase==='intro'?'开始夜航 ↗':'按住蓄力 ↗'
  route.textContent=s.phase==='intro'?title:(s.shield?'护盾已就绪':'飞行中');route.disabled=s.phase!=='intro'
}
function restart(opts={}){
  gen++;boardSeq++;run=null;started=false
  if(['daily','free'].includes(opts.mode))mode=opts.mode
  seed=Number.isSafeInteger(opts.seed)?opts.seed:mode==='daily'?dailySeed():crypto.getRandomValues(new Uint32Array(1))[0]
  sim=makeFlight(seed,tune,event);sim.state.mode=mode;statusText='';hud.clearOverlay();loop.pause();updateHud(true);drawFrame();dbg?.emit('restart',{seed,mode})
}
function fly(){if(S().phase!=='intro')return;void audio.unlock();audio.play('tap');sim.start();started=true
  if(sdk)run=sdk.startRun({replaceActive:true});updateHud(true);if(!manualClock)loop.start()}
function pause(why){if(S().phase!=='playing')return;S().holding=false;S().charge=0;S().phase='paused';loop.pause()
  updateHud(true);hud.showPause(why==='host'?'返回前先暂停；可以继续或回到大厅。':'信封还在空中，继续时将从这里接着飞。');dbg.emit('pause',{reason:why})}
function resume(){if(S().phase!=='paused')return;hud.clearOverlay();S().phase='playing';updateHud(true);dbg.emit('phase',{phase:'playing'});if(!manualClock)loop.resume()}
function event(type,data){
  if(type==='input')audio.play('tap',.38)
  if(type==='ring'||type==='shield')audio.play('good',.6)
  if(type==='shield')hud.combo('青瓷气泡 · 护盾 +1')
  if(type==='shield-break')hud.combo('护盾已挡下一次碰撞')
  if(type==='airmail')hud.combo('特快夜邮 · 精准穿环 +8')
  if(type==='dash'){audio.play('combo',.7);hud.combo('折翼冲刺！')}
  if(type==='combo'){audio.play('combo',.5);hud.combo(data.combo+' 连投')}
  if(type==='phase'&&data.phase==='result')finish()
  dbg?.emit(type,data)
}
function receipt(text){statusText=text;const p=root.querySelector('[data-pg-summary] .receipt');if(p)p.textContent=text}
function finish(){
  const s=S(),own=gen;loop.pause();updateHud(true);audio.play('fail',.5)
  hud.showResult({title:s.gatesPassed?'本程投递完成':'再折一封，重新起航',score:s.score,reason:(reasons[s.reason]||'本次航行结束')+'。穿过 '+s.gatesPassed+' 座门，投中 '+s.rings+' 枚环。'})
  const label=document.createElement('p');label.className='receipt';root.querySelector('[data-pg-summary]').append(label)
  const prior=best;best=Math.max(best,s.score)
  if(!sdk){if(!test)rememberLocal(best);receipt('练习航次 · 不上传成绩与奖励');return}
  if(!run){receipt('没有获得本局回执。');return}
  const current=run;receipt('等待本局服务端回执…')
  Promise.resolve(firstBest).then(()=>current.finish(resultOf(s,Math.max(prior,best)))).then(r=>{
    if(own!==gen||current!==run)return
    receipt(r?.uploaded?(r.settled?'成绩已结算':'成绩回执已收到'):r?.retryable?'本局待确认，请勿重复开局补分':'未上传，本局仅作练习')
    dbg.emit('settled',{confirmed:Boolean(r?.uploaded),score:s.score})
  }).catch(()=>{if(own===gen)receipt('结果待确认，请返回大厅查看流水。')})
}
async function board(){
  const panel=root.querySelector('[data-pg-summary]');if(!panel)return
  const seq=++boardSeq,old=panel.querySelector('.board-list');if(old){old.remove();return}
  const list=document.createElement('div');list.className='board-list';panel.append(list)
  list.textContent='正在查询真实成绩…'
  if(!sdk){list.textContent='练习模式不读取个人榜。请从已批准的游乐场入口查看。';return}
  try{const b=await sdk.leaderboard({board:'classic',scope:'school',limit:5});if(seq!==boardSeq||!list.isConnected)return
    list.textContent=b.success?(b.entries||[]).slice(0,5).map((r,i)=>(i+1)+'. '+r.display_name+'　'+r.score).join('\n')||'官方榜暂无记录':'官方榜目前不可用'
  }catch{if(seq===boardSeq)list.textContent='官方榜目前不可用'}
}
function exit(){if(embedded&&host){try{const origin=new URL(host).origin;if(origin===host&&origin!=='null'){
  parent.postMessage({type:'mini-hbut:game-sdk:exit',protocol_version:1,game_id:id},origin);return}}catch{}}restart()}
function down(e){if(e.button!==undefined&&e.button!==0)return;e.preventDefault();if(S().phase==='intro'){fly();return}
  if(S().phase==='playing'){e.currentTarget.setPointerCapture?.(e.pointerId);sim.down()}}
function up(e){e.preventDefault();sim.up()}
for(const el of [action,canvas]){el.addEventListener('pointerdown',down);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',()=>{S().holding=false;S().charge=0})}
action.addEventListener('click',e=>{if(e.detail===0&&S().phase==='intro')fly()})
route.addEventListener('click',()=>{if(S().phase==='intro')restart({mode:mode==='daily'?'free':'daily'})})
document.addEventListener('keydown',e=>{if(['Space','ArrowUp'].includes(e.code)&&!e.repeat&&['intro','playing'].includes(S().phase)){e.preventDefault();if(S().phase==='intro')fly();else sim.down()}})
document.addEventListener('keyup',e=>{if(['Space','ArrowUp'].includes(e.code))sim.up()})
root.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause(e.detail.source);if(a==='resume')resume();if(a==='restart'){restart({mode});fly()}if(a==='exit')exit();if(a==='leaderboard')void board()})
function boxes(){
  const m=stage.getMetrics(),rect=(id,label,x,y,w,h,kind)=>({id,label,x,y,w,h,kind,inViewport:true})
  const physical=(id,label,x,y,w,h)=>{const p=stage.toClient(x,y);return rect(id,label,p.x,p.y,w*m.scale,h*m.scale,'entity')}
  const out=[...root.querySelectorAll('[data-pg-action],[data-pg-hud]')].filter(e=>e.getClientRects().length&&e.checkVisibility())
    .map((e,i)=>{const a=e.getBoundingClientRect();return rect('node'+i,e.textContent,a.x,a.y,a.width,a.height,e.hasAttribute('data-pg-hud')?'hud':'action')})
  if(S().phase!=='intro'){
    out.push(physical('paper-plane','纸飞机',PX-19,S().player.y-13,38,26))
    // The canvas clips scrolling scenery; report its actually painted, visible slice.
    for(const g of S().gates){const x=Math.max(0,g.x-g.w/2),w=Math.min(W,g.x+g.w/2)-x;if(w<=0)continue
      out.push(physical('gateT'+g.id,'门上沿',x,0,w,g.y-g.gap),physical('gateB'+g.id,'门下沿',x,g.y+g.gap,w,H-g.y-g.gap))
      const rx=Math.max(0,g.x-10),rw=Math.min(W,g.x+10)-rx;if(!g.ring&&rw>0)out.push(physical('ring'+g.id,'投信环',rx,g.ringY-17,rw,34))
    }
  }
  return out
}
restart()
dbg=installDebug({gameId:id,version:'arcade.1',getState:()=>({...S(),renders:frameStats.renders}),getHitboxes:boxes,
  getTuning:()=>({...tune}),setTuning:(k,v)=>{const [lo,hi]=limits[k];if(v<lo||v>hi)throw RangeError('参数越界');tune[k]=v},
  restart,command(a){if(a==='pause')pause('debug');if(a==='resume')resume();if(a==='start')fly();if(a==='lift') {sim.down();sim.up()}}
},{loop,enabled:test})
stage.onResize(m=>{const b=root.getBoundingClientRect(),end=m.content.y+m.content.h,available=(controls.hidden?m.safe.y+m.safe.h:controls.getBoundingClientRect().top)-end
  strip.hidden=available<43;strip.style.top=(end-b.y+Math.max(3,(available-36)/2))+'px';strip.style.left=(m.content.x-b.x+2)+'px';strip.style.width=(m.content.w-4)+'px'
  canvas.width=Math.max(1,Math.round(m.content.w*Math.min(2,m.dpr)));canvas.height=Math.max(1,Math.round(m.content.h*Math.min(2,m.dpr)));drawFrame()})
window.addEventListener('pagehide',()=>{sdk?.dispose();loop.destroy();dbg.destroy();audio.destroy();hud.destroy();stage.destroy()},{once:true})
