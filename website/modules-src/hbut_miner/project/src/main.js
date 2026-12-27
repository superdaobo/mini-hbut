import '../../../../playground-kit/tokens.css'
import './style.css'
import icon from './assets/sonar.svg'
import {createSafeStage,createHUD,createFixedLoop,createAudio,installDebug} from '../../../../playground-kit/index.js'
import {MiniHBUTGame} from '../../../_sdk/src/index.js'
import {HBUT_MINER_ADAPTER} from './utils/game_sdk_adapter.js'
import {W,H,AX,AY,HOME,LAST,defaults,limits,makeDive,resultOf} from './game/dive.js'
import {renderer} from './game/art.js'
const MODULE_ID='hbut_miner',q=new URLSearchParams(location.search),root=document.querySelector('#app')
const test=['127.0.0.1','localhost','[::1]'].includes(location.hostname)&&q.get('debug')==='1',manual=test&&q.get('manual_clock')==='1'
const host=q.get('host_origin'),embedded=parent!==window
const trusted=!test&&((embedded&&host&&host!=='null'&&host!=='*')||(location.protocol==='https:'&&q.has('rank_api')&&q.has('student_id')))
const sdkGame=trusted?MiniHBUTGame.create({ gameId: MODULE_ID, adapter: HBUT_MINER_ADAPTER }):null
const hud=createHUD(root,{gameName:'深潜寻宝'}),audio=createAudio(),controls=document.createElement('div')
controls.className='deck-controls';controls.dataset.pgControls='';controls.innerHTML='<button type="button" data-pg-action="dive" id="launch"><b>启动绞盘</b><small>开始深潜 ↓</small></button><button type="button" data-pg-action="charge" id="blast">清障 ×1</button>'
root.append(controls)
const stage=createSafeStage(root,{gameId:'hbut_miner',width:W,height:H}),canvas=document.createElement('canvas');canvas.setAttribute('aria-label','摇摆钩爪：轻点下钩，钩住废石时可以清障');stage.element.append(canvas)
const intro=document.createElement('div');intro.className='dive-cover';intro.innerHTML='<p>01 / 24 <span>DEEP LAKE SURVEY</span></p><h1>深潜寻宝<small>茶晶调查所</small></h1><div><b>看准方向，点一下下钩。</b><small>青瓷宝石可共振；拖到石块时按清障。<br>每座舱室收齐目标后自动下潜。</small></div>';stage.element.append(intro)
const readout=document.createElement('aside');readout.className='cargo-gauge';readout.innerHTML='<img alt=""><div><small>湖底调查局　/　SONAR 05</small><b></b></div>';readout.querySelector('img').src=icon;root.append(readout)
const action=controls.querySelector('#launch'),blast=controls.querySelector('#blast'),tune={...defaults}
const draw=renderer(canvas,document.documentElement.dataset.pgTheme==='light',matchMedia('(prefers-reduced-motion:reduce)').matches)
let game,debug,run,generation=0,hudKey='',draws=0,boardSeq=0,pending
const s=()=>game.state
const loop=createFixedLoop({update:dt=>{game.tick(dt);update()},render:()=>render()})
function render(){draws++;draw(s())}
function update(force=false){
 const v=s(),key=[v.phase,v.level,v.score,Math.ceil(v.timeLeft),v.hook.mode,v.hook.cargo?.type,v.bombs,v.combo].join('|');if(!force&&key===hudKey)return;hudKey=key
 const idle=v.hook.mode==='swing',stone=v.hook.cargo?.type==='stone'
 const clue=v.phase==='intro'?'24 层调查 · 点按下钩':stone?'废石拖慢收绳，可用清障':idle?'看摆线 · 点击下钩':v.hook.mode==='out'?'正在下探':'正在收绳'
 hud.element.style.setProperty('--cargo-progress',String(Math.min(1,v.stageScore/v.target)))
 hud.update({phase:v.phase,score:v.score,level:v.levelName+'　·　'+Math.ceil(v.timeLeft)+'秒',hint:v.phase==='playing'?v.stageScore+'/'+v.target+' · '+clue:clue})
 controls.hidden=['result','paused'].includes(v.phase);intro.hidden=v.phase!=='intro'
 action.firstElementChild.textContent=v.phase==='intro'?'启动绞盘':idle?'放下钩爪':'绞盘作业中';action.lastElementChild.textContent=v.phase==='intro'?'开始深潜 ↓':'轻点 / 空格'
 action.setAttribute('aria-disabled',String(v.phase==='playing'&&!idle));blast.disabled=v.phase!=='playing'||!stone||v.bombs<=0
 blast.textContent='清障 ×'+v.bombs
 readout.querySelector('b').textContent=v.phase==='intro'?'青瓷浅湾 → 琥珀沉船 → 茶金深渊':'本舱收获 '+v.stageScore+' / '+v.target+'　·　连取 '+v.combo
}
function reset(opts={}){
 generation++;boardSeq++;run=null;pending=null;const seed=Number.isSafeInteger(opts.seed)?opts.seed:crypto.getRandomValues(new Uint32Array(1))[0]
 game=makeDive(seed,tune,event);hud.clearOverlay();loop.pause();update(true);render();debug?.emit('restart',{seed})
}
function go(){if(s().phase!=='intro')return;void audio.unlock();audio.play('tap');game.start();if(sdkGame)run=sdkGame.startRun({replaceActive:true});update(true);if(!manual)loop.start()}
function event(type,d){if(type==='level'&&!game)return
 if(type==='caught')audio.play('good',.45)
 if(type==='input'&&d.kind==='drop')audio.play('tap',.4)
 if(type==='resonance'){hud.combo('青瓷共振 +'+d.bonus);audio.play('combo',.6)}
 if(type==='blast'){hud.combo('废石清除');audio.play('fail',.35)}
 if(type==='reveal'){hud.combo('发现封存宝匣');audio.play('good',.7)}
 if(type==='level'&&d.level>1){hud.combo('下潜至第 '+d.level+' 舱');audio.play('win',.6)}
 if(type==='phase'&&d.phase==='result')finish()
 debug?.emit(type,d)
}
function pause(why){if(s().phase!=='playing')return;s().phase='paused';loop.pause();update(true);hud.showPause(why==='host'?'返回前先暂停；可继续或返回大厅。':'钩爪和倒计时已停，继续后从原处下潜。');debug.emit('pause',{reason:why})}
function resume(){if(s().phase!=='paused')return;hud.clearOverlay();s().phase='playing';update(true);debug.emit('phase',{phase:'playing'});if(!manual)loop.resume()}
function finish(){const v=s(),own=generation;loop.pause();update(true)
 hud.showResult({title:v.reason==='won'?'全海域调查完成':'本次深潜结束',score:v.score,reason:'抵达第 '+v.level+' 舱，本舱收获 '+v.stageScore+' / '+v.target+'。'+(v.reason==='won'?'所有舱室已完成。':'氧钟归零，请重新整备。')})
 const summary=root.querySelector('[data-pg-summary]'),msg=document.createElement('p');msg.className='receipt';summary.append(msg)
 if(!sdkGame||!run){msg.textContent='练习舱次，不上传成绩或奖励。';return}
 const active=run;msg.textContent='等待本局服务端回执…'
 const apply=r=>{if(own!==generation||active!==run)return;msg.textContent=r?.uploaded?'已收到正式成绩回执':r?.retryable?'成绩待确认，可重查原局回执':'成绩未上传，本局仅作练习'
   pending=r?.retryable?()=>active.retry().then(apply):null;debug.emit('settled',{confirmed:!!r?.uploaded})}
 active.finish(resultOf(v)).then(apply).catch(()=>{if(own===generation)msg.textContent='暂未确认，请返回大厅查看流水。'})
}
async function board(){const panel=root.querySelector('[data-pg-summary]');if(!panel)return
 const seq=++boardSeq,old=panel.querySelector('.miner-board');if(old){old.remove();return}
 const box=document.createElement('div');box.className='miner-board';panel.append(box)
 if(!sdkGame){box.textContent='练习舱不读取玩家排行；请经已授权的大厅进入。';return}
 box.textContent='正在查询官方榜…';try{if(pending){const fn=pending;pending=null;await fn()}
  const rows=await sdkGame.leaderboard({board:'classic',scope:'school',limit:5});if(seq!==boardSeq||!box.isConnected)return
  box.textContent=rows.success?(rows.entries||[]).slice(0,5).map((e,i)=>(i+1)+'. '+e.display_name+'　'+e.score).join('\n')||'官方暂未记录成绩':'官方榜暂不可用'
 }catch{if(box.isConnected)box.textContent='官方榜暂不可用'}
}
function exit(){if(embedded&&host){try{const o=new URL(host).origin;if(o===host&&o!=='null'){
 parent.postMessage({type:'mini-hbut:game-sdk:exit',protocol_version:1,game_id:MODULE_ID},o);return}}catch{}}reset()}
