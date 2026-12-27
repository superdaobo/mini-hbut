import './style.css'
import {MiniHBUTGame} from '../../../_sdk/src/index.js'
import {HBUT_MATCH3_ARCADE_ADAPTER as HBUT_MATCH3_ADAPTER} from './utils/game_sdk_adapter.js'
import {createHUD,createSafeStage,createAudio,createFixedLoop,installDebug} from '../../../../playground-kit/index.js'
import {start,move,legal,near,N} from './game/pantry.js'
import {TUNING,tune,order,TITLES,KINDS,CHAPTERS} from './game/recipes.js'
import artUrl from './assets/tea-tray.svg?url&no-inline'

const MODULE_ID = 'hbut_match3'
const sdkGame = MiniHBUTGame.create({ gameId: MODULE_ID, adapter: HBUT_MATCH3_ADAPTER })
const q=new URLSearchParams(location.search),app=document.querySelector('#app'),audio=createAudio(),t={...TUNING}
const hud=createHUD(app,{gameName:'茶话会消消乐'}),stage=createSafeStage(app,{width:330,height:382}),S=stage.element
const make=(tag,cls,p,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;p.append(n);return n}
const hero=make('div','ticket',S),head=make('div','ticket-heading',hero),edition=make('small','',head,'TEA SALON   /  校园茶局'),title=make('strong','',head),meter=make('span','order-meter',hero)
const tray=make('div','tray',S);tray.setAttribute('role','group');tray.setAttribute('aria-label','六乘六点心盘')
const iconIds=['cup','ginkgo','book','cake','coffee','kite'],slots=[],NS='http://www.w3.org/2000/svg'
for(let i=0;i<N*N;i++){const b=make('button','tile',tray);b.type='button';b.dataset.idx=i
 const svg=document.createElementNS(NS,'svg'),use=document.createElementNS(NS,'use');svg.setAttribute('viewBox','0 0 64 64');svg.setAttribute('aria-hidden','true');svg.append(use);b.append(svg)
 const badge=make('i','sigil',b);slots.push({b,use,badge})}
