import '../../../../playground-kit/tokens.css'
import {createSafeStage,createHUD,createFixedLoop,createAudio,installDebug} from '../../../../playground-kit/index.js'
import { MiniHBUTGame } from '../../../_sdk/src/index.js'
import { HBUT_PARKING_ADAPTER } from './utils/game_sdk_adapter.js'
import levels from './game/levels.json'
import {createShift} from './arcade/shift.js'
import {legalMoves,coord} from './arcade/solver.js'
import vehicleSvg from './arcade/car.svg?raw'
import './arcade/shell.css'

const MODULE_ID='hbut_parking'
const sdkGame = MiniHBUTGame.create({ gameId: MODULE_ID, adapter: HBUT_PARKING_ADAPTER })
const q=new URLSearchParams(location.search),local=q.get('debug')==='1'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
const root=document.querySelector('#app'),stage=createSafeStage(root,{gameId:'hbut_parking',width:342,height:342}),hud=createHUD(root,{gameName:'茶歇车位大作战'}),sound=createAudio()
const make=(tag,cls,tx)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(tx!==undefined)n.textContent=tx;return n}
const button=(key,name)=>{const n=make('button',null,name);n.type='button';n.dataset.pgAction=key;return n}
const board=make('div','lot'),tileLayer=make('div','lot-tiles'),cars=make('div','lot-cars'),exit=make('span','lot-exit','›')
const tileNodes=[],carNodes=[]
for(let i=0;i<36;i++){const n=make('i','lot-tile');n.dataset.cell=String(i);tileLayer.append(n);tileNodes.push(n)}
board.append(tileLayer,cars,exit);stage.element.append(board)
const controls=make('section','lot-controls');controls.dataset.pgControls=''
const undo=button('undo','撤销'),help=button('hint','提示'),rank=button('rank','排行'),buttons=make('div','lot-buttons')
buttons.append(undo,help,rank);controls.append(buttons);root.append(controls)
let debug,overlay,nonce=0,run,runSeq=0,focusedBoard=false,drag=null,dead=false,panelNonce=0,lastStamp='',lastText='',lastBlock=0,written=false,hintTag=false
const palette=['#df956b','#6ba69a','#92a8ce','#c99bad','#b6a574','#8aa4a6','#b7a4d5','#d0af80','#77b1bd','#9bb787','#a5a9ce']
const bounded=(x,a,b)=>Math.max(a,Math.min(b,x))
const game=createShift(levels,(type,data)=>{if(type==='collision'){lastBlock=performance.now();board.classList.remove('bump');void board.offsetWidth;board.classList.add('bump');sound.play('fail',.4);navigator.vibrate?.(12)}
 if(type==='slide'){sound.play('tap',.65);board.dataset.action='slide'}
 if(type==='hint')sound.play('good',.5);debug?.emit(type,data)})
