import './style.css'
import {MiniHBUTGame} from '../../../_sdk/src/index.js'
import {HBUT_MEMORY_ARCADE_ADAPTER as HBUT_MEMORY_MATCH_ADAPTER} from './utils/game_sdk_adapter.js'
import {createSafeStage,createHUD,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {newPage,flip,tickMemoryGame,visible,STAMPS,PAGES,pairsFor,TUNING,tune,dailyKey,seedFromDate} from './game/notebook.js'
import atlas from './assets/campus-stamps.svg?url&no-inline'
const MODULE_ID = 'hbut_memory_match'
const sdkGame = MiniHBUTGame.create({ gameId: MODULE_ID, adapter: HBUT_MEMORY_MATCH_ADAPTER })
const app=document.querySelector('#app'),q=new URLSearchParams(location.search),t={...TUNING},audio=createAudio()
const hud=createHUD(app,{gameName:'茶话手账'}),stage=createSafeStage(app,{width:320,height:357}),zone=stage.element
const make=(k,cl,p,label)=>{const n=document.createElement(k);if(cl)n.className=cl;if(label!==undefined)n.textContent=label;p.append(n);return n}
const header=make('header','stationery',zone),meta=make('small','',header),heading=make('strong','',header),timer=make('b','timer',header)
const tray=make('div','binder',zone);tray.setAttribute('role','group');tray.setAttribute('aria-label','手账印章卡片');const legend=make('p','legend',zone)
const controls=make('div','',app);controls.dataset.pgControls=''
const button=(id,n)=>{const b=make('button','',controls,n);b.type='button';b.id=id;return b}
const prev=button('prev','‹'),play=button('start','翻开手账'),next=button('next','›'),mode=button('mode','每日 60s'),mute=button('mute','音效')
prev.setAttribute('aria-label','上一页');next.setAttribute('aria-label','下一页')
const marks=['clock','pen','pot','camera','tram','lantern','book','lotus','kite','gate','bike','radio'],NS='http://www.w3.org/2000/svg'
let phase='intro',level=0,activeSeed=(q.has('seed')?Number(q.get('seed')):Math.floor(Math.random()*2147483647))>>>0,daily=false,joinedDay='',unlocked=0,practice=false,slots=[],state=newPage(activeSeed,0,false,t),dbg,run=null,generation=0,lastTerminalStatus='',receipt='',canRetry=false,rank=Boolean(sdkGame.capabilities.leaderboard),muted=false,clockRead=-1,focusIndex=0
const sig=(type,data={})=>dbg?.emit(type,data)
const guide=document.createElementNS(NS,'svg'),thread=document.createElementNS(NS,'line');guide.setAttribute('class','exchange-guide');guide.setAttribute('viewBox','0 0 100 100');guide.setAttribute('preserveAspectRatio','none');guide.setAttribute('aria-hidden','true');guide.append(thread);zone.append(guide)
function deckLayout(){const n=state.cards.length,cols=n<=6?3:n<=12?4:n<=16?4:5
 tray.style.setProperty('--cols',cols);tray.style.setProperty('--rows',Math.ceil(n/cols));tray.dataset.size=n
 if(slots.length===n)return
 tray.replaceChildren();slots=[]
 for(let i=0;i<n;i++){const b=make('button','stamp',tray);b.dataset.idx=i;b.type='button'
  const sheet=make('span','sheet',b),back=make('span','cover',sheet);make('i','crest',back,'狐');make('small','',back,String(i+1).padStart(2,'0'))
  const face=make('span','front',sheet),svg=document.createElementNS(NS,'svg'),use=document.createElementNS(NS,'use');svg.setAttribute('viewBox','0 0 64 64');svg.setAttribute('aria-hidden','true');svg.append(use);face.append(svg)
  const name=make('b','caption',face),annotation=make('i','annotation',b)
  b.onclick=()=>pick(i);slots.push({b,use,name,annotation})
 }}
function paint(){deckLayout()
 const intro=phase==='intro',pairs=state.cards.length/2,stamp=state.daily?('DAILY / '+joinedDay):('POSTMARK / '+String(level+1).padStart(2,'0')+' · 校园印记')
 meta.textContent=intro&&daily?'DAILY  /  东八区同日同盘':stamp;heading.textContent=intro?(daily?'今日南湖邮局':PAGES[level]):state.daily?'今日南湖邮局':PAGES[state.levelIndex]
 const cols=Number(tray.style.getPropertyValue('--cols'));for(let i=0;i<slots.length;i++){const v=slots[i],back=visible(state,i),face=intro?(i*3+Math.floor(i/2))%STAMPS.length:back
  const visibleFace=face!==null
  if(visibleFace){v.use.setAttribute('href',atlas+'#stamp-'+marks[face]);v.name.textContent=STAMPS[face]}else{v.use.removeAttribute('href');v.name.textContent=''}
  v.b.setAttribute('aria-label',String(i+1)+'号 '+(visibleFace?STAMPS[face]:'未翻面')+(state.matched[i]?' 已归档':''));v.b.dataset.shown=visibleFace?STAMPS[face]:''
  v.b.classList.toggle('up',visibleFace);v.b.classList.toggle('done',!intro&&state.matched[i]);v.b.classList.toggle('miss',state.lock==='miss'&&state.open.includes(i));v.b.classList.toggle('matched',state.lock==='found'&&state.open.includes(i))
  const at=state.swap?.indexOf(i)??-1;v.b.classList.toggle('exchange',at>=0&&!intro);v.annotation.textContent=at>=0?(at===0?'A → B':'B → A'):''
  if(at>=0){const other=state.swap[1-at];v.b.style.setProperty('--sx',((other%cols)-(i%cols))*15+'%');v.b.style.setProperty('--sy',(Math.floor(other/cols)-Math.floor(i/cols))*15+'%')}
  v.b.disabled=phase!=='playing'||state.matched[i];v.b.tabIndex=i===focusIndex?0:-1
 }
 guide.style.display=state.swap&&!intro?'block':'none';if(state.swap&&!intro){const [a,b]=state.swap,rows=Math.ceil(slots.length/cols)
    for(const [k,i] of [[1,a],[2,b]]){thread.setAttribute('x'+k,((i%cols)+.5)*100/cols);thread.setAttribute('y'+k,(Math.floor(i/cols)+.5)*100/rows)}}
 const order=intro?'实物图鉴 · 图案不代表开局牌位':state.lock==='preview'?('换位预告：'+(state.swap[0]+1)+' 号 ↔ '+(state.swap[1]+1)+' 号；已配对印章不动'):state.lock==='miss'?'记住这两枚，再试一次':state.lock==='found'?(state.lastGrant?'收入手账 · 余墨 +'+(state.lastGrant/1000).toFixed(1)+' 秒':'配成一对，收入手账'):state.open.length?'再翻一张，找相同的印章':state.totalMoves===0?'点一枚看图案，再点第二枚；记下角标位置。':'点两张相同插画；看过的卡位要记住'
 legend.textContent=order;legend.classList.toggle('notice',state.lock==='preview');controls.hidden=phase==='paused'||phase==='result'
 prev.hidden=next.hidden=!intro||daily;play.hidden=mode.hidden=!intro;mute.hidden=intro
 mode.textContent=daily?'回手账':'每日 60s';play.textContent=daily?'开始今日挑战':level>unlocked?'选页练习':'开始集章'
 hud.update({phase,score:state.score,level:intro?(daily?'每日挑战 · 同种子':'12 页 · 校园印章藏册'):(state.daily?'已装订 '+state.pagesCleared+' 页':practice?'选页练习 · 不计榜':'第 '+state.levelNumber+' 页')+' · 配对 '+state.pairs+'/'+pairs,hint:intro?'两张同图归档，高阶页有换位预告':state.combo>=2?'连印 ×'+state.combo:'每对只记一次分'})
 showTime(true)
}
function showTime(force=false){const n=Math.ceil(state.leftMs/1000);if(!force&&n===clockRead)return;clockRead=n;timer.textContent=phase==='intro'?(daily?'60 s':pairsFor(level)+' 对'):n+' s';timer.classList.toggle('urgent',phase==='playing'&&n<=5)}
function initRun(){let run = sdkGame.startRun();return run}
function begin(optional,keepDay=false){void audio.unlock();generation++;hud.clearOverlay();phase='playing';receipt='';canRetry=false;lastTerminalStatus='';focusIndex=0;clockRead=-1
 if(daily){if(!keepDay||!joinedDay)joinedDay=dailyKey();activeSeed=seedFromDate(joinedDay)}else activeSeed=optional===undefined?(Math.imul(activeSeed,1664525)+1013904223)>>>0:optional>>>0
 practice=!daily&&level>unlocked;state=newPage(activeSeed,daily?0:level,daily,t)
 if(!practice){if(!run)run=initRun();else run = sdkGame.startRun({ replaceActive: true })}else run=null
 paint();loop.resume();sig('restart',{seed:activeSeed,day:daily?joinedDay:null});sig('phase',{phase})}
function pick(i){if(phase!=='playing')return;focusIndex=i;if(flip(state,i)){audio.play('tap',.42);consume();paint()}}
function consume(){for(const e of state.events.splice(0)){sig(e.type,e.data)
 if(e.type==='pair'){audio.play(e.data.combo>=2?'combo':'good');if(e.data.combo>=2)hud.combo('连印 ×'+e.data.combo)}
 if(e.type==='swap-preview')hud.combo('换位预告 · A ↔ B');if(e.type==='page')audio.play('win')}}
function pause(source){if(phase!=='playing')return;phase='paused';loop.pause();paint();hud.showPause('已合上手账。计时与换位均已暂停。');sig('pause',{source})}
function resume(){if(phase!=='paused')return;phase='playing';hud.clearOverlay();paint();loop.resume();sig('phase',{phase})}
function setupMenu(){generation++;phase='intro';hud.clearOverlay();state=newPage(activeSeed,level,daily,t);focusIndex=0;paint()}
function result(){
 const won=state.status==='won';hud.showResult({title:daily?'今日印记封存':won?'本页已装订':'墨迹已干',reason:(daily?'60 秒挑战完成，装订 '+state.pagesCleared+' 页':won?PAGES[state.levelIndex]+' 已集齐':PAGES[state.levelIndex]+' 尚差 '+(state.cards.length/2-state.pairs)+' 对')+' · 最长连印 '+state.peak,score:state.score,reward:receipt,leaderboard:rank&&!practice})
 const host=app.querySelector('[data-pg-overlay] [data-pg-actions]')
 if(host&&!daily){const b=make('button','',host,won&&level<11?'下一页':'选页');b.type='button';b.dataset.pgAction='next-page';b.onclick=()=>{if(won&&level<11)level++;setupMenu()}}
 if(host&&canRetry&&run){const b=make('button','',host,'重试本局上传');b.type='button';b.dataset.pgAction='retry';b.onclick=()=>{canRetry=false;b.disabled=true;submitReceipt(run.retry(),generation)}}
}
async function submitReceipt(p,g){try{const r=await p;if(g!==generation||phase!=='result')return;receipt=r?.uploaded?'正式成绩已确认':r?.message||'暂未确认上榜';canRetry=Boolean(r?.retryable&&!r?.uploaded)}
 catch{if(g!==generation||phase!=='result')return;receipt='网络不可用，成绩未确认';canRetry=true}result()}
function maybeSubmitTerminal(){
 if ((state.status === 'won' || state.status === 'lost') && state.status !== lastTerminalStatus) {
 lastTerminalStatus=state.status;phase='result';loop.pause();if(!daily&&!practice&&state.status==='won')unlocked=Math.max(unlocked,Math.min(11,state.levelIndex+1))
 const hasPlay=state.totalMoves>0&&state.score>0
 receipt=!hasPlay?'未完成记分操作，不上传成绩或奖励':practice?'选页练习，不计正式榜单':!sdkGame.capabilities.canSubmit?'本机练习，不计正式榜单':'等待正式成绩回执';paint();result();sig('settled',{status:state.status,score:state.score,daily})
 if(hasPlay&&!practice&&run&&sdkGame.capabilities.canSubmit)void submitReceipt(run.finish({score: state.score,maxLevel: state.levelNumber || 1,moveCount: state.totalMoves,durationMs: Math.max(0, Date.now() - run.startedAt),endedReason:state.status,
 extra:{mistakes: state.totalMistakes,levelIndex: state.levelIndex || 0,combo: state.combo || 0,swapCount:state.swapCount}}),generation)
 }}
const loop=createFixedLoop({update:dt=>{if(phase!=='playing')return;const before=state.lock+':'+state.levelIndex+':'+state.status,delta=dt*1000
 state = tickMemoryGame(state, delta);const dirty=before!==state.lock+':'+state.levelIndex+':'+state.status||state.events.length;consume();if(dirty)paint();else showTime();maybeSubmitTerminal()},render:()=>{}})
prev.onclick=()=>{level=(level+11)%12;setupMenu()};next.onclick=()=>{level=(level+1)%12;setupMenu()};mode.onclick=()=>{daily=!daily;setupMenu()};play.onclick=()=>begin(activeSeed);mute.onclick=()=>{muted=!muted;audio.setMuted(muted);mute.textContent=muted?'静音':'音效';mute.setAttribute('aria-pressed',String(muted))}
tray.addEventListener('keydown',e=>{const c=Number(tray.style.getPropertyValue('--cols')),d={ArrowLeft:-1,ArrowRight:1,ArrowUp:-c,ArrowDown:c}[e.key];if(d===undefined||phase!=='playing')return;e.preventDefault();focusIndex=Math.min(slots.length-1,Math.max(0,focusIndex+d));slots[focusIndex]?.b.focus()})
const board=make('dialog','rank',app);make('h2','',board,'手账校榜');const content=make('div','',board),close=make('button','',board,'收起');close.onclick=()=>board.close()
async function leaderboard(scope='school'){if(!board.open)board.showModal();const g=generation;content.textContent='正在读取正式成绩…';try{const r=await sdkGame.leaderboard({ scope, limit: 20 });if(!board.open||g!==generation)return;if(!r.success)throw Error(r.message||'正式榜暂不可用')
 content.replaceChildren();if(!r.entries.length)content.textContent='尚无正式成绩';else r.entries.forEach(row=>make('p','',content,(row.display_name||'湖工学子')+' · '+(Number(row.score)||0)))
 }catch(e){if(!board.open||g!==generation)return;content.innerHTML = '<div class="leaderboard-error"></div>';const errorBox=content.firstChild;errorBox.textContent=e?.message||'正式榜暂不可用'}}
void sdkGame.ready.then(()=>{rank=Boolean(sdkGame.capabilities.leaderboard)}).catch(()=>{})
function host(type,extra={}){const o=q.get('host_origin');if(parent===window||!o)return;try{const u=new URL(o);if(u.origin!==o||!/^https?:$/.test(u.protocol))return}catch{return}
 parent.postMessage({type,protocol_version:1,game_id:MODULE_ID,module_id: MODULE_ID,...extra},o)}
function viewport(){const height=Math.round(window.visualViewport?.height||innerHeight);document.documentElement.style.setProperty('--module-vh',height*.01+'px');host('mini-hbut:module-size',{moduleId:MODULE_ID,height})}
window.addEventListener('orientationchange',viewport);window.addEventListener('resize',viewport);window.visualViewport?.addEventListener('resize',viewport);viewport()
app.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause(e.detail.source);if(a==='resume')resume();if(a==='restart')begin(undefined,daily);if(a==='leaderboard')void leaderboard()
 if(a==='exit'){if(parent!==window&&q.has('host_origin'))host('mini-hbut:game-sdk:exit',{request_id:crypto.randomUUID?.()||('leave-'+Date.now())});else setupMenu()}})