const steam=make('div','steamfx',S);steam.setAttribute('aria-hidden','true');const reduce=matchMedia('(prefers-reduced-motion:reduce)')
function sparks(f){steam.replaceChildren();if(reduce.matches||!f||f.wave<2&&!f.created.length)return;for(let j=0;j<Math.min(12,f.clear.length*2);j++){const k=f.clear[j%f.clear.length],n=make('i','',steam);n.style.left=((k%N+.5)*100/N)+'%';n.style.top=((Math.floor(k/N)+.5)*100/N)+'%';n.style.setProperty('--dx',(j%2?-8:9)+'px');n.style.setProperty('--dy',(-9-j%4*4)+'px')}}
const foot=make('p','tagline',S),ctrl=make('div','controls',app);ctrl.dataset.pgControls=''
const btn=(id,txt)=>{const b=make('button','',ctrl,txt);b.type='button';b.id=id;return b}
const prev=btn('prev','‹'),primary=btn('primary','开始接单'),next=btn('next','›'),modeButton=btn('mode','无尽'),hint=btn('hint','提示'),mute=btn('mute','声')
prev.setAttribute('aria-label','上一张订单');next.setAttribute('aria-label','下一张订单');mute.setAttribute('aria-label','切换声音')
let retryable=false;
let seed=(q.has('seed')?Number(q.get('seed')):Math.floor(Math.random()*2147483647))>>>0,selectedLevel=0,endless=false,state=start(seed),phase='intro',selected=-1,focusIndex=0,elapsed=0,idle=0,busy=0,frames=[],frame=null,hinted=[],warning=[],dbg,generation=0,run=null,lastTerminalStatus='',rank=Boolean(sdkGame.capabilities.leaderboard),muted=false,receipt='',lastHint=0
const spName={row:'横线焙炉',column:'竖线焙炉',cross:'十字焙炉',rainbow:'彩虹茶壶'}
function sig(type,data={}){dbg?.emit(type,data)}
function showBoard(){
 const b=frame?.before||state.board;for(let i=0;i<b.length;i++){const cell=slots[i],v=b[i],glyph=v.special==='row'?'↔':v.special==='column'?'↕':v.special==='cross'?'✣':v.special==='rainbow'?'✳':''
  if(cell.b.dataset.kind!==String(v.type)){cell.use.setAttribute('href',artUrl+'#tea-'+iconIds[v.type]);cell.b.dataset.kind=v.type}
  cell.b.dataset.special=v.special;cell.badge.textContent=glyph;cell.b.disabled=phase!=='playing';cell.b.setAttribute('aria-label',(Math.floor(i/N)+1)+'行'+(i%N+1)+'列 '+KINDS[v.type]+(v.special?' '+spName[v.special]:''))
  cell.b.classList.toggle('sel',selected===i);cell.b.classList.toggle('neighbor',near(selected,i));cell.b.classList.toggle('hinted',hinted.includes(i));cell.b.classList.toggle('invalid',warning.includes(i));cell.b.classList.toggle('clearing',!!frame?.clear.includes(i));cell.b.tabIndex=i===focusIndex?0:-1
 }
 tray.classList.toggle('chain',!!frame&&frame.wave>=2)
}
function lineup(){
 const recipe=phase==='intro'?order(selectedLevel,t):state.recipe
 edition.textContent=(endless?'MIDNIGHT SERVICE':('TEA SALON  /  '+String(recipe.level+1).padStart(2,'0')))+' · '+CHAPTERS[recipe.chapter]
 title.textContent=endless?'不打烊茶会':recipe.title
 meter.textContent=phase==='intro'?'点相邻两枚交换':state.orderMade?'✓ 订单已齐，余步冲分':Object.entries(recipe.targets).map(([k,n])=>KINDS[k]+' '+Math.min(n,state.collected[k])+'/'+n).join(' · ')
 const intro=phase==='intro';prev.hidden=next.hidden=!intro||endless;primary.hidden=modeButton.hidden=!intro;hint.hidden=intro;mute.hidden=intro
 modeButton.textContent=endless?'转订单':'转无尽';primary.textContent=endless?'开启无尽':'开始接单';ctrl.hidden=phase==='paused'||phase==='result'
 hud.update({phase,score:state.score,level:intro?'茶话会  /  24 张订单':('余 '+state.movesLeft+' 步 · 订单 '+state.ordersCleared),hint:intro?'先观察图案，再交换相邻点心':state.chain>1?state.chain+' 连锁 · 茶香满席':'四连直线 · 五连彩虹 · 转角十字'})
 foot.textContent=intro?'各式茶点，任选四向相邻的一对。':frame?(frame.wave>1?'连锁 ×'+frame.wave:'奉茶入席'):warning.length?'这两枚未成三连 · 不扣步':hinted.length?'薄荷虚线标出了可交换的一对':(selected>=0?'再点一枚相邻点心':endless?'订单续步 · 步数用完正式结算':'无效交换不扣步 · 先收集上方订单')
 showBoard()
}
function nextWave(){frame=frames.shift()||null;sparks(frame);busy=frame?t.waveMs:0;if(frame){audio.play(frame.wave>1?'combo':'good',frame.wave>1?1:.6);sig('wave',{chain:frame.wave,removed:frame.clear.length,specials:frame.created.map(x=>x[1])});if(frame.wave===2)hud.combo('茶香连锁 ×'+state.chain)}lineup();if(!frame&&state.status==='lost'&&phase==='playing')end()}
function activeSwap(a,b){if(phase!=='playing'||busy>0||!near(a,b))return
 const res=move(state,a,b,t);selected=-1;hinted=[];warning=[];idle=0;sig('input',{a,b,accepted:res.ok})
 if(!res.ok){warning=[a,b];busy=Math.round(t.waveMs*.7);audio.play('tap',.45);lineup();return}
 frames=res.frames;sig('score',{score:state.score});if(res.made){sig('order',{level:state.level,ordersCleared:state.ordersCleared});hud.combo('订单已奉上')}
 nextWave()
}
function pick(i){if(phase!=='playing'||busy>0)return;focusIndex=i;idle=0;hinted=[];if(i===selected){selected=-1;lineup();return}
 if(near(selected,i))activeSwap(selected,i);else{selected=i;lineup()}}
let down=null
tray.addEventListener('pointerdown',e=>{const b=e.target.closest('[data-idx]');if(!b||phase!=='playing'||!e.isPrimary||e.button)return;down={i:Number(b.dataset.idx),x:e.clientX,y:e.clientY,id:e.pointerId};try{tray.setPointerCapture(e.pointerId)}catch{}})
tray.addEventListener('pointerup',e=>{if(!down||down.id!==e.pointerId)return;const d=down;down=null;const dx=e.clientX-d.x,dy=e.clientY-d.y
 if(Math.max(Math.abs(dx),Math.abs(dy))>=t.swipePx){const step=Math.abs(dx)>Math.abs(dy)?Math.sign(dx):N*Math.sign(dy);activeSwap(d.i,d.i+step)}else pick(d.i)})