game.start({seed:3});game.intro()
function clearLayer(){panelNonce++;overlay?.remove();overlay=null}
function layer(label){clearLayer();overlay=make('section','lot-card');overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',label);stage.element.append(overlay);return overlay}
function geometries(){
 const s=game.state,rect=n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,inViewport:b.left>=-.5&&b.top>=-.5&&b.right<=innerWidth+.5&&b.bottom<=innerHeight+.5}}
 const out=tileNodes.map((n,i)=>({id:'cell-'+i,label:'停车格 '+i,kind:'cell',...rect(n)}))
 for(const [i,n] of carNodes.entries())out.push({id:'car-'+n.dataset.id,label:n.getAttribute('aria-label'),kind:'entity',...rect(n)})
 for(const [i,n] of Array.from(root.querySelectorAll('[data-pg-action]')).filter(n=>n.getClientRects().length).entries())out.push({id:'button-'+i,label:n.textContent,kind:'action',...rect(n)})
 return out
}
function syncCars(){
 const s=game.state;cars.replaceChildren();carNodes.length=0
 for(const [i,a] of s.spec.entries()){const n=make('button','lot-car');n.type='button';n.dataset.id=a.id;n.dataset.axis=a.axis;n.dataset.goal=String(a.goal);n.setAttribute('aria-label',(a.goal?'校车':a.id.toUpperCase()+' 号车')+'，'+(a.axis==='h'?'横向':'纵向'))
  n.style.setProperty('--car-color',palette[i%palette.length]);const art=make('span','lot-car-art');art.innerHTML=vehicleSvg.replace('id="roof"','id="roof-'+i+'"').replace('url(#roof)','url(#roof-'+i+')');const tag=make('b','car-label',a.goal?'校':a.id.toUpperCase());n.append(art,tag)
  n.onpointerdown=e=>beginDrag(e,i);n.onpointermove=preview;n.onpointerup=drop;n.onpointercancel=cancelDrag;n.onfocus=()=>selectCar(i)
  cars.append(n);carNodes.push(n)
 }
 layout()
}
function layout(){
 const s=game.state
 for(const [i,a] of s.spec.entries()){const n=carNodes[i];if(!n)continue;const c=coord(a,s.pose[i])
  Object.assign(n.style,{left:c.col*100/6+'%',top:c.row*100/6+'%',width:(a.axis==='h'?a.n:1)*100/6+'%',height:(a.axis==='v'?a.n:1)*100/6+'%'})
  n.dataset.selected=String(i===s.selected);n.dataset.hint=String(i===s.hint?.i);let sign=n.querySelector('.route-sign');if(i===s.hint?.i){if(!sign){sign=make('span','route-sign');n.append(sign)}sign.textContent=(a.axis==='h'?(s.hint.d>0?'→':'←'):(s.hint.d>0?'↓':'↑'))+Math.abs(s.hint.d)}else sign?.remove();n.tabIndex=s.phase==='playing'?0:-1
 }
 board.dataset.phase=s.phase;board.style.setProperty('--lot-bounce',game.tuning.bounceMs+'ms');board.style.setProperty('--lot-glow',game.tuning.glowMs+'ms')
}
function move(i,d){if(!game.move(i,d)){layout();return false}layout();if(game.state.phase==='result')checkpoint();else{flash(i);render(true)}return true}
function flash(i){const n=carNodes[i];if(!n)return;n.classList.remove('just-moved');void n.offsetWidth;n.classList.add('just-moved')}
function selectCar(i){const prev=game.state.selected;if(prev===i)return;game.select(i);if(carNodes[prev])carNodes[prev].dataset.selected='false';carNodes[i].dataset.selected='true'}
function beginDrag(e,i){
 if(e.button!==0||game.state.phase!=='playing'||overlay)return;e.preventDefault();const unit=cars.getBoundingClientRect().width/6;selectCar(i)
 const n=carNodes[i];n.focus({preventScroll:true});n.setPointerCapture(e.pointerId)
 const m=legalMoves(game.state.spec,game.state.pose).filter(x=>x.i===i).map(x=>x.d)
 drag={i,n,id:e.pointerId,axis:game.state.spec[i].axis,x:e.clientX,y:e.clientY,unit,last:e.timeStamp,speed:0,min:Math.min(0,...m),max:Math.max(0,...m),raw:0}
 n.dataset.drag='true'
}
function preview(e){if(!drag||e.pointerId!==drag.id)return
 const raw=(drag.axis==='h'?e.clientX-drag.x:e.clientY-drag.y)/drag.unit,dt=Math.max(1,e.timeStamp-drag.last)
 if(raw!==drag.raw){drag.speed=(raw-drag.raw)/dt;drag.last=e.timeStamp}else if(dt>85)drag.speed=0;drag.raw=raw
 const delta=bounded(drag.raw,drag.min,drag.max)*drag.unit
 drag.n.style.translate=(drag.axis==='h'?delta+'px 0':'0 '+delta+'px')
}
function cancelDrag(){if(!drag)return;drag.n.style.translate='';drag.n.dataset.drag='false';drag=null}
function drop(e){if(!drag||e.pointerId!==drag.id)return;preview(e);const g=drag,raw=g.raw,speed=Math.sign(raw)===Math.sign(g.speed)?Math.abs(g.speed):0,bias=Math.abs(raw)>.5&&speed>.012?.08:0,d=Math.sign(raw)*Math.floor(Math.abs(raw)+bias+(1-game.tuning.dragCells));cancelDrag()
 if(g.n.hasPointerCapture(e.pointerId))g.n.releasePointerCapture(e.pointerId)
 if(d)move(g.i,d)
}
const loop=createFixedLoop({update:dt=>game.tick(dt),render:()=>render()})
function render(force=false){
 const s=game.state,stamp=[s.phase,s.level,s.steps,s.cleared,s.score,s.hints,s.undos,Math.ceil((s.nextHintAt-s.time)/1000),s.hint?.i,overlay?.dataset.mode||''].join('/')
 if(!force&&lastStamp===stamp)return;lastStamp=stamp
 hud.update({phase:s.phase,score:s.score,level:'第 '+s.level+' 关',hint:''})
 undo.textContent='撤销';help.textContent='提示'
 undo.disabled=s.phase!=='playing'||s.undos>=game.tuning.undoLimit;help.disabled=s.phase!=='playing'||s.hints>=game.tuning.hintLimit||s.time<s.nextHintAt
 rank.disabled=s.phase==='paused'||s.phase==='result';controls.hidden=s.phase!=='playing'&&overlay?.dataset.mode!=='intro';hintTag=Boolean(s.hint);layout()
}
function intro(){loop.pause();cancelDrag();hud.clearOverlay();clearLayer();game.intro();syncCars();render(true)
 const box=layer('开始');box.dataset.mode='intro';box.classList.add('lot-intro')
 controls.replaceChildren();const go=button('start','开始'),pr=button('practice','练习');go.onclick=()=>start('campaign');pr.onclick=()=>start('practice');const a=make('div','lot-intro-actions');a.append(go,pr);controls.append(a);render(true);go.focus({preventScroll:true})
}
function start(mode='campaign',seed=(Math.random()*2**32)>>>0,level){
 clearLayer();controls.replaceChildren();controls.append(buttons);buttons.append(undo,help,rank);cancelDrag();hud.clearOverlay();loop.pause();runSeq++;run?.abandon?.();run=null;written=false
 game.start({mode,seed,level});if(mode==='campaign'&&!local)run=sdkGame.startRun({replaceActive:true})
 syncCars();render(true);loop.start();void sound.unlock()
}
function pause(){if(game.state.phase!=='playing')return;cancelDrag();game.pause();loop.pause();hud.showPause('');render(true)}
function resume(){if(game.state.phase!=='paused')return;hud.clearOverlay();game.resume();render(true);loop.resume()}
function checkpoint(){
 loop.pause();sound.play('win');cancelDrag();const s=game.state;hud.combo(s.stars===3?'★★★':'过关')
 hud.showResult({title:s.reason==='won'?'全通关':'过关',score:s.score,reason:'',reward:'',leaderboard:true})
 const go=root.querySelector('[data-pg-overlay] [data-pg-action=restart]');if(go)go.textContent=s.reason==='level-cleared'?'下一关':'再来一局'
 render(true);if((s.reason==='won'||s.reason==='level-cleared')&&!written)void settle()
}
async function settle(){
 const s=game.state,r=run,k=runSeq
 if(!r||s.cleared<1)return
 written=true
 try{
  const out=await r.finish({score:s.score,maxLevel:s.cleared,durationMs:Math.round(s.time),moveCount:s.totalCells,endedReason:'won',
   extra:{clearedLevels:s.cleared,totalSteps:s.totalCells,levelIndex:s.levelIndex,hintsUsed:s.hintsUsed,undosUsed:s.undosUsed,stars:s.stars}})
  if(k===runSeq&&s===game.state&&out.success){
   const summary=root.querySelector('[data-pg-overlay] [data-pg-summary]')
   if(summary&&!summary.querySelector('[data-pg-reward]')){const tag=make('p','','✓');tag.dataset.pgReward='';summary.append(tag)}
  }
 }catch{/* 保持未确认状态，不重复发起结算。 */}
}
function hint(){if(!game.hint())return false;hintTag=true;render(true);return true}
function reverse(){if(!game.undo())return;sound.play('tap');layout();render(true)}
undo.onclick=reverse;help.onclick=hint
async function showBoard(){
 const origin=game.state.phase;if(origin==='playing'){game.pause();loop.pause()}hud.clearOverlay();const box=layer('官方排行榜'),k=panelNonce
 box.append(make('h2','','排行'));const body=make('p','lot-list','…'),close=button('close-board','返回');box.append(body,close)
 close.onclick=()=>{clearLayer();if(origin==='intro')intro();else if(origin==='result')checkpoint();else resume()};close.focus({preventScroll:true})
 if(local||sdkGame.mode==='standalone'){body.textContent='暂无成绩';return}
 try{const o=await sdkGame.leaderboard({scope:'school',board:'classic',limit:10});if(k!==panelNonce)return
 body.textContent=o.success?(o.entries||[]).map((r,i)=>(i+1)+'. '+String(r.display_name||r.nickname||'玩家')+' '+(r.score??'—')).join('\n')||'暂无成绩':'暂不可用'
 }catch{if(k===panelNonce)body.textContent='暂不可用'}
}
rank.onclick=showBoard
function exitHost(){const o=q.get('host_origin');if(window.parent!==window&&o&&(['https://hbut.6661111.xyz','https://playground.xn--vhq74jc2fzpchter27a.com','tauri://localhost','https://tauri.localhost','http://tauri.localhost'].includes(o)||/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)))window.parent.postMessage({type:'mini-hbut:game-sdk:exit',game_id:MODULE_ID,protocol_version:1},o)}
root.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause();if(a==='resume')resume();if(a==='leaderboard')void showBoard()
 if(a==='restart'){if(game.next()){hud.clearOverlay();written=false;runSeq++;run=(game.state.mode==='campaign'&&!local)?sdkGame.startRun({replaceActive:true}):null;syncCars();render(true);loop.resume()}else start(game.state.mode)}
 if(a==='exit'){run?.abandon?.();run=null;exitHost();intro()}})
