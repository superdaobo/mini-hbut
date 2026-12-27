import '../../../../playground-kit/tokens.css'
import {createSafeStage,createHUD,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {MiniHBUTGame,createRegistryGameAdapter} from '../../../_sdk/src/index.js'
import meta from '../../module.json'
import {createWorld,W,H,FLOOR} from './world.js'
import {mountScene} from './scene.js'
import './theme.css'
const ID=meta.id,adapter=createRegistryGameAdapter(meta.arcade_contract),sdk=MiniHBUTGame.create({gameId:ID,adapter})
const q=new URLSearchParams(location.search),local=q.get('debug')==='1'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
const root=document.querySelector('#app'),stage=createSafeStage(root,{gameId:'hbut_campus_dash',width:W,height:480}),hud=createHUD(root,{gameName:'湖工跑酷'}),audio=createAudio()
const node=(tag,cl,tx)=>{const n=document.createElement(tag);if(cl)n.className=cl;if(tx!==undefined)n.textContent=tx;return n}
const btn=(k,tx,fn)=>{const n=node('button',null,tx);n.type='button';n.dataset.pgAction=k;n.onclick=fn;return n}
const field=node('div','run-field'),pic=node('div','run-pic');field.append(pic);stage.element.append(field);const scene=mountScene(pic)
const controls=node('section','run-controls'),notice=node('p','run-notice'),keys=node('div','run-keys')
controls.dataset.pgControls='';notice.setAttribute('role','status');notice.hidden=true;notice.style.display='none';controls.append(notice,keys);root.append(controls)
let primed=false,previewRaf,feedbackTimer;let debug,serial=0,rankVersion=0,token,run,mode='practice',rankOpen=false,last='',lastNotice='',pointe,disposed=false,submitted=false
const world=createWorld((k,d)=>{debug?.emit(k,d)
 if(k==='settled')flash('hit');if(k==='jump'||k==='slide')requestAnimationFrame(()=>{if(!disposed)audio.play('tap',k==='jump'?.5:.36)});if(k==='pickup')audio.play('good');if(k==='shield-used')audio.play('fail')
 if(k==='rhythm'){audio.play('combo');hud.combo('节拍闪避 +80')}if(k==='dodge'&&d.combo%4===0){audio.play('combo');hud.combo(d.combo+' 连过 · 茶风顺行')}
 if(k==='night')hud.combo('夜巡');if(k==='settled'){audio.play(d.reason==='cleared'?'win':'fail');queueMicrotask(result)}})
world.start(0);world.intro()
const loop=createFixedLoop({update:dt=>world.tick(dt),render:()=>render()})
function flash(k){field.dataset.feedback=k;clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>delete field.dataset.feedback,155)}
const act=k=>{if(!rankOpen&&world.act(k)){flash(k);return true}return false}
function say(t){if(lastNotice!==t){lastNotice=t;notice.textContent=t}}
function buttons(children){keys.replaceChildren(...children)}
function intro(){rankOpen=false;loop.pause();hud.clearOverlay();world.intro();controls.dataset.view='intro';buttons([btn('start','出发',()=>start('ranked')),btn('practice','练习',()=>start('practice'))]);if(!primed)for(const v of keys.children)v.disabled=true;render(true)}
function playControls(){controls.dataset.view='playing';buttons([btn('jump','跳',()=>act('jump')),btn('slide','铲',()=>act('slide')),btn('dash','冲',()=>act('dash'))])}
async function attachRun(k){await sdk.ready;if(serial!==k||mode!=='ranked'||local||sdk.mode!=='verified')return null;return sdk.startRun({replaceActive:true})}
function start(which='practice',seed=Math.floor(Math.random()*4294967296)){rankVersion++;rankOpen=false;hud.clearOverlay();loop.pause();serial++;run?.abandon?.();run=null;mode=which;submitted=false
 world.start(seed);playControls();const k=serial;token=attachRun(k).then(r=>{if(k===serial)run=r;else r?.abandon?.();return r});render(true);loop.start();void audio.unlock()}
function render(force=false){const s=world.state;scene.draw(s)
 const meter=Math.floor(s.distance),stamp=[s.phase,s.score,meter,s.last,Math.ceil(s.dashCd),s.shield,s.night].join(':')
 if(!force&&last===stamp)return;last=stamp;hud.update({phase:s.phase,score:s.score,level:meter+' 米',hint:''})
 if(s.phase==='playing'){const b=keys.querySelector('[data-pg-action=dash]');if(b)b.disabled=s.dashCd>0}}
function pause(){if(world.state.phase!=='playing')return;world.pause();loop.pause();hud.showPause('');render(true)}
function resume(){if(rankOpen||world.state.phase!=='paused')return;hud.clearOverlay();world.resume();render(true);loop.resume()}
function result(){const s=world.state;if(s.phase!=='result'||rankOpen)return;loop.pause();render(true)
 hud.showResult({title:s.reason==='cleared'?'已到达':'本局结束',score:s.score,reason:'',reward:'',leaderboard:true})
 if(submitted)return;submitted=true;if(mode!=='ranked'||local||!s.dodges||!s.actions)return
 const k=serial,data=world.result();void Promise.resolve(token).then(async r=>{if(!r||k!==serial||sdk.mode!=='verified')return;const out=await r.finish(data);if(k===serial&&out.success&&out.mode==='verified'){const summary=document.querySelector('[data-pg-summary]');if(summary&&!summary.querySelector('[data-pg-reward]')){const tag=node('p',null,'✓');tag.dataset.pgReward='';summary.append(tag)}}}).catch(()=>{})}
