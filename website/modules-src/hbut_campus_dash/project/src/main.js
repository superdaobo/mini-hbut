import '../../../../playground-kit/tokens.css'
import {createSafeStage,createHUD,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {MiniHBUTGame,createRegistryGameAdapter} from '../../../_sdk/src/index.js'
import meta from '../../module.json'
import {createWorld,W,H,PX,FLOOR,GOAL} from './world.js'
import {mountScene} from './scene.js'
import './theme.css'
const ID=meta.id,adapter=createRegistryGameAdapter(meta.arcade_contract),sdk=MiniHBUTGame.create({gameId:ID,adapter})
const q=new URLSearchParams(location.search),local=q.get('debug')==='1'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
const root=document.querySelector('#app'),stage=createSafeStage(root,{gameId:'hbut_campus_dash',width:W,height:H}),hud=createHUD(root,{gameName:'湖工跑酷 · 暮色茶歇'}),audio=createAudio()
const node=(tag,cl,tx)=>{const n=document.createElement(tag);if(cl)n.className=cl;if(tx!==undefined)n.textContent=tx;return n}
const btn=(k,tx,fn)=>{const n=node('button',null,tx);n.type='button';n.dataset.pgAction=k;n.onclick=fn;return n}
const field=node('div','run-field'),pic=node('div','run-pic'),stamp=node('div','run-stamp','南湖环线 / EVENING EXPRESS'),signal=node('div','run-signal','01出发');field.append(pic,stamp,signal);stage.element.append(field);const scene=mountScene(pic)
const lineMap=node('aside','run-line'),stationWord=node('strong',null,'下一站 · 南湖门'),stops=node('div','run-stops'),travelNote=node('aside','run-note'),typeWord=node('strong',null,'先看路，再起跳。'),recipe=node('small',null,'轻点起跳  /  再点踏云  /  下划滑铲');for(const v of ['南湖门','图书馆','实验楼','湖畔终点'])stops.append(node('span',null,v));lineMap.append(node('small',null,'ROUTE CARD  •  南湖夜班车'),stationWord,stops);travelNote.append(node('small',null,'TICKET  012  /  MOVEMENT NOTES'),typeWord,recipe);stage.element.append(lineMap,travelNote)
const controls=node('section','run-controls'),notice=node('p','run-notice',''),keys=node('div','run-keys'),title=node('h1','run-title','暮色茶歇号'),badge=node('small','run-badge','HUBUT  /  FOX ARCADE  /  LINE 12')
controls.dataset.pgControls='';notice.setAttribute('role','status');controls.append(badge,title,notice,keys);root.append(controls)
stage.onResize(m=>{const compact=innerHeight<=680;lineMap.toggleAttribute('data-cramped',m.content.y-hud.element.getBoundingClientRect().bottom<(compact?75:116));travelNote.toggleAttribute('data-cramped',controls.getBoundingClientRect().top-m.content.y-m.content.h<105)})
let primed=false,previewRaf,feedbackTimer;let debug,serial=0,rankVersion=0,token,run,mode='practice',rankOpen=false,last='',lastNotice='',pointe,disposed=false,submitted=false
const kinds={rail:'施工栏杆 · 跳',bike:'共享单车 · 二段跳',awning:'低伞棚 · 滑铲'},labels={ticket:'茶点券',board:'滑板护盾',magnet:'磁铁',strip:'加速带'}
const world=createWorld((k,d)=>{debug?.emit(k,d)
 if(k==='settled')flash('hit');if(k==='jump'||k==='slide')requestAnimationFrame(()=>{if(!disposed)audio.play('tap',k==='jump'?.5:.36)});if(k==='pickup')audio.play('good');if(k==='shield-used')audio.play('fail')
 if(k==='rhythm'){audio.play('combo');hud.combo('节拍闪避 +80')}if(k==='dodge'&&d.combo%4===0){audio.play('combo');hud.combo(d.combo+' 连过 · 茶风顺行')}
 if(k==='night')hud.combo('晚点名 · 路灯已亮');if(k==='settled'){audio.play(d.reason==='cleared'?'win':'fail');queueMicrotask(result)}})
world.start(0);world.intro()
const loop=createFixedLoop({update:dt=>world.tick(dt),render:()=>render()})
function flash(k){field.dataset.feedback=k;clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>delete field.dataset.feedback,155)}
const act=k=>{if(!rankOpen&&world.act(k)){flash(k);return true}return false}
function say(t){if(lastNotice!==t){lastNotice=t;notice.textContent=t}}
function buttons(children){keys.replaceChildren(...children)}
function intro(){rankOpen=false;loop.pause();hud.clearOverlay();world.intro();controls.dataset.view='intro';title.textContent='暮色茶歇号';say('起跳过栏杆、二段跳越单车，下划躲低伞；冲刺磁场能吸引茶点券。');buttons([btn('start','踏上环线',()=>start('ranked')),btn('practice','试跑一圈',()=>start('practice')),btn('rank','成绩榜',()=>void showRank())]);if(!primed){for(const v of keys.children)v.disabled=true;say('正在准备环线地图与动作反馈…')}render(true)}
function playControls(){controls.dataset.view='playing';buttons([btn('jump','↟  跳跃',()=>act('jump')),btn('slide','↧  滑铲',()=>act('slide')),btn('dash','»  冲刺',()=>act('dash'))])}
async function attachRun(k){await sdk.ready;if(serial!==k||mode!=='ranked'||local||sdk.mode!=='verified')return null;return sdk.startRun({replaceActive:true})}
function start(which='practice',seed=Math.floor(Math.random()*4294967296)){rankVersion++;rankOpen=false;hud.clearOverlay();loop.pause();serial++;run?.abandon?.();run=null;mode=which;submitted=false
 world.start(seed);playControls();const k=serial;token=attachRun(k).then(r=>{if(k===serial)run=r;else r?.abandon?.();return r});say('轻点路面起跳，空中再点可二段跳；向下滑动可滑铲。');render(true);loop.start();void audio.unlock()}