function hitboxes(){const arr=[];for(const [el,id,k] of [...slots.map(({b},i)=>[b,'card-'+i,'cell']),...[...controls.children,close].map(b=>[b,b.id||'close','action'])]){
 if(el.getClientRects().length&&el.checkVisibility?.()!==false){const r=el.getBoundingClientRect();arr.push({id,kind:k,x:r.x,y:r.y,w:r.width,h:r.height,visible:true})}}return arr}
dbg=installDebug({gameId:MODULE_ID,version:'arcade.1',getState:()=>({phase,seed:state.seed,level:state.levelIndex,score:state.score,combo:state.combo,moves:state.totalMoves,turn:state.pairs,timeLeft:state.leftMs/1000,elapsedMs:Math.round(state.elapsed),mistakes:state.totalMistakes,pairs:state.pairs,pages:state.pagesCleared,swaps:state.swapCount,lock:state.lock,preview:state.swap?.slice()||[],status:state.status,daily:state.daily,day:state.daily?joinedDay:null,practice,peak:state.peak}),
 getHitboxes:hitboxes,getTuning:()=>({...t}),setTuning:(k,v)=>tune(t,k,v),restart:o=>begin(o.seed),command:(op,p)=>{if(op==='flip')pick(p.index);else if(op==='pause')pause('debug');else if(op==='resume')resume();else throw Error('未知动作')}},{loop})
paint();addEventListener('pagehide',()=>{generation++;loop.destroy();audio.destroy();hud.destroy();stage.destroy();dbg.destroy();sdkGame.dispose?.()},{once:true})