document.addEventListener('keydown',e=>{if(overlay||game.state.phase!=='playing')return
 if(e.code==='KeyZ'){e.preventDefault();reverse();return}if(e.code==='KeyH'){e.preventDefault();hint();return}
 const dir={ArrowLeft:['h',-1],ArrowRight:['h',1],ArrowUp:['v',-1],ArrowDown:['v',1]}[e.key];if(!dir)return;e.preventDefault()
 const i=game.state.selected,a=game.state.spec[i];if(!a||dir[0]!==a.axis){game.bump({i,reason:'axis'});return}
 const moves=legalMoves(game.state.spec,game.state.pose).filter(x=>x.i===i&&Math.sign(x.d)===dir[1]);move(i,e.shiftKey&&moves.length?moves.at(-1).d:dir[1])
})
debug=installDebug({gameId:MODULE_ID,version:'2.0.0',getState:()=>game.snapshot(),getHitboxes:geometries,restart:o=>start(o?.mode||'practice',o?.seed,o?.level===undefined?undefined:o.level-1),
 getTuning:()=>game.tuning,setTuning:(k,v)=>game.setTuning(k,v),command:(a,p={})=>{if(a==='move')move(p.i,p.d);if(a==='undo')reverse();if(a==='hint')hint();if(a==='pause')pause();if(a==='resume')resume()}},{loop})
window.addEventListener('pagehide',()=>{if(dead)return;dead=true;cancelDrag();sound.destroy();loop.destroy();debug.destroy();hud.destroy();stage.destroy()},{once:true})
intro()