const primary=()=>s().phase==='intro'?go():game.drop()
action.addEventListener('click',primary);canvas.addEventListener('pointerdown',e=>{if(e.button===0){e.preventDefault();primary()}});blast.addEventListener('click',()=>game.bomb())
document.addEventListener('keydown',e=>{if(e.repeat||!['playing','intro'].includes(s().phase))return
 if(['Space','ArrowDown'].includes(e.code)){e.preventDefault();primary()}else if(e.code==='KeyX'){e.preventDefault();game.bomb()}
 else if(e.code==='ArrowLeft'||e.code==='ArrowRight'){e.preventDefault();game.nudge(e.code==='ArrowLeft'?-1:1)}})
root.addEventListener('pg:action',({detail:d})=>{if(d.action==='pause')pause(d.source);if(d.action==='resume')resume();if(d.action==='restart'){reset();go()}if(d.action==='leaderboard')void board();if(d.action==='exit')exit()})
function boxes(){
 const v=s(),m=stage.getMetrics(),r=(id,label,x,y,w,h,kind)=>({id,label,x,y,w,h,kind,inViewport:true})
 const ent=(id,label,x,y,w,h)=>{const p=stage.toClient(x,y);return r(id,label,p.x,p.y,w*m.scale,h*m.scale,'entity')}
 const out=[...root.querySelectorAll('[data-pg-action],[data-pg-hud]')].filter(el=>el.getClientRects().length&&el.checkVisibility()).map((el,i)=>{const b=el.getBoundingClientRect();return r('ui'+i,el.textContent,b.x,b.y,b.width,b.height,el.hasAttribute('data-pg-hud')?'hud':'action')})
 for(const o of v.items)if(!o.taken){const pos=o===v.hook.cargo?v.player:o
  out.push(ent(o.id,o.type,pos.x-o.r,pos.y-o.r,o.r*2,o.r*2))}
 if(v.phase!=='intro'){const p=v.player;out.push(ent('tip','钩爪',p.x-12,p.y-11,24,22),
  ent('rope','整条绳索',Math.min(AX,p.x)-1,Math.min(AY,p.y)-1,Math.abs(AX-p.x)+2,Math.abs(AY-p.y)+2))}
 return out
}
reset()
debug=installDebug({gameId:MODULE_ID,version:'survey.1',getState:()=>({...s(),renders:draws}),getHitboxes:boxes,getTuning:()=>({...tune}),
 setTuning(k,v){if(!limits[k]||v<limits[k][0]||v>limits[k][1])throw RangeError('参数越界');tune[k]=v},
 restart:reset,command(a){if(a==='start')go();if(a==='drop')game.drop();if(a==='bomb')game.bomb();if(a==='pause')pause('debug');if(a==='resume')resume()}
},{loop,enabled:test})
stage.onResize(m=>{const b=root.getBoundingClientRect(),end=m.content.y+m.content.h,available=(controls.hidden?m.safe.y+m.safe.h:controls.getBoundingClientRect().top)-end
 readout.hidden=available<39;readout.style.top=(end-b.y+Math.max(2,(available-34)/2))+'px';readout.style.left=(m.content.x-b.x+3)+'px'
 canvas.width=Math.max(1,Math.round(m.content.w*Math.min(2,m.dpr)));canvas.height=Math.max(1,Math.round(m.content.h*Math.min(2,m.dpr)));render()})
window.addEventListener('pagehide',()=>{sdkGame?.dispose();debug.destroy();stage.destroy();hud.destroy();audio.destroy();loop.destroy()},{once:true})
