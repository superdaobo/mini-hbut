import {createSafeStage,createHUD,createFixedLoop,createAudio,installDebug} from '../../../../playground-kit/index.js'
import '../../../../playground-kit/tokens.css'
import {sdkGame} from './utils/game_sdk.js'
import {createCourse} from './arcade/course.js'
import {makeScene} from './arcade/scene.js'
import './arcade/shell.css'

const root=document.querySelector('#app')
const el=(tag,cls,txt)=>{const v=document.createElement(tag);if(cls)v.className=cls;if(txt!==undefined)v.textContent=txt;return v}
const button=(key,name)=>{const b=el('button','',name);b.type='button';b.dataset.pgAction=key;return b}
const stage=createSafeStage(root,{gameId:'jump_out_hbut',width:350,height:412}),hud=createHUD(root,{gameName:'跃动湖工 · 南湖环线'}),audio=createAudio()
const control=el('div','jump-controls');control.dataset.pgControls=''
const line=el('div','pilot-line'),prompt=el('span','', '蓄力指针'),meter=el('div','pilot-meter'),zone=el('i','pilot-zone'),needle=el('b','pilot-needle'),hold=button('hold','按住蓄力 · 松开起跳')
meter.setAttribute('aria-label','目标金框与当前蓄力');meter.append(zone,needle);line.append(prompt,meter);control.append(line,hold);root.append(control)
let debug,scene,run,layer,feedback,round=0,closed=false,completed=false,oldPhase='',oldScore=-1,oldLevel=-1,oldHint='',oldGate='',panelSeq=0
const localDebug=(new URLSearchParams(location.search).get('debug')==='1'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname))
const course=createCourse((type,data)=>{if(type==='land'){scene?.burst(data.perfect);audio.play(data.perfect?'combo':'good');hud.combo(data.saved?'抓住屋檐 · 本局护栏已用':data.perfect?'准心命中 ×'+data.combo:'稳稳落地')}
 if(type==='jump')audio.play('tap');debug?.emit(type,data)})
course.intro(203)
scene=makeScene(stage,course)
function feature(f){return {spring:'弹床 · 蓄力更快',glide:'纸翼 · 空中再按可微调',roof:'屋顶起跳'}[f]}
function paint(force=false){
 const s=course.state;scene.draw()
 const phase=s.phase,hint=phase==='playing'?feature(s.from.feature):phase==='intro'?'按出节奏，点亮六座屋顶':'进度已保留'
 if(force||phase!==oldPhase||s.score!==oldScore||s.level!==oldLevel||hint!==oldHint){hud.update({phase,score:s.score,level:'灯 '+s.jumps+' / '+course.tuning.runway,hint});oldPhase=phase;oldScore=s.score;oldLevel=s.level;oldHint=hint}
 const max=course.tuning.maxHold
 zone.style.left=(Math.max(0,s.target-s.window)/max*100)+'%';zone.style.width=(s.window*2/max*100)+'%'
 needle.style.left=(Math.min(1,s.charge/max)*100)+'%'
 const gate=s.phase==='playing'&&(s.motion==='ready'||s.motion==='charge')&&course.tuning.gateMs-s.turnTime<3000
 const inBand=s.motion==='charge'&&Math.abs(s.charge-s.target)<=s.window;meter.dataset.ready=String(inBand)
 const txt=inBand?'现在松手':gate?'茶灯将熄 · '+Math.max(1,Math.ceil((course.tuning.gateMs-s.turnTime)/1000))+'秒':s.motion==='charge'?'金框中松手':s.motion==='air'?'飞行中':'蓄力指针'
 if(txt!==oldGate){prompt.textContent=txt;oldGate=txt}
 const enabled=phase==='playing';hold.disabled=!enabled;hold.dataset.pressed=String(s.motion==='charge')
 if(phase==='result'&&!completed){completed=true;end()}
}
const loop=createFixedLoop({update:dt=>course.tick(dt),render:()=>paint()})
const hooks={gameId:'jump_out_hbut',version:'2.0.0',getState:()=>({...course.snapshot(),player:scene.getHitboxes()[0],safeTop:stage.getMetrics().safe.y,view:scene.info()}),
 getHitboxes:()=>[...scene.getHitboxes(),...Array.from(root.querySelectorAll('button:not([hidden])')).filter(b=>b.getClientRects().length).map((b,i)=>{const r=b.getBoundingClientRect();return {id:'ui-'+i,label:b.textContent,kind:'action',x:r.x,y:r.y,w:r.width,h:r.height,inViewport:r.left>=-.5&&r.top>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5}})],
 getTuning:()=>course.tuning,setTuning:(k,v)=>course.setTuning(k,v),restart:o=>start(o?.seed),
 command:a=>{if(a==='press')press();else if(a==='release')release();else if(a==='pause')pause();else if(a==='resume')resume()}}
