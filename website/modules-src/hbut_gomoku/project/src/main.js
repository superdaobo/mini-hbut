import '../../../../playground-kit/tokens.css'
import './style.css'
import seal from './assets/signet.svg'
import {createSafeStage,createHUD,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {N,coord,defaults,ranges,numeric} from './game/brain.js'
import {W,H,GAP,center,pick,newTable,start,play,advance,undo,hintLabel} from './game/table.js'
import {boardRenderer} from './game/art.js'
const id='hbut_gomoku',root=document.querySelector('#app'),q=new URLSearchParams(location.search)
const test=['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&q.get('debug')==='1',manual=test&&q.get('manual_clock')==='1'
const hud=createHUD(root,{gameName:'暮色棋局'}),audio=createAudio(),labels={easy:'初段',mid:'中手',hard:'高手'},sides={black:'黑',white:'白'}
const controls=document.createElement('div');controls.className='table-controls';controls.dataset.pgControls=''
const button=(a,t)=>{const e=document.createElement('button');e.type='button';e.dataset.pgAction=a;e.textContent=t;return e}
const train=button('ai','人机试炼'),friend=button('friend','好友同屏'),advice=button('hint','提示一手'),back=button('undo','悔棋');controls.append(train,friend,advice,back);root.append(controls)
const stage=createSafeStage(root,{gameId:'hbut_gomoku',width:W,height:H}),canvas=document.createElement('canvas')
canvas.tabIndex=0;canvas.setAttribute('role','application');canvas.setAttribute('aria-label','十五路棋盘；箭头移动，回车落子。点击或轻触交叉点也可落子。');stage.element.append(canvas)
const intro=document.createElement('section');intro.className='intro';intro.innerHTML='<img alt=""><small>H U B U T　/　D U S K　T A B L E</small><h1>暮色棋局</h1><p>执一枚棋，等一阵风。先连成五子即胜。<br>选棋力挑战本地 AI，或把手机递给朋友。</p><div class="choices" aria-label="人机棋力"></div>';intro.querySelector('img').src=seal
const levels=Object.keys(labels).map(l=>{const e=button('level-'+l,labels[l]);intro.querySelector('.choices').append(e);return e});stage.element.append(intro)
const tag=document.createElement('span');tag.className='tag';tag.hidden=true;stage.element.append(tag)
const live=document.createElement('span');live.className='sr-only';live.setAttribute('role','status');live.setAttribute('aria-live','polite');root.append(live)
const note=document.createElement('p');note.className='table-note';note.textContent='茶局手帖　·　黑先白后　/　横 竖 斜 连五　·　本地对局不计榜';root.append(note)
const paint=boardRenderer(canvas,document.documentElement.dataset.pgTheme==='light',matchMedia('(prefers-reduced-motion: reduce)').matches)
const tune={...defaults};let pref='easy',s=newTable(),seed=1,debug,worker,seq=0,job=null,preview=-1,keymode=false,hudKey='',draws=0,uiMessage='',moveAge=0
const loop=createFixedLoop({update(dt){if(s.phase!=='playing')return;moveAge+=dt;if(advance(s,dt,tune.pulseMs))finish();else update()},render:()=>draw()})
const now=()=>performance.now(),clock=n=>{n=Math.max(0,Math.ceil(n));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')}
function draw(){draws++;paint(s,preview,keymode)}
function update(force=false){
 const g=s.game,phase=s.phase,n=g.moves.length,k=[phase,s.mode,s.level,g.currentPlayer,n,s.hint,s.consent,uiMessage,job?.kind,Math.ceil(s.clock.black),Math.ceil(s.clock.white)].join('|')
 if(!force&&hudKey===k)return;hudKey=k
 const introOpen=phase==='intro',playing=phase==='playing',think=job?.kind==='move'
 train.hidden=friend.hidden=!introOpen;back.hidden=!playing;advice.hidden=!playing||s.mode==='friend';back.disabled=!n
 back.textContent=s.consent?'另一方：同意悔棋':'悔一手';advice.disabled=!!job||g.currentPlayer!=='black'
 intro.hidden=!introOpen;for(const [i,b] of levels.entries())b.setAttribute('aria-pressed',String(Object.keys(labels)[i]===pref))
 const mode=s.mode==='friend'?'好友同屏':'人机 · '+labels[s.level],hint=s.consent?'双方同意后才撤回上一手。':uiMessage||(s.hint>=0?hintLabel(s.hint):think?'白方思考中…':s.threats.length?(s.threats[0].n>=4?'四子威胁：小圈是可封堵的端点。':'虚线提示仍成立的三连。'):'按住看放大镜，松手落子；键盘可用箭头和回车')
 hud.update({phase,level:introOpen?'茶纸十五路　/　无单人积分':mode+'　黑 '+clock(s.clock.black)+'　白 '+clock(s.clock.white),hint:introOpen?'选择人机或好友同屏开始':sides[g.currentPlayer]+'方 · '+n+' 手　'+hint})
 controls.style.visibility=phase==='paused'||phase==='result'?'hidden':'visible'
}
function cancel(){seq++;job=null}
function stopWorker(){cancel();worker?.terminate();worker=null}
function reset(opts={}){stopWorker();let z=opts.seed;seed=Number.isSafeInteger(z)?z:crypto.getRandomValues(new Uint32Array(1))[0];s=newTable('ai',pref,tune.clockSeconds);moveAge=0;uiMessage='';preview=-1;keymode=false;tag.hidden=true;hud.clearOverlay();loop.pause();update(true);draw();debug?.emit('restart',{seed})}
function begin(mode){if(s.phase!=='intro')return;s.mode=mode;s.level=pref;start(s);void audio.unlock();audio.play('tap',.4);update(true);draw();canvas.focus({preventScroll:true});debug.emit('phase',{phase:'playing',mode,level:s.level});if(!manual)loop.start()}
function requestBrain(kind){
 if(s.phase!=='playing'||s.mode!=='ai'||job)return
 const g=s.game,p=g.currentPlayer==='black'?1:2
 if((kind==='move'&&p!==2)||(kind==='hint'&&p!==1))return
 if(!worker){try{worker=new Worker(new URL('./game/brain.worker.js',import.meta.url),{type:'module'})
   worker.onmessage=({data:r})=>{if(!job||r.id!==job.id||s.phase!=='playing')return;const pending=job;job=null
     if(r.error||!Number.isInteger(r.i)||r.i<0||s.game.board[Math.floor(r.i/N)]?.[r.i%N]!==null){engineFailure();return}
     debug.emit('ai-ready',{kind:pending.kind,depth:r.depth,nodes:r.nodes,ms:Math.round(r.ms)})
     if(pending.kind==='hint'){s.hint=r.i;s.hints++;uiMessage='';audio.play('tap',.28);debug.emit('hint',{at:r.i});update(true);draw();return}
     place(r.i,true)}
   worker.onerror=()=>engineFailure()}catch{engineFailure();return}}
 const requestId=++seq;job={id:requestId,kind};worker.postMessage({id:requestId,board:numeric(g.board),p,options:{level:kind==='hint'?'hard':s.level,seed,tune}});update()
}
function engineFailure(){stopWorker();s.mode='friend';uiMessage='此设备暂不能启用棋力，请双方轮流同屏落子。';update(true);debug.emit('engine-unavailable',{})}
function place(i,byAI=false){
 if(s.phase!=='playing'||(s.mode==='ai'&&!byAI&&s.game.currentPlayer==='white'))return false
 if(!byAI&&job?.kind==='hint')cancel()
 if(!play(s,i)){uiMessage=s.mistaps?'此点已有棋子，请换一个交叉点。':'';update();debug.emit('invalid',{i});return false}
 uiMessage='';moveAge=0;live.textContent=sides[s.game.lastMove.player]+' '+coord(i)+'，第 '+s.game.moves.length+' 手';audio.play(s.threats.length?'good':'tap',byAI?.26:.4);debug.emit('stone',{i,side:s.game.lastMove.player,move:s.game.moves.length})
 if(s.threats.length)debug.emit('threat',{...s.threats[0]});draw()
 if(s.phase==='result')finish();else{update(true);if(s.mode==='ai'&&s.game.currentPlayer==='white')requestBrain('move')}return true
}
function finish(){stopWorker();loop.pause();update(true);draw();const winner=sides[s.outcome],reason=s.cause==='timeout'?'本方用时已尽。':s.cause==='draw'?'双方棋力相当。':'五枚棋子连成一线。'
 hud.showResult({title:winner?winner+'方胜出':'本局和棋',reason:reason+'共 '+s.game.moves.length+' 手，本地棋局不参与积分或排行。',leaderboard:false});root.querySelector('[data-pg-result-score]')?.remove();offerMode();debug.emit('phase',{phase:'result',cause:s.cause,outcome:s.outcome,moves:s.game.moves.length})}
function offerMode(){const group=root.querySelector('[data-pg-actions]');if(group){const b=button('change-mode','换个对手');b.onclick=()=>reset();group.append(b)}}
function pause(reason){if(s.phase!=='playing')return;pendingPoint=null;clearTimeout(pointTimer);stopWorker();s.phase='paused';preview=-1;tag.hidden=true;loop.pause();update(true);hud.showPause('棋钟已停。继续对弈，或确认返回大厅。');offerMode();debug.emit('pause',{reason})}
function resume(){if(s.phase!=='paused')return;hud.clearOverlay();s.phase='playing';update(true);debug.emit('phase',{phase:'playing'});if(!manual)loop.resume();if(s.mode==='ai'&&s.game.currentPlayer==='white')requestBrain('move');canvas.focus({preventScroll:true})}
function leave(){const h=q.get('host_origin');if(parent!==window&&h){try{if(new URL(h).origin===h&&h!=='null'){parent.postMessage({type:'mini-hbut:game-sdk:exit',protocol_version:1,game_id:id},h);return}}catch{}}reset()}
function rewind(){if(s.phase!=='playing')return;const result=undo(s);if(!result)return;if(result===true){cancel();s.hint=-1;uiMessage='已回到上一手。'}else uiMessage='请交给另一方确认。'
 debug.emit('undo',{accepted:result===true});update(true);draw()}
train.onclick=()=>begin('ai');friend.onclick=()=>begin('friend');advice.onclick=()=>requestBrain('hint');back.onclick=rewind
levels.forEach((b,i)=>{b.onclick=()=>{if(s.phase==='intro'){pref=s.level=Object.keys(labels)[i];update(true)}}})
root.addEventListener('pg:action',({detail:d})=>{if(d.action==='pause')pause(d.source);if(d.action==='resume')resume();if(d.action==='exit')leave()
 if(d.action==='restart'){const m=s.mode;reset();begin(m)}})
const pos=e=>{const b=canvas.getBoundingClientRect();return pick((e.clientX-b.left)*W/b.width,(e.clientY-b.top)*H/b.height,tune.snapRadius)}
let pointer=null,pendingPoint=null,pointTimer=0
function commitPoint(){if(pendingPoint===null)return;clearTimeout(pointTimer);const i=pendingPoint;pendingPoint=null;if(i>=0)place(i);else{s.mistaps++;debug.emit('near-miss',{});draw()}}
function point(e){preview=pos(e);tag.hidden=preview<0;tag.textContent=preview<0?'':coord(preview);draw()}
canvas.addEventListener('pointerdown',e=>{if(s.phase!=='playing'||e.button!==0||pointer!==null)return;e.preventDefault();canvas.focus({preventScroll:true});keymode=false;pointer=e.pointerId;canvas.setPointerCapture(pointer);point(e)})
canvas.addEventListener('pointermove',e=>{if(e.pointerId===pointer)point(e)})
canvas.addEventListener('pointerup',e=>{if(e.pointerId!==pointer)return;pendingPoint=pos(e);pointer=null;preview=-1;tag.hidden=true;clearTimeout(pointTimer);pointTimer=setTimeout(commitPoint,310)})
canvas.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();commitPoint()})
canvas.addEventListener('pointercancel',()=>{pendingPoint=null;clearTimeout(pointTimer);pointer=null;preview=-1;tag.hidden=true;draw()})
canvas.addEventListener('keydown',e=>{if(s.phase!=='playing')return
 const keys={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};if(keys[e.key]){e.preventDefault();const [x,y]=keys[e.key],j=s.cursor;
 s.cursor=Math.min(14,Math.max(0,Math.floor(j/N)+y))*N+Math.min(14,Math.max(0,j%N+x));keymode=true;tag.hidden=false;tag.textContent=coord(s.cursor);draw()}
 else if(e.key==='Enter'||e.code==='Space'){e.preventDefault();if(!e.repeat)place(s.cursor)}})
function boxes(){
 const m=stage.getMetrics(),res=[];for(const [j,el] of [...root.querySelectorAll('[data-pg-action],[data-pg-hud]')].entries()){
  if(!el.getClientRects().length||!el.checkVisibility())continue;const b=el.getBoundingClientRect();res.push({id:'ui'+j,label:el.textContent,x:b.x,y:b.y,w:b.width,h:b.height,kind:el.hasAttribute('data-pg-hud')?'hud':'action',inViewport:true})}
 if(s.phase!=='intro')for(let i=0;i<N*N;i++){const c=center(i),p=stage.toClient(c.x-GAP/2,c.y-GAP/2);res.push({id:'cell'+i,label:coord(i),x:p.x,y:p.y,w:GAP*m.scale,h:GAP*m.scale,kind:'cell',inViewport:true})}return res
}
function state(){const g=s.game;return {phase:s.phase,mode:s.mode,difficulty:s.level,seed,board:g.board,player:{x:s.cursor%N,y:Math.floor(s.cursor/N)},safeTop:0,
 current:g.currentPlayer,last:s.last,threats:s.threats,peak:s.peak,hint:s.hint,hints:s.hints,undo:s.undoCount,consent:s.consent,mistaps:s.mistaps,job:job?.kind||'',
 moves:g.moves.length,turn:g.currentPlayer==='black'?1:2,combo:s.threats[0]?.n||0,level:Object.keys(labels).indexOf(s.level)+1,score:0,
 timeLeft:s.clock[g.currentPlayer],clocks:{...s.clock},elapsed:s.allTime,cause:s.cause,outcome:s.outcome,renders:draws}}
reset()
debug=installDebug({gameId:id,version:'table.1',getState:state,getHitboxes:boxes,getTuning:()=>({...tune}),restart:reset,
 setTuning(k,v){if(!ranges[k]||v<ranges[k][0]||v>ranges[k][1])throw RangeError('参数超限');tune[k]=v},
 command(a){if(a==='pause')pause('debug');if(a==='resume')resume();if(a==='hint')requestBrain('hint');if(a==='undo')rewind;if(a==='start')begin('ai')}},{loop,enabled:test})
stage.onResize(m=>{const sz=Math.max(1,Math.round(m.content.w*Math.min(2,m.dpr)));canvas.width=canvas.height=sz;draw();const bot=m.content.y+m.content.h
 const rootBox=root.getBoundingClientRect(),space=(controls.hidden?m.safe.y+m.safe.h:controls.getBoundingClientRect().top)-bot;note.hidden=space<38;note.style.top=bot-rootBox.y+Math.min(14,space*.25)+'px';note.style.left=m.content.x-rootBox.x+'px';note.style.width=m.content.w+'px'})
window.addEventListener('pagehide',()=>{stopWorker();debug.destroy();loop.destroy();audio.destroy();hud.destroy();stage.destroy()},{once:true})
