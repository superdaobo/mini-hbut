import {byId,games,sections,apiBase} from './catalog.js'
import {createCookieSession,fetchRealBoard,mountSameOriginGame} from './cookie-session.js'
import {createLoginFlow} from './login-flow.js'
import {afterLobbyPaint,shouldMountWebGLGlass} from './glass-support.js'
const $=i=>document.getElementById(i),node=(tag,cl,t)=>{const e=document.createElement(tag);if(cl)e.className=cl;if(t!==undefined)e.textContent=t;return e}
const num=v=>Number.isSafeInteger(v)&&v>=0?String(v):'—',apply=(id,v)=>{$(id).textContent=v}
const scopeLabels={school:'全校',class:'班级',class_total:'班级总分'},signedOut='扫码登录'
const messages={INVALID_LOGIN_TICKET:'票据失效',WEB_SESSION_EXPIRED:'登录已过期',MANIFEST_UNAVAILABLE:'版本未发布',GAME_UNAVAILABLE:'暂未开放',SCORE_BOARD_UNAVAILABLE:'暂未开放',SERVICE_UNAVAILABLE:'服务繁忙'}
const reason=e=>e?.status===429?'查看次数较多，请稍后刷新':messages[e?.code||e?.message]||'加载失败'
function getRoute(){const m=/^#\/play\/([a-z0-9_]+)$/.exec(location.hash);return m&&byId.has(m[1])?m[1]:''}
// Liquid glass kit (same origin /glass/glass-kit.js shipped with BFF; graceful CSS fallback).
let glassPromise=null
function loadGlass(){
 if(glassPromise)return glassPromise
 glassPromise=new Promise(resolve=>{
  if(window.MiniHbutGlass)return resolve(window.MiniHbutGlass)
  const s=document.createElement('script');s.src=new URL('../glass/glass-kit.js',import.meta.url);s.async=true
  s.onload=()=>resolve(window.MiniHbutGlass||null);s.onerror=()=>resolve(null)
  document.head.append(s)
  setTimeout(()=>resolve(window.MiniHbutGlass||null),3500)
 })
 return glassPromise
}
let layersReady
function enhanceGlass(withSweep){
 // 先绘制可点击的大厅。玻璃层只增强原按钮，加载失败时不影响事件和布局。
 const mount=async()=>{
  const kit=await loadGlass()
  // 快速进入游戏时只缓存已加载的脚本，回到大厅再编译图层，避免卡住游戏首帧。
  if(!kit||!$('pg-auth-gate').hidden||$('lobby').hidden)return
  if(document.visibilityState!=='visible'){
   document.addEventListener('visibilitychange',()=>enhanceGlass(false),{once:true})
   return
  }
  if(layersReady===undefined){
   layersReady=shouldMountWebGLGlass()
   if(layersReady){
    for(const id of ['login','featured','game-back']){
     try{kit.attachButton($(id),{material:'clear',surface:'liquid',pull:false})}catch{}
    }
    document.documentElement.dataset.glassAttached='1'
   }
   else document.documentElement.dataset.glassAttached='css'
  }
  if(!withSweep||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
  if(!layersReady){$('lobby').classList.add('glass-sheen');return}
  try{kit.sweep?.({from:'center',colors:['#bff5d8','#67d5a0','#74c2ff','#f6de8a','#e8b88a']})}catch{}
 }
 afterLobbyPaint(mount)
}

export async function boot(){
 if(document.readyState==='loading')await new Promise(ok=>document.addEventListener('DOMContentLoaded',ok,{once:true}))
 const inMiniContainer=new URLSearchParams(location.search).get('container')==='miniapp'||/MiniHBUT-AppCenter\//.test(navigator.userAgent||'')
 if(inMiniContainer)document.documentElement.dataset.miniappContainer='1'
 try{document.documentElement.dataset.theme=localStorage.getItem('mhbut_theme')||'light'}catch{document.documentElement.dataset.theme='light'}
 const isSameOriginHost=location.origin==='https://playground.xn--vhq74jc2fzpchter27a.com'
 if(!isSameOriginHost&&!['127.0.0.1','localhost'].includes(location.hostname))throw Error('Invalid environment')
 const cameFromCallback=location.pathname==='/auth/callback'||new URLSearchParams(location.search).has('code')
 let gateTimer
 const gate=$('pg-auth-gate')
 const setGate=(title,sub)=>{if(!gate)return;clearTimeout(gateTimer);gate.hidden=false;gate.classList.remove('leaving');apply('pg-gate-title',title);apply('pg-gate-sub',sub||'')}
 const hideGate=(withSweep=false)=>{
  if(!gate||gate.hidden)return
  gate.classList.add('leaving')
  clearTimeout(gateTimer)
  gateTimer=setTimeout(()=>{gate.hidden=true;enhanceGlass(withSweep)},450)
 }
 let filter='全部',scope='school',selection='hbut_stack',catalog=null,best=new Map(),active=null,rankSeq=0,loadSeq=0,routeSeq=0,requester=null,fallbackTimer=null
 const seenBoards=new Map()
 const session=createCookieSession(()=>flow.expire())
 // 仅使用本次顶层响应给出的已核验目录。历史恢复、手动登录、过期与重新刷新始终向服务端查询。
 const bootIds=document.body.dataset.lobbyGames?.split(',')
 delete document.body.dataset.lobbyGames
 let initial=bootIds?.length && bootIds.every(id=>byId.has(id)) &&
   location.pathname==='/' && !cameFromCallback && (!location.hash || getRoute()) &&
   document.visibilityState==='visible' && performance.now()<5000
   ? {authenticated:true,games:bootIds.map(id=>({id}))} : null
 const checkSession=signal=>{
  const verified=initial
  initial=null
  return verified && !signal.aborted ? Promise.resolve(verified) : session.fetchSession(signal)
 }
 const ctx=()=>session.live(),fresh=g=>ctx()&&session.epoch()===g
 function clearPlayer(){routeSeq++;clearTimeout(fallbackTimer);if(active){clearTimeout(active.timer);active.ctrl.abort();active.embed?.close();active.bridge?.close();active.frame?.remove();active=null}if($('back-dialog').open)$('back-dialog').close();$('slot').replaceChildren();$('player').hidden=true;$('lobby').hidden=false}
 function guest(message,reason){
  session.dispose()
  loadSeq++;rankSeq++;clearPlayer();catalog=null;best=new Map();seenBoards.clear();$('ranking').replaceChildren();apply('rank-status',signedOut);apply('coin','—');apply('level','—');apply('xp','—');apply('tasks','—');apply('tasknote','—')
  $('login').hidden=false;$('login').disabled=reason==='leaving';$('logout').hidden=true
  apply('login-label',reason==='unconfirmed'?'重试退出':['network','service','timeout'].includes(reason)?'重试':'登录')
  apply('notice',message)
  paintCards()
  hideGate()
 }
 function paintFilters(){const bar=$('filters');bar.replaceChildren(...sections.map(k=>{const b=node('button','',k);b.type='button';b.setAttribute('aria-pressed',String(k===filter));b.onclick=()=>{filter=k;paintFilters();paintCards()};return b}))}
 function paintCards(){const mount=$('cards');mount.replaceChildren(...games.filter(g=>filter==='全部'||g.section===filter).map(g=>{
  const b=node('button','card');b.type='button';b.dataset.game=g.id;b.setAttribute('aria-label',g.name+'，'+g.section)
  const art=node('span','artbox'),im=node('img');im.src=new URL('./art/'+g.art+'.svg',import.meta.url);im.alt='';im.width=320;im.height=152;im.loading='lazy';art.append(im,node('small','serial','CASE / '+g.serial))
  const copy=node('span','card-body');let info
  if(g.id==='hbut_gomoku')info='好友同屏';else if(!ctx())info='登录看最佳';else if(catalog&&!catalog.has(g.id))info='未开放';else if(best.has(g.id))info=best.get(g.id);else info=g.id===selection?'读取中':'开始游戏'
  copy.append(node('small','card-tag',g.label),node('strong','card-title',g.name),node('span','card-copy',g.copy),node('small','best',info));b.append(art,copy);b.onclick=()=>choose(g.id,b);return b}))}
 function paintScopes(){const bar=$('scopes');bar.replaceChildren(...Object.entries(scopeLabels).map(([k,n])=>{const b=node('button','',n);b.type='button';b.dataset.scope=k;b.setAttribute('aria-pressed',String(k===scope));b.onclick=()=>{scope=k;paintScopes();void rank()};return b}))}
 function choose(id,source){if(!byId.has(id))return;if(!ctx()){apply('notice',signedOut);$('login').focus({preventScroll:false});return}if(!catalog){apply('notice','正在加载游戏目录…');return}if(!catalog.has(id)){apply('notice','官方目录暂未开放这款游戏。');return}
 requester=source;history.pushState({arcade:id},'',location.pathname+location.search+'#/play/'+id);void mount(id)}
 async function fetchBoard(id,applied,g){const key=id+':'+applied;if(seenBoards.has(key))return seenBoards.get(key)
 const work=fetchRealBoard(id,applied).then(data=>{if(!fresh(g))throw Error('STALE_SESSION');return data})
 seenBoards.set(key,work);try{return await work}catch(e){if(seenBoards.get(key)===work)seenBoards.delete(key);throw e}}
 function bestText(data){const mine=data?.player||data?.entries?.find(e=>e.is_self===true);return mine&&Number.isSafeInteger(mine.score)?'最佳 '+mine.score:'暂无最佳'}
 function showBest(id,value){
  best.set(id,value)
  const label=$('cards').querySelector('[data-game="'+id+'"] .best')
  if(label)label.textContent=value
 }
 // 首屏只请求选中的榜单。停留后再逐项补齐，避免每次开窗同时冲击所有游戏。
 async function warmBests(g,seq){
  const valid=()=>fresh(g)&&seq===loadSeq&&!active&&document.visibilityState==='visible'
  const queue=[...catalog.values()].filter(a=>a.id!=='hbut_gomoku'&&a.id!==selection)
  for(const [i,a] of queue.entries()){
   await new Promise(resolve=>setTimeout(resolve,i===0?5000:1500))
   if(!valid())return
   if(best.has(a.id))continue
   let value
   try{value=a.score_board==='unavailable'?'未开放':bestText(await fetchBoard(a.id,'school',g))}
   catch(e){if(e?.status===429)return;value='暂不可用'}
   if(!valid())return
   showBest(a.id,value)
  }
 }
 async function rank(){const turn=++rankSeq,g=session.epoch(),id=selection,applied=scope;const list=$('ranking');list.replaceChildren()
 if(!ctx()){apply('rank-status','扫码登录');return}
 if(!catalog?.has(id)){apply('rank-status','未开放');return}
 apply('rank-status','读取中');try{const d=await fetchBoard(id,applied,g);if(!fresh(g)||turn!==rankSeq)return
 const rows=d.entries||d.leaderboard||(d.board==='verified'?null:d.items);if(!Array.isArray(rows))throw Error('BAD_BOARD')
 if(applied==='school')showBest(id,bestText(d))
 apply('rank-status',scopeLabels[applied]+(rows.length?'':' · 暂无记录'))
 list.replaceChildren(...rows.slice(0,20).map((r,i)=>{const n=Number.isSafeInteger(r.rank)?r.rank:i+1,me=r.is_self===true&&applied!=='class_total',li=node('li',me?'me':'')
 li.append(node('b','medal'+(n<=3?' m'+n:''),String(n)),node('span','',String(applied==='class_total'?(r.class_name||r.player_name||r.display_name||'未公开班级'):(r.player_name||r.display_name||'湖工同学'))+(me?' · 我':'')),node('b','',num(applied==='class_total'?(r.total_score??r.score):r.score)));return li}))
 }catch(e){if(fresh(g)&&turn===rankSeq){apply('rank-status',reason(e));if(applied==='school')showBest(id,'暂不可用')}}}
 async function refresh(verifiedCatalog){if(!ctx()){apply('notice',signedOut);return}const g=session.epoch(),seq=++loadSeq;rankSeq++;seenBoards.clear()
  const current=()=>fresh(g)&&seq===loadSeq
  // 目录决定哪些游戏可玩，个人资料和排行各自到达后再更新。
  const cat=verifiedCatalog ?? await session.api('/catalog').then(r=>r.data,()=>null)
  if(!current())return
  catalog=new Map()
  if(Array.isArray(cat?.games))for(const a of cat.games)if(byId.has(a?.id))catalog.set(a.id,a)
  apply('notice',Array.isArray(cat?.games)?'':'游戏目录加载失败，请刷新重试')
  paintCards()
  const wanted=getRoute();if(wanted&&!active&&catalog.has(wanted))void mount(wanted)
  async function update(path,render){
   const data=await session.api(path).then(r=>r.data,()=>null)
   if(!current())return
   if(!data&&Array.isArray(cat?.games))apply('notice','部分加载失败')
   render(data)
  }
  void update('/me/wallet',data=>{
   const w=data?.wallet||data?.data?.wallet||data
   apply('coin',num(w?.coin_balance));apply('level',num(w?.level));apply('xp',w?'经验 '+num(w.xp_total):'—')
  })
  void update('/me/daily-tasks',data=>{
   const t=data?.daily_tasks||data?.data?.daily_tasks||data,rows=Array.isArray(t?.tasks)?t.tasks:null
   apply('tasks',rows?rows.filter(x=>x.completed===true).length+'/'+rows.length:'—');apply('tasknote',rows?(rows.find(x=>x.completed!==true)?.title||'已完成'):'—')
  })
  void rank();void warmBests(g,seq)
 }
 function leave(){clearPlayer();history.replaceState(null,'',location.pathname+location.search);requester?.focus({preventScroll:true});requester=null;if(ctx())void refresh();if(layersReady===undefined)enhanceGlass(false)}
 function askBack(){if(!active){leave();return}active.bridge?.back();clearTimeout(fallbackTimer);const a=active;fallbackTimer=setTimeout(()=>{
 if(active!==a)return;let acknowledged=false;try{acknowledged=!!a.frame?.contentDocument?.querySelector('[data-pg-overlay="pause"]')}catch{}
 if(!acknowledged&&!$('back-dialog').open)$('back-dialog').showModal()},150)}
 async function mount(id){if(!ctx()||!catalog?.has(id))return;clearPlayer();const g=session.epoch(),epoch=++routeSeq,ctrl=new AbortController(),a={id,ctrl,frame:null,bridge:null,timer:null};active=a
 const good=()=>active===a&&epoch===routeSeq&&fresh(g);$('lobby').hidden=true;$('player').hidden=false;apply('game-name',byId.get(id).name);apply('game-state','核对中');$('game-back').focus({preventScroll:true})
 try{if(!good())return
 const frame=document.createElement('iframe'),duel=id==='hbut_gomoku';a.frame=frame;frame.title=byId.get(id).name;frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin')
 const params=new URLSearchParams({game_id:id,identity_mode:'host',host_transport:'parent_rpc_v1',host_origin:location.origin,gp_api:location.origin+apiBase,from:'app-center',runtime:'web',app_version:'1.5.0',theme:document.documentElement.dataset.theme})
 function state(which){if(!good())return;if(which==='verified'){clearTimeout(a.timer);frame.classList.remove('loading-frame');apply('game-state',duel?'好友同屏':'正式游玩')}
 else{clearTimeout(a.timer);a.bridge?.close();ctrl.abort();frame.remove();apply('game-state',which==='CLASSIC_PROJECTION_UNCONFIRMED'?'暂未开放':'会话失败')}}
 a.bridge={handle:async()=>false,back(){return false},close(){}}
 a.embed=mountSameOriginGame({id,frame,getSession:()=>session,signal:ctrl.signal,onLeave:()=>{if(good())leave()},onReady:(mode)=>{if(good())state(mode==='verified'?'verified':'ready')}})
 frame.classList.toggle('loading-frame',!duel);$('slot').append(frame)
 if(duel)apply('game-state','好友同屏')
 else{apply('game-state','准备中');a.timer=setTimeout(()=>{if(good()){clearTimeout(a.timer);frame.classList.remove('loading-frame');apply('game-state','正式游玩')}},9000)}
 }catch(e){if(good())apply('game-state',reason(e))}}
 function activity(e){if(e.isTrusted&&document.visibilityState==='visible'&&ctx())void session.interact()}
 window.addEventListener('message',e=>{if(active?.bridge)void active.bridge.handle(e)})
 window.addEventListener('hashchange',()=>{const id=getRoute();if(active&&id!==active.id){history.pushState({arcade:active.id},'',location.pathname+location.search+'#/play/'+active.id);askBack()}else if(!active&&id&&ctx())void mount(id)})
 for(const n of ['pointerdown','keydown'])window.addEventListener(n,activity,{capture:true})
 const flow=createLoginFlow({
  mini:session.isMiniContainer(),getSession:checkSession,login:session.login,logout:session.logout,
  pending(title,detail){$('pg-cancel').hidden=false;setGate(title,detail)},guest,
  ready(state){
   session.activate(state)
   $('login').hidden=true;$('logout').hidden=false;$('pg-cancel').hidden=true
   apply('notice','正在加载游戏目录…')
   if(state.games){
    clearTimeout(gateTimer);gate.hidden=true
    // 反复进入时先使用现成的 CSS 按钮。首轮点击期间不创建 GPU 图层。
    const epoch=session.epoch()
    gateTimer=setTimeout(()=>{if(fresh(epoch)&&!active)enhanceGlass(false)},3500)
   }else{
    setGate('已登录','')
    hideGate(cameFromCallback||sweepWaveOnColdStart())
   }
   void refresh(state.games ? {games:state.games} : undefined)
  }
 })
 document.querySelector('.brand').addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();window.scrollTo({top:0,behavior:'auto'})})
 $('pg-cancel').onclick=flow.cancel
 $('login').onclick=flow.signIn
 $('logout').onclick=flow.signOut
 $('refresh').onclick=()=>ctx()?refresh():$('login').focus()
 $('theme').onclick=()=>{const next=document.documentElement.dataset.theme==='light'?'dark':'light';document.documentElement.dataset.theme=next;try{localStorage.setItem('mhbut_theme',next)}catch{}}
 $('featured').onclick=()=>choose('hbut_campus_dash',$('featured'));$('game-back').onclick=askBack;$('stay').onclick=()=>$('back-dialog').close();$('leave').onclick=leave
 for(const game of games.filter(v=>v.id!=='hbut_gomoku')){const opt=node('option','',game.name);opt.value=game.id;$('rank-game').append(opt)}$('rank-game').value=selection;$('rank-game').onchange=()=>{selection=$('rank-game').value;void rank()}
 const started=flow.start()
 initial=null
 paintFilters();paintScopes();paintCards()
 await started
}
function sweepWaveOnColdStart(){
 try{return !sessionStorage.getItem('mhbut_swept')&&Boolean((sessionStorage.setItem('mhbut_swept','1'),true))}catch{return false}
}
boot().catch(()=>{const e=document.getElementById('pg-auth-gate');if(e)e.hidden=true;const n=document.getElementById('notice');if(n)n.textContent='点击登录进入游乐场'})