let rankDialog=null
async function showRank(){const f=world.state.phase,rev=++rankVersion;rankOpen=true;hud.clearOverlay();loop.pause();controls.dataset.view='rank'
 rankDialog?.remove();const box=node('dialog','run-board');box.innerHTML='<h2>排行</h2><p>…</p>';const close=node('button',null,'关闭');close.type='button';close.onclick=()=>{box.close()};box.append(close);root.append(box);rankDialog=box
 box.onclose=()=>{rankVersion++;rankOpen=false;box.remove();if(rankDialog===box)rankDialog=null;if(f==='result'){playControls();result()}else if(f==='intro')intro();else resume()};box.showModal()
 try{if(local||sdk.mode!=='verified')throw Error();const r=await sdk.leaderboard({board:'verified',scope:'school',limit:5});if(!rankOpen||rev!==rankVersion)return
 if(!r.success||r.source!=='v2'||r.board!=='verified')throw Error();box.querySelector('p').textContent=r.entries?.length?r.entries.map((e,i)=>(i+1)+'. '+(e.displayName||e.display_name||'玩家')+' '+(e.score??'—')).join('\n'):'暂无成绩'}
 catch{if(rankOpen&&rev===rankVersion)box.querySelector('p').textContent='暂无成绩'}}
function exitHost(){const o=q.get('host_origin');if(window.parent!==window&&o&&(['https://hbut.6661111.xyz','https://playground.xn--vhq74jc2fzpchter27a.com','tauri://localhost','https://tauri.localhost','http://tauri.localhost'].includes(o)||/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)))window.parent.postMessage({type:'mini-hbut:game-sdk:exit',game_id:ID,protocol_version:1},o)}
root.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause();if(a==='resume')resume();if(a==='restart')start(mode);if(a==='leaderboard')void showRank();if(a==='exit'){serial++;run?.abandon?.();run=null;exitHost();intro()}})
field.addEventListener('pointerdown',e=>{if(e.button===0&&world.state.phase==='playing'){pointe={id:e.pointerId,x:e.clientX,y:e.clientY};flash('press');field.setPointerCapture(e.pointerId)}})
field.addEventListener('pointermove',e=>{if(pointe?.id!==e.pointerId||pointe.used)return;const dx=e.clientX-pointe.x,dy=e.clientY-pointe.y;if(dy>16&&dy>Math.abs(dx)){pointe.used=true;act('slide')}else if(Math.abs(dx)>32&&Math.abs(dx)>Math.abs(dy)){pointe.used=true;act('dash')}})
field.addEventListener('pointerup',e=>{if(pointe?.id!==e.pointerId)return;const dx=e.clientX-pointe.x,dy=e.clientY-pointe.y,used=pointe.used;pointe=null;if(used)return;if(Math.abs(dx)>32&&Math.abs(dx)>Math.abs(dy))act('dash');else act(dy>16?'slide':'jump')});field.addEventListener('pointercancel',()=>{pointe=null})
document.addEventListener('keydown',e=>{if(e.repeat||e.target.closest?.('button')&&e.code==='Space')return;const a={Space:'jump',ArrowUp:'jump',KeyW:'jump',ArrowDown:'slide',KeyS:'slide',ShiftLeft:'dash',KeyD:'dash'}[e.code];if(a&&world.state.phase==='playing'){e.preventDefault();act(a)}})
function boxes(){const s=world.state,m=stage.getMetrics(),b=(id,kind,label,x,y,w,h)=>({id,kind,label,x:m.content.x+x*m.scale,y:m.content.y+y*m.scale,w:w*m.scale,h:h*m.scale,inViewport:true})
 const a=world.avatar(),out=[b('runner','entity','跑者',a.x,FLOOR-a.y-a.h,a.w,a.h)]
 for(const o of s.objects)if(o.x>=0&&o.x+o.w<=W)out.push(b(o.id,'entity',o.kind,o.x,FLOOR-o.y-o.h,o.w,o.h))
 for(const [i,n] of Array.from(root.querySelectorAll('[data-pg-action]')).filter(n=>n.getClientRects().length).entries()){const r=n.getBoundingClientRect();out.push({id:'btn'+i,kind:'action',label:n.textContent,x:r.x,y:r.y,w:r.width,h:r.height,inViewport:true})}
 return out}
debug=installDebug({gameId:ID,version:'1.0.0',getState:()=>world.snapshot(),getHitboxes:boxes,restart:o=>start('practice',o?.seed),getTuning:()=>world.tuning,setTuning:(k,v)=>world.setTuning(k,v),command:a=>{if(a==='pause')pause();else if(a==='resume')resume();else act(a)}},{loop})
window.addEventListener('pagehide',()=>{if(disposed)return;disposed=true;serial++;cancelAnimationFrame(previewRaf);clearTimeout(feedbackTimer);loop.destroy();audio.destroy();debug.destroy();hud.destroy();stage.destroy();sdk.dispose?.()},{once:true});intro()
// Compile the real campus panorama and cache Chinese fallback fonts while the map is loading,
// not on the student's first jump. The intro shows a genuine silent animated preview.
void audio.unlock();void document.fonts.ready.then(()=>{if(disposed)return;let begin,last,stable=0
 const preview=ts=>{if(disposed||world.state.phase!=='intro')return;begin??=ts
  const gap=ts-(last??ts);last=ts;stable=gap<40?stable+1:0
  scene.draw({...world.state,travel:(ts-begin)*.075,time:ts-begin});if(!primed&&ts-begin>=550&&stable>=4){primed=true;intro();root.dataset.mapReady='true'}
  if(!primed)previewRaf=requestAnimationFrame(preview)}
 previewRaf=requestAnimationFrame(preview)})