debug=installDebug(hooks,{loop})
function clearPanel(){panelSeq++;if(layer){layer.remove();layer=null}feedback=null}
function panel(cls){clearPanel();layer=el('section','jump-panel '+cls);layer.setAttribute('role','dialog');layer.setAttribute('aria-modal','true');stage.element.append(layer);return layer}
function intro(){
 clearPanel();hud.clearOverlay();loop.pause();course.intro((Math.random()*2**32)>>>0);completed=false;oldPhase='';paint(true)
 const box=panel('route-intro');box.setAttribute('aria-label','路线说明');box.append(el('small','route-eyebrow','南湖夜航  /  ROOFTOP CLUB'),el('h1','','跃动湖工'),el('p','','按住蓄力，指针进入金框就松手。连中圆心加分，擦边能救一次；点亮六座屋顶就到终点。'))
 const actions=el('div','route-actions'),go=button('start','出发'),rank=button('leaderboard','排行榜');go.onclick=()=>start();rank.onclick=()=>board('intro');actions.append(go,rank);box.append(actions);go.disabled=true;go.textContent='备好屋顶…';const seq=panelSeq;scene.warm().then(()=>{if(seq!==panelSeq||closed)return;go.disabled=false;go.textContent='出发';go.focus({preventScroll:true})})
}
let audioRequested=false
function wakeSound(){if(!audioRequested){audioRequested=true;void audio.unlock()}}
function start(seed){
 clearPanel();hud.clearOverlay();loop.pause();round++;completed=false;oldPhase=''
 run?.abandon?.();run=localDebug?null:sdkGame.startRun({replaceActive:true})
 course.start(Number.isSafeInteger(seed)?seed:(Math.random()*2**32)>>>0);paint(true);loop.start();wakeSound();hold.focus({preventScroll:true})
}
function press(){if(course.state.phase!=='playing')return;course.press();hold.dataset.pressed=String(course.state.motion==='charge');prompt.textContent='金框中松手'}
function release(){if(course.state.phase!=='playing')return;course.release();hold.dataset.pressed='false'}
hold.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();hold.setPointerCapture(e.pointerId);press()})
hold.addEventListener('pointerup',e=>{if(hold.hasPointerCapture(e.pointerId))hold.releasePointerCapture(e.pointerId);release()})
hold.addEventListener('pointercancel',()=>pause())
scene.canvas.addEventListener('pointerdown',e=>{if(e.button!==0||layer)return;e.preventDefault();scene.canvas.setPointerCapture(e.pointerId);press()})
scene.canvas.addEventListener('pointerup',release);scene.canvas.addEventListener('pointercancel',()=>pause())
function keyDown(e){if(e.code==='Space'&&course.state.phase==='playing'&&!e.repeat){e.preventDefault();press()}}
function keyUp(e){if(e.code==='Space'&&course.state.phase==='playing'){e.preventDefault();release()}}
document.addEventListener('keydown',keyDown);document.addEventListener('keyup',keyUp)
function pause(){if(course.state.phase!=='playing')return;course.pause();loop.pause();hud.showPause('蓄力已松开，屋顶和落点都为你保留。');paint(true)}
function resume(){if(course.state.phase!=='paused')return;hud.clearOverlay();course.resume();paint(true);loop.resume();hold.focus({preventScroll:true})}
function result(){
 const s=course.state;const why={short:'落点偏近：在金框里再多按一拍。',long:'越过屋顶：下次稍早松开。',timeout:'茶灯熄灭：下一局试试在倒计时前起跳。',cleared:'六盏茶灯都亮了，抵达南湖终站。'}
 hud.showResult({title:s.reason==='cleared'?'南湖环线 · 全线点亮':'落在了湖风里',score:s.score,reason:why[s.reason]||'本局结束。',reward:feedback||undefined})
}
async function end(){
 loop.pause();audio.play(course.state.reason==='cleared'?'win':'fail');result()
 const s=course.state,r=run,g=round
 if(!r)return
 try{const out=await r.finish({score:s.score,maxLevel:s.jumps,moveCount:s.moves,durationMs:Math.round(s.time),endedReason:s.reason==='cleared'?'cleared':s.reason==='timeout'?'timeout':'fall'})
 if(round===g&&run===r&&course.state.phase==='result'&&!layer){feedback=out.success?'成绩已记录。':'成绩未确认，请以官方榜单为准。';const p=root.querySelector('[data-pg-summary]');if(p)p.append(el('p','server-status',feedback))}
 }catch{if(round===g&&run===r)feedback='网络暂不可用，成绩尚未确认。'}
}
async function board(origin){
 hud.clearOverlay();const box=panel('route-board'),seq=panelSeq
 box.setAttribute('aria-label','跃动湖工排行榜');box.append(el('small','route-eyebrow','ROOFTOP RECORDS'),el('h2','','跃动湖工排行榜'))
 const body=el('div','board-body','读取官方榜单…'),close=button('close-board','返回');box.append(body,close)
 close.onclick=()=>{clearPanel();if(origin==='result')result();else intro()};close.focus({preventScroll:true})
 if(localDebug||sdkGame.mode==='standalone'){body.textContent='本地试玩无正式成绩榜。请通过 Mini-HBUT 批准登录后查看。';return}
 try{const out=await sdkGame.leaderboard({board:'classic',scope:'school',limit:12});if(seq!==panelSeq)return
   body.textContent=out.success?'':'暂未取得官方成绩。';if(out.success){const rows=(out.entries||[]).slice(0,12);if(!rows.length)body.textContent='暂无正式成绩';for(const [i,e] of rows.entries())body.append(el('p','',(i+1)+'. '+String(e.display_name||e.nickname||'玩家')+'  '+(Number.isFinite(e.score)?e.score:'—')))}
 }catch{if(seq===panelSeq)body.textContent='官方榜单暂不可用，请稍后再试。'}
}
function exitToHost(){
 const origin=new URLSearchParams(location.search).get('host_origin')
 const official=['https://hbut.6661111.xyz','https://playground.xn--vhq74jc2fzpchter27a.com','tauri://localhost','http://tauri.localhost','https://tauri.localhost']
 const loopback=/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::[0-9]+)?$/.test(origin||'')
 if(window.parent!==window&&origin&&(official.includes(origin)||loopback))window.parent.postMessage({type:'mini-hbut:game-sdk:exit',protocol_version:1,game_id:'jump_out_hbut'},origin)
}
root.addEventListener('pg:action',e=>{switch(e.detail.action){case 'pause':return pause();case 'resume':return resume();case 'restart':return start();case 'leaderboard':return board('result');case 'exit':run?.abandon?.();run=null;exitToHost();return intro()}})
const resize=stage.onResize(()=>{if(debug)paint(true)})
window.addEventListener('pagehide',()=>{if(closed)return;closed=true;document.removeEventListener('keydown',keyDown);document.removeEventListener('keyup',keyUp);resize();loop.destroy();debug.destroy();audio.destroy();hud.destroy();scene.destroy();stage.destroy()},{once:true})
intro()