tray.addEventListener('pointercancel',()=>{down=null});tray.addEventListener('click',e=>{if(e.detail===0&&e.target.closest('[data-idx]'))pick(Number(e.target.closest('[data-idx]').dataset.idx))})
tray.addEventListener('keydown',e=>{if(phase!=='playing')return;const d={ArrowRight:1,ArrowLeft:-1,ArrowUp:-N,ArrowDown:N}[e.key];if(d!==undefined&&near(focusIndex,focusIndex+d)){e.preventDefault();focusIndex+=d;slots[focusIndex].b.focus();showBoard()}})
function getHint(){if(phase!=='playing'||busy)return;hinted=legal(state.board)[0]||[];selected=-1;idle=0;lastHint++;showBoard();sig('hint',{uses:lastHint})}
function initReceipt(){let run = sdkGame.startRun();return run}
function begin(nextSeed){retryable=false;void audio.unlock();seed=nextSeed===undefined?(Math.imul(seed,1664525)+1013904223)>>>0:nextSeed>>>0;generation++;state=start(seed,selectedLevel,endless,t);phase='playing';selected=-1;focusIndex=0;idle=elapsed=busy=0;frame=null;frames=[];warning=[];hinted=[];lastHint=0;receipt='';lastTerminalStatus=''
 if(!run)run=initReceipt();else run = sdkGame.startRun({ replaceActive: true })
 hud.clearOverlay();lineup();loop.resume();sig('restart',{seed});sig('phase',{phase})}
function applyRankAvailability(){rank=Boolean(sdkGame.capabilities.leaderboard)}
void sdkGame.ready.then(applyRankAvailability).catch(()=>{})
function result(){hud.showResult({title:state.endless?'茶馆收摊':state.orderMade?'订单已奉上':'打烊收盘',reason:(state.endless?'已完成 '+state.ordersCleared+' 张订单':state.orderMade?'已达成；返回选单可挑战下一张。':'步数用完，订单还差一点。')+' · 最长 '+state.chainPeak+' 连锁',score:state.score,reward:receipt,leaderboard:rank})
 if(!endless){const actions=app.querySelector('[data-pg-overlay] [data-pg-actions]');if(actions){const b=make('button','',actions,state.orderMade&&selectedLevel<23?'下一张订单':'选择订单');b.type='button';b.dataset.pgAction='order-picker';b.onclick=()=>returnMenu()}}
 if(retryable){const actions=app.querySelector('[data-pg-overlay] [data-pg-actions]');if(actions){const b=make('button','',actions,'重试本局上传');b.type='button';b.dataset.pgAction='retry-score';b.onclick=async()=>{if(!retryable)return;retryable=false;b.disabled=true;const g=generation
   try{const r=await run.retry();if(g!==generation||phase!=='result')return;retryable=Boolean(r?.retryable&&!r?.uploaded);receipt=r?.uploaded?'正式成绩已确认':r?.message||'仍未确认上榜'}catch{if(g!==generation||phase!=='result')return;receipt='网络不可用，未确认上榜';retryable=true}result()}}}
}
async function submitTerminalScore(endedReason){
 const g=generation;if(!sdkGame.capabilities.canSubmit){receipt='本机练习，不计入正式榜';result();return}
 try{const out=await run.finish({score: state.score,
 maxLevel: 1, moveCount: state.moveLimit - state.movesLeft,
 durationMs: Math.max(0, Date.now() - run.startedAt), endedReason,
 extra:{movesLeft: state.movesLeft, chainPeak: state.chainPeak, moveLimit: state.moveLimit,levelIndex:state.level,ordersCleared:state.ordersCleared,endless:state.endless}})
 if(g!==generation||phase!=='result')return;retryable=Boolean(out?.retryable&&!out?.uploaded);receipt=out?.uploaded?'正式成绩已确认':out?.message||'尚未收到正式回执';result()
 }catch{if(g===generation&&phase==='result'){receipt='网络不可用，未确认上榜';retryable=true;result()}}}
function end(){phase='result';loop.pause();receipt='正式成绩以服务端为准';lineup();result();sig('settled',{reason:'out_of_moves',orderMade:state.orderMade,score:state.score})
 if (state.status === 'lost' && state.status !== lastTerminalStatus) {lastTerminalStatus=state.status;void submitTerminalScore('lost')}}