function render(force=false){const s=world.state;scene.draw(s)
 const nxt=s.objects.find(o=>!o.passed&&kinds[o.kind]&&o.x+o.w>PX);const cue=nxt?kinds[nxt.kind]:'路况通畅'
 if(signal.textContent!==cue)signal.textContent=cue
 if(force||lineMap.dataset.sector!==String(s.level)){lineMap.dataset.sector=String(s.level);const i=Math.min(3,s.level-1),n=['南湖门','图书馆','实验楼','湖畔终点'];stationWord.textContent='沿线停靠 · '+n[i];[...stops.children].forEach((v,j)=>v.dataset.on=String(j<=i))}const msg=s.phase==='playing'?'前方 '+cue:'先看路，再起跳。';if(typeWord.textContent!==msg)typeWord.textContent=msg
 const meter=Math.floor(s.distance),stamp=[s.phase,s.score,meter,cue,s.last,Math.ceil(s.dashCd),s.shield,s.night].join(':')
 if(!force&&last===stamp)return;last=stamp;hud.update({phase:s.phase,score:s.score,level:meter+' m / '+GOAL+' m',hint:(s.shield?'护盾已装 · ':'')+(s.night?'夜巡段':'南湖环线')})
 if(s.phase==='playing'){say(s.last+' · '+cue);const b=keys.querySelector('[data-pg-action=dash]');if(b){b.disabled=s.dashCd>0;b.textContent=s.dashCd>0?'冲刺 '+Math.ceil(s.dashCd)+'s':'»  冲刺'}}}
function pause(){if(world.state.phase!=='playing')return;world.pause();loop.pause();hud.showPause('环线已暂停：继续、重开，或确认返回大厅。');render(true)}
function resume(){if(rankOpen||world.state.phase!=='paused')return;hud.clearOverlay();world.resume();render(true);loop.resume()}
function result(){const s=world.state;if(s.phase!=='result'||rankOpen)return;loop.pause();render(true)
 const why=s.reason==='cleared'?'准点抵达终点站。':s.collisionKind==='awning'?'遇到低伞棚：它靠近时滑铲。':s.collisionKind==='bike'?'碰到共享单车：早点跳，空中可再次起跳。':'撞上栏杆：在前方两三步时起跳。'
 hud.showResult({title:s.reason==='cleared'?'环线准点到站':'暮色环线 · 本趟到站',score:s.score,reason:Math.floor(s.distance)+' 米 · '+s.dodges+' 次成功闪避。'+why+(local||mode!=='ranked'||sdk.mode!=='verified'?' 本机试跑，未上传。':'')})
 if(submitted)return;submitted=true;if(mode!=='ranked'||local||!s.dodges||!s.actions)return
 const k=serial,data=world.result();void Promise.resolve(token).then(async r=>{if(!r||k!==serial||sdk.mode!=='verified')return;const out=await r.finish(data);if(k===serial)say(out.success&&out.mode==='verified'?'成绩已由服务端确认。':'成绩未确认。')}).catch(()=>{if(k===serial)say('未确认线上成绩，不重复发起结算。')})}
async function showRank(){const s=world.state,f=s.phase,rev=++rankVersion;rankOpen=true;hud.clearOverlay();loop.pause();controls.dataset.view='rank';title.textContent='南湖环线成绩榜';say('读取通过验证的个人跑酷成绩…');buttons([btn('close-board','返回',()=>{rankVersion++;rankOpen=false;if(f==='result'){playControls();result()}else intro()})])
 try{if(local||sdk.mode!=='verified')throw Error();const r=await sdk.leaderboard({board:'verified',scope:'school',limit:5});if(!rankOpen||rev!==rankVersion)return
 if(!r.success||r.source!=='v2'||r.board!=='verified')throw Error();say(r.entries?.length?r.entries.map((e,i)=>(i+1)+'. '+(e.displayName||e.display_name||'同学')+' '+(e.score??'—')).join(' · '):'暂无已验证的跑酷成绩。')}
 catch{if(rankOpen&&rev===rankVersion)say('个人跑酷榜暂不可用，不以旧榜或全局经验榜代替。')}}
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
