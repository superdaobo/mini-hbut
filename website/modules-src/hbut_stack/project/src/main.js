import './style.css'
import { MiniHBUTGame } from '../../../_sdk/src/index.js'
import { HBUT_STACK_ADAPTER } from './utils/game_sdk_adapter.js'
import {createHUD,createSafeStage,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {newGame,advance,drop,repair,shapes,W,H,faces} from './game/arcade.js'
import {TUNING,tune} from './game/tuning.js'
import {render} from './scene.js'

const MODULE_ID = 'hbut_stack'
const sdkGame = MiniHBUTGame.create({ gameId: MODULE_ID, adapter: HBUT_STACK_ADAPTER })
const app=document.getElementById('app'),q=new URLSearchParams(location.search),t={...TUNING},audio=createAudio()
const hud=createHUD(app,{gameName:'暮色叠塔'}),stage=createSafeStage(app,{width:W,height:H})
const make=(tag,cls,parent,text)=>{const n=document.createElement(tag);n.className=cls||'';if(text!==undefined)n.textContent=text;parent.append(n);return n}
const c=make('canvas','scene',stage.element),ctx=c.getContext('2d')
const print=make('div','print',stage.element);make('small','',print,'南湖营造局  /  NO. 01');make('strong','',print,'暮色叠塔');make('i','',print)
const weather=make('div','weather',stage.element);weather.setAttribute('aria-hidden','true')
const progress=make('div','shot-clock',stage.element);const progressFill=make('i','',progress);progress.setAttribute('aria-hidden','true')
const note=make('p','mode-note',stage.element,'看准金菱与青点重合，点一下，落一层。')
const aMark=make('span','marker active',stage.element),bMark=make('span','marker goal',stage.element)
aMark.setAttribute('aria-label','移动金菱');bMark.setAttribute('aria-label','落点青标')
const controls=make('div','',app);controls.dataset.pgControls=''
const keyButton=(id,name,cls)=>{const n=make('button',cls,controls,name);n.type='button';n.id=id;return n}
const play=keyButton('drop','开始营造','major'),coupon=keyButton('repair','回正 ×1'),mute=keyButton('mute','音效')
const board=make('dialog','',app);board.id='rank-dialog';make('h2','',board,'暮色叠塔 · 校榜')
const rankScopes=make('div','rank-scopes',board);let rankScope='school',rankRequest=0
for(const [scope,label] of [['school','全校'],['class','本班'],['class_total','班级总分']]){const b=make('button','',rankScopes,label);b.type='button';b.dataset.scope=scope;b.onclick=()=>{rankScope=scope;void ranks()}}
const content=make('div','',board),close=make('button','',board,'收起榜单');close.onclick=()=>board.close()
let isMuted=false
mute.addEventListener('click',()=>{void audio.unlock();isMuted=!isMuted;audio.setMuted(isMuted);mute.textContent=isMuted?'静音':'音效';mute.setAttribute('aria-pressed',String(isMuted))})
let seed=Number(q.get('seed')||Math.floor(Math.random()*0x7fffffff))>>>0,state=newGame(seed,t),run=null,generation=0,finished='',dbg,clockBucket=-1
state.phase='intro'
const fx={t:0,life:0,x:180,y:180,text:''}
const light=document.documentElement.dataset.pgTheme==='light'
function signal(type,data={}){dbg?.emit(type,data)}
function update(){
 const p=state.phase,s=state
 hud.update({phase:p,score:s.score,level:p==='intro'?'街机房 · 01':s.layers+' 层 · '+faces[s.layers%faces.length],
   hint:p==='intro'?'跟着标记落下第一层':s.layers>=5?'看风向，听落点':'金菱碰青标时落下'})
 play.textContent=p==='intro'?'开始营造':p==='result'?'本局落成':'落下一层  ↓'
 controls.hidden=!['intro','playing'].includes(p);coupon.textContent='回正 ×'+s.repairs
 coupon.classList.toggle('needed',s.repairs>0&&s.blocks.at(-1).width<t.initialWidth*.60)
 coupon.disabled=p!=='playing'||!s.repairs||!s.layers||s.blocks.at(-1).width>=t.initialWidth-1
 note.hidden=p!=='intro'&&!(p==='playing'&&s.layers<1);note.textContent=p==='intro'?'看准金菱与青点重合，点一下，落一层。':'金菱移动到青标上方，就点「落下一层」。'
}
const motionPref=matchMedia('(prefers-reduced-motion: reduce)')
function draw(){const m=stage.getMetrics();if(!m?.scale)return
 const ratio=Math.min(3,m.dpr),px=Math.max(1,Math.round(m.content.w*ratio)),py=Math.max(1,Math.round(m.content.h*ratio))
 if(c.width!==px||c.height!==py){c.width=px;c.height=py}
 const remaining=Math.max(0,1-state.shotMs/t.shotMs);progress.hidden=state.phase!=='playing';progressFill.style.transform='scaleX('+remaining+')';progress.classList.toggle('urgent',remaining<.24)
 const weatherText=state.layers<5?'◇  微风未起':(state.wind>=0?'东风  →':'←  西风');if(weather.textContent!==weatherText)weather.textContent=weatherText
 render(ctx,state,t,{...m,reducedMotion:motionPref.matches},fx,light)
 const bs=shapes(state)
 const mark=(el,b,y)=>{el.hidden=state.phase==='result'||!b;if(!b)return
   el.style.left=(100*(b.x+b.width/2)/W)+'%';el.style.top=(100*y/H)+'%'}
 mark(aMark,bs.moving,bs.moving?.y-28);mark(bMark,bs.base,bs.base.y-7)
}
function restart(value){if(value!==undefined)seed=value>>>0;else seed=(Math.imul(seed,1664525)+1013904223)>>>0
 generation++;finished='';hud.clearOverlay();state=newGame(seed,t);fx.t=0;clockBucket=-1
 run = sdkGame.startRun({ replaceActive: true });update();draw();loop.resume()
 signal('restart',{seed});signal('phase',{phase:'playing'})
}
async function finish(){
 if(finished||state.phase!=='result')return
 const g=generation;finished='pending';loop.pause();state.moving=null;update();draw()
 const endedReason=state.reason==='timeout'?'timeout':'lost', why=endedReason==='timeout'?'吊索等候超时，风把这一层带走了。':'楼层未落在上一层上。下回可用回正券加宽承托面。'
 const display=reward=>hud.showResult({title:'南湖钟楼 · 今夜落成',reason:state.layers+' 层 · '+why,score:state.score,reward,leaderboard:Boolean(sdkGame.capabilities.leaderboard)})
 display('正式成绩以服务端回执为准');signal('settled',{reason:state.reason,score:state.score,layers:state.layers,local:true});audio.play('fail')
 if(!run||!sdkGame.capabilities.canSubmit){finished='local';if(g===generation)display('本机练习，不计入正式榜单');return}
 try{const outcome=await run.finish({score: state.score,maxLevel: state.layers || 0,
   moveCount: state.layers || 0,durationMs: Math.max(0, Date.now() - run.startedAt),endedReason,
   extra:{perfectCount: state.perfectCount || 0,perfectCombo: state.perfectCombo || 0,repairsUsed:state.repairsUsed}})
   if(g!==generation||state.phase!=='result')return
   finished=outcome?.uploaded?'confirmed':'unconfirmed';display(outcome?.uploaded?'服务器已确认本局成绩':outcome?.message||'未收到上传确认')
 }catch{if(g===generation&&state.phase==='result'){finished='unconfirmed';display('网络中断，未收到上传确认')}}
}
function action(kind){if(state.phase!=='playing')return
 if(kind==='repair'){if(repair(state,t)){audio.play('good');hud.combo('回正券 · 承托面加宽');signal('repair',{left:state.repairs,width:state.blocks.at(-1).width});update();draw()};return}
 const result=drop(state,t);if(!result)return;signal('input',{action:'drop'});signal(result.type,result)
 if(state.phase==='result'){void finish();return}
 const b=shapes(state).base;fx.life=result.type==='perfect'?430:240;fx.t=fx.life;fx.x=b.x+b.width/2;fx.y=b.y;fx.text=result.type==='perfect'?'PERFECT · 齐檐':'+'+result.gain
 if(result.type==='perfect'){audio.play(state.perfectCombo>=3?'combo':'good');if(state.perfectCombo>=3)hud.combo('连檐 ×'+state.perfectCombo)}else audio.play('tap')
 signal('score',{value:state.score});update();draw();signal('level',{level:state.layers})
}
const loop=createFixedLoop({update:dt=>{if(state.phase!=='playing')return;advance(state,dt,t);fx.t=Math.max(0,fx.t-dt*1000)
 const b=Math.floor(state.shotMs/350);if(clockBucket!==b){clockBucket=b;signal('line',{wind:state.wind})}
 if(state.phase==='result')void finish()},render:draw})
const bounds=(b,id)=>{const m=stage.getMetrics(),pad=2,p=stage.toClient(b.x-pad,b.y-b.dy-pad);return {id,kind:'entity',x:p.x,y:p.y,w:(b.width+b.dx+2*pad)*m.scale,h:(17+b.dy+pad*2)*m.scale,visible:true}}
function hitboxes(){const out=[];const pp=shapes(state);for(const b of pp.blocks)out.push(bounds(b,'floor-'+b.layer))
 if(state.phase!=='result'&&pp.moving){const b=pp.moving,rec=bounds(b,'moving-floor');const m=stage.getMetrics();rec.y-=20*m.scale;rec.h+=20*m.scale;out.push(rec)}
 for(const [id,el] of [['drop',play],['repair',coupon],['mute',mute],['rank-close',close]]){if(el.getClientRects().length&&el.checkVisibility?.()!==false){let r=el.getBoundingClientRect();out.push({id,kind:'action',x:r.x,y:r.y,w:r.width,h:r.height,visible:true})}}
 return out
}
dbg=installDebug({gameId:MODULE_ID,version:'arcade.1',getState:()=>({phase:state.phase,score:state.score,level:state.layers,combo:state.perfectCombo,seed:state.seed,elapsedMs:Math.round(state.elapsedMs),timeLeft:(t.shotMs-state.shotMs)/1000,moves:state.moves,reason:state.reason,perfect:state.perfectCount,repairsUsed:state.repairsUsed,player:{x:state.moving?.left||0,y:shapes(state).base.y},safeTop:30}),
 getHitboxes:hitboxes,getTuning:()=>({...t}),setTuning:(k,v)=>tune(t,k,v),restart:o=>restart(o.seed),command:(op)=>{if(op==='drop'||op==='repair')action(op);else if(op==='pause')pause('debug');else if(op==='resume')resume();else throw Error('unknown command')}},{loop})
function pause(source){if(state.phase!=='playing')return;state.phase='paused';loop.pause();update();hud.showPause('钟楼已停工，回到此处可继续。');signal('pause',{source})}
function resume(){if(state.phase!=='paused')return;state.phase='playing';hud.clearOverlay();update();draw();loop.resume();signal('phase',{phase:'playing'})}
async function ranks(){
 if(!board.open)board.showModal();content.textContent='正在读取正式榜单…';const g=generation,request=++rankRequest
 for(const b of rankScopes.children)b.setAttribute('aria-pressed',String(b.dataset.scope===rankScope))
 try{const r=await sdkGame.leaderboard({scope:rankScope,limit:12});if(g!==generation||request!==rankRequest||!board.open)return
  if(!r.success)throw Error('暂时读不到正式榜单');content.replaceChildren()
  const list=make('ol','',content);for(const e of (r.entries||[]))make('li','',list,(e.display_name||'湖工学子')+' · '+(Number(rankScope==='class_total'?e.total_score:e.score)||0))
  if(!list.childElementCount)content.textContent='尚无正式记录'
 }catch(err){if(g!==generation||request!==rankRequest||!board.open)return
  content.innerHTML = '<div class="leaderboard-error"></div>';const errorBox=content.firstElementChild;errorBox.textContent=err?.message||'正式榜单暂不可用'}
}
function hostOrigin(){try{const v=q.get('host_origin');if(!v)return null;const u=new URL(v);return /^https?:$/.test(u.protocol)&&u.origin===v?u.origin:null}catch{return null}}
function sendHost(type,payload={}){const o=hostOrigin();if(parent!==window&&o&&o!=='null')parent.postMessage({type,protocol_version:1,game_id:MODULE_ID,module_id: MODULE_ID,...payload},o)}
function syncViewport(){const h=Math.round(window.visualViewport?.height||innerHeight);document.documentElement.style.setProperty('--module-vh',h+'px');sendHost('mini-hbut:module-size',{moduleId:MODULE_ID,height:h})}
window.addEventListener('orientationchange',syncViewport);window.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);syncViewport()
app.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause(e.detail.source);if(a==='resume')resume();if(a==='restart')restart();if(a==='leaderboard')void ranks();if(a==='exit'){if(parent!==window)sendHost('mini-hbut:game-sdk:exit',{request_id:crypto.randomUUID?.()||('exit-'+Date.now())});else {generation++;state.phase='intro';finished='';hud.clearOverlay();update();draw()}}})
function physicalDrop(){void audio.unlock();if(state.phase==='intro')restart(seed);else action('drop')}
play.onclick=physicalDrop;coupon.onclick=()=>action('repair');c.addEventListener('pointerdown',e=>{if(e.isPrimary&&e.button===0)physicalDrop()})
document.addEventListener('keydown',e=>{if(e.repeat||board.open||['paused','result'].includes(state.phase))return
 if(e.code==='Space'||e.code==='ArrowDown'){e.preventDefault();physicalDrop()}else if(e.code==='KeyR'){e.preventDefault();action('repair')}})
stage.onResize(draw);update();draw()
window.addEventListener('pagehide',()=>{generation++;loop.destroy();dbg.destroy();hud.destroy();audio.destroy();stage.destroy();sdkGame.destroy?.()},{once:true})