function returnMenu(){generation++;hud.clearOverlay();if(state.orderMade&&!endless)selectedLevel=Math.min(23,selectedLevel+1);phase='intro';state=start(seed,selectedLevel,endless,t);frame=null;frames=[];warning=[];hinted=[];selected=-1;lineup()}
const loop=createFixedLoop({update:dt=>{if(phase!=='playing')return;elapsed+=dt*1000;idle+=dt*1000
 if(busy>0){busy-=dt*1000;if(busy<=0){warning=[];nextWave()}}else if(idle>=t.hintMs&&!hinted.length)getHint()
},render:()=>{}})
function pause(source){if(phase!=='playing')return;phase='paused';loop.pause();lineup();hud.showPause('茶盘已保留，回来继续接单。');sig('pause',{source})}
function resume(){if(phase!=='paused')return;phase='playing';hud.clearOverlay();lineup();loop.resume();sig('phase',{phase})}
function hitboxes(){const list=[],add=(b,id,kind)=>{if(!b.getClientRects().length||b.checkVisibility?.()===false)return;const r=b.getBoundingClientRect();list.push({id,kind,x:r.x,y:r.y,w:r.width,h:r.height,visible:true})}
 slots.forEach(({b},i)=>add(b,'cell-'+i,'cell'));for(const b of [...ctrl.children,...board.querySelectorAll('button')])add(b,b.id||b.textContent,'action');return list}
const board=make('dialog','ranks',app);make('h2','',board,'茶话会 · 正式榜');const content=make('div','',board);const close=make('button','',board,'收起');close.onclick=()=>board.close()
async function leaderboard(){if(!board.open)board.showModal();const g=generation;content.textContent='读取正式榜单…'
 try{const r=await sdkGame.leaderboard({scope:'school',limit:12});if(g!==generation||!board.open)return;if(!r?.success)throw Error(r?.message||'正式榜暂不可用')
  content.replaceChildren();if(!r.entries?.length)content.textContent='尚无正式记录';else for(const e of r.entries)make('p','',content,(e.display_name||'湖工学子')+' · '+(Number(e.score)||0))
 }catch(err){if(g!==generation||!board.open)return;content.innerHTML = '<div class="leaderboard-error"></div>';const errorBox=content.firstChild;errorBox.textContent=err?.message||'正式榜暂不可用'}}
function host(type,extra={}){let o=q.get('host_origin');if(parent===window||!o)return;try{const u=new URL(o);if(u.origin!==o||!/^https?:$/.test(u.protocol))return}catch{return}
 parent.postMessage({type,protocol_version:1,game_id:MODULE_ID,module_id: MODULE_ID,...extra},o)}
function syncViewport(){const h=Math.round(visualViewport?.height||innerHeight);document.documentElement.style.setProperty('--module-vh',h+'px');host('mini-hbut:module-size',{moduleId:MODULE_ID,height:h})}
window.addEventListener('resize',syncViewport);window.addEventListener('orientationchange',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);syncViewport()
app.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause(e.detail.source);if(a==='resume')resume();if(a==='restart')begin();if(a==='leaderboard')void leaderboard()
 if(a==='exit'){if(parent!==window&&q.has('host_origin'))host('mini-hbut:game-sdk:exit',{request_id:crypto.randomUUID?.()||('exit-'+Date.now())});else returnMenu()}})
prev.onclick=()=>{selectedLevel=(selectedLevel+23)%24;lineup()};next.onclick=()=>{selectedLevel=(selectedLevel+1)%24;lineup()};primary.onclick=()=>begin(seed);modeButton.onclick=()=>{endless=!endless;lineup()}
hint.onclick=getHint;mute.onclick=()=>{muted=!muted;audio.setMuted(muted);mute.textContent=muted?'静':'声';mute.setAttribute('aria-pressed',String(muted))}
dbg=installDebug({gameId:MODULE_ID,version:'arcade.1',getState:()=>({phase,seed,score:state.score,level:state.level,combo:state.chain,turn:state.movesLeft,moves:state.moves,timeLeft:Math.max(0,t.hintMs-idle)/1000,elapsedMs:Math.round(elapsed),busy:busy>0,orders:state.ordersCleared,orderMade:state.orderMade,endless,invalid:warning.length>0,shuffle:state.shuffles,specials:state.specials}),
 getHitboxes:hitboxes,getTuning:()=>({...t}),setTuning:(k,v)=>tune(t,k,v),restart:o=>begin(o.seed),command:(op,p)=>{if(op==='swap')activeSwap(p.a,p.b);else if(op==='hint')getHint();else if(op==='pause')pause('debug');else if(op==='resume')resume();else throw Error('未知动作')}},{loop})
lineup();addEventListener('pagehide',()=>{generation++;loop.destroy();hud.destroy();stage.destroy();audio.destroy();dbg.destroy();sdkGame.dispose?.()},{once:true})
