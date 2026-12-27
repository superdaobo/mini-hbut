import {BFF_ORIGIN,PUBLISHERS} from './config.mjs'
import {byId,games,isNew,sections,apiBase} from './catalog.mjs'
import {createSession} from './session.mjs'
import {createMountBridge} from './bridge.mjs'
import {resolveEntry} from './manifest.mjs'
const $=i=>document.getElementById(i),node=(tag,cl,t)=>{const e=document.createElement(tag);if(cl)e.className=cl;if(t!==undefined)e.textContent=t;return e}
const num=v=>Number.isSafeInteger(v)&&v>=0?String(v):'—',apply=(id,v)=>{$(id).textContent=v}
const scopeLabels={school:'全校',class:'班级',class_total:'班级总分'},signedOut='通过 Mini-HBUT 扫码或批准后，可开始游戏和查看自己的记录。'
const messages={INVALID_LOGIN_TICKET:'这枚一次性票据已失效，请重新扫码批准。',WEB_SESSION_EXPIRED:'授权已过期，请重新扫码。',MANIFEST_UNAVAILABLE:'这个版本尚未通过官网发布清单的校验，暂不能打开。',GAME_UNAVAILABLE:'官方清单未开放这个游戏，未启动。',SCORE_BOARD_UNAVAILABLE:'本游戏的官方成绩榜暂未开放，不以经验榜替代。',SERVICE_UNAVAILABLE:'服务暂不可用，请稍后重试。'}
const reason=e=>messages[e?.code||e?.message]||'暂时无法读取，请稍后刷新。'
function getRoute(){const m=/^#\/play\/([a-z0-9_]+)$/.exec(location.hash);return m&&byId.has(m[1])?m[1]:''}
export async function boot(ticket,hadCallback){
 if(document.readyState==='loading')await new Promise(ok=>document.addEventListener('DOMContentLoaded',ok,{once:true}));const link=document.createElement('link');link.rel='stylesheet';link.href='./style.css';document.head.append(link)
 document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'
 const bff=new URL(BFF_ORIGIN);if(bff.origin!==BFF_ORIGIN||!(bff.protocol==='https:'||['127.0.0.1','localhost','[::1]'].includes(bff.hostname)&&location.hostname===bff.hostname))throw Error('Invalid environment')
 let filter='全部',scope='school',selection='hbut_stack',catalog=null,best=new Map(),active=null,rankSeq=0,loadSeq=0,routeSeq=0,requester=null,fallbackTimer=null
 const floors=new Map(),seenBoards=new Map()
 const session=createSession({origin:bff.origin,onChange:changed})
 const ctx=()=>session.live(),fresh=g=>ctx()&&session.epoch()===g
 function clearPlayer(){routeSeq++;clearTimeout(fallbackTimer);if(active){clearTimeout(active.timer);active.ctrl.abort();active.bridge?.close();active.frame?.remove();active=null}if($('back-dialog').open)$('back-dialog').close();$('slot').replaceChildren();$('player').hidden=true;$('lobby').hidden=false}
 function changed(kind){
  if(kind==='ready'){apply('notice','已获得 Mini-HBUT 批准，正在读取官方资料。');$('login').hidden=true;$('logout').hidden=false;return}
  if(kind==='logout-unconfirmed'){if(!ctx())apply('notice','已退出本页；服务端未确认注销，请在 Mini-HBUT 检查授权。');return}
  loadSeq++;rankSeq++;clearPlayer();catalog=null;best=new Map();seenBoards.clear();$('ranking').replaceChildren();apply('rank-status','尚未读取官方成绩。');apply('coin','—');apply('level','—');apply('xp','经验未读取');apply('tasks','—');apply('tasknote','需批准后读取')
  $('login').hidden=false;$('logout').hidden=true;apply('notice',kind==='expired'?messages.WEB_SESSION_EXPIRED:kind==='logout'?'已退出。'+signedOut:signedOut)
  if(kind!=='reset'&&getRoute())history.replaceState(null,'',location.pathname+location.search);paintCards()
 }
 function paintFilters(){const bar=$('filters');bar.replaceChildren(...sections.map(k=>{const b=node('button','',k);b.type='button';b.setAttribute('aria-pressed',String(k===filter));b.onclick=()=>{filter=k;paintFilters();paintCards()};return b}))}
 function paintCards(){const mount=$('cards');mount.replaceChildren(...games.filter(g=>filter==='全部'||g.section===filter).map(g=>{
  const b=node('button','card');b.type='button';b.dataset.game=g.id;b.setAttribute('aria-label',g.name+'，'+g.section)
  const art=node('span','artbox'),im=node('img');im.src='./art/'+g.art+'.svg';im.alt='';im.width=320;im.height=152;im.loading='lazy';art.append(im,node('small','serial','CASE / '+g.serial))
  const copy=node('span','card-body');let info
  if(g.id==='hbut_gomoku')info='好友同屏 · 不计个人分';else if(!ctx())info='我的最佳：登录后查看';else if(catalog&&!catalog.has(g.id))info='本期未开放';else if(best.has(g.id))info=best.get(g.id);else info=isNew(g.id)?'我的最佳：等待官方成绩榜':'我的最佳：正在读取'
  copy.append(node('small','card-tag',g.label),node('strong','card-title',g.name),node('span','card-copy',g.copy),node('small','best',info));b.append(art,copy);b.onclick=()=>choose(g.id,b);return b}))}
 function paintScopes(){const bar=$('scopes');bar.replaceChildren(...Object.entries(scopeLabels).map(([k,n])=>{const b=node('button','',n);b.type='button';b.dataset.scope=k;b.setAttribute('aria-pressed',String(k===scope));b.onclick=()=>{scope=k;paintScopes();void rank()};return b}))}
 function choose(id,source){if(!byId.has(id))return;if(!ctx()){apply('notice',signedOut);$('login').focus({preventScroll:false});return}if(!catalog?.has(id)){apply('notice','官方目录暂未开放这款游戏。');return}
 requester=source;history.pushState({arcade:id},'',location.pathname+location.search+'#/play/'+id);void mount(id)}
 async function fetchBoard(id,applied,g){const key=id+':'+applied;if(seenBoards.has(key))return seenBoards.get(key)
 const work=session.api('/leaderboards?'+new URLSearchParams({game_id:id,board:isNew(id)?'verified':'classic',scope:applied,limit:'20'})).then(r=>{if(!fresh(g))throw Error('STALE_SESSION');return r.data})
 seenBoards.set(key,work);try{return await work}catch(e){if(seenBoards.get(key)===work)seenBoards.delete(key);throw e}}
 function bestText(data){const mine=data?.player||data?.entries?.find(e=>e.is_self===true);return mine&&Number.isSafeInteger(mine.score)?'我的最佳：'+mine.score+' 分':'我的最佳：官方尚无个人记录'}
 async function warmBests(g,seq){const queue=[...catalog.values()].filter(a=>a.id!=='hbut_gomoku');async function worker(){
 while(queue.length&&fresh(g)&&seq===loadSeq){const a=queue.shift();let v;try{v=a.score_board==='unavailable'?'我的最佳：本游戏成绩榜未开放':bestText(await fetchBoard(a.id,'school',g))}catch{v='我的最佳：暂不可用'}
 if(!fresh(g)||seq!==loadSeq)return;best.set(a.id,v);const e=$('cards').querySelector('[data-game="'+a.id+'"] .best');if(e)e.textContent=v}}
 await Promise.all([worker(),worker()])}
 async function rank(){const turn=++rankSeq,g=session.epoch(),id=selection,applied=scope;const list=$('ranking');list.replaceChildren()
 if(!ctx()){apply('rank-status','扫码登录后读取官方成绩。');return}
 if(!catalog?.has(id)){apply('rank-status','官方暂未开放这款游戏。');return}
 if(isNew(id)&&catalog.get(id).score_board==='unavailable'){apply('rank-status',messages.SCORE_BOARD_UNAVAILABLE);return}
 apply('rank-status','正在读取官方成绩…');try{const d=await fetchBoard(id,applied,g);if(!fresh(g)||turn!==rankSeq)return
 const rows=d.entries||d.leaderboard;if(!Array.isArray(rows))throw Error('BAD_BOARD')
 apply('rank-status',rows.length?scopeLabels[applied]+' · 官方成绩':scopeLabels[applied]+'：暂无已确认记录。')
 list.replaceChildren(...rows.slice(0,20).map((r,i)=>{const n=Number.isSafeInteger(r.rank)?r.rank:i+1,me=r.is_self===true&&applied!=='class_total',li=node('li',me?'me':'')
 li.append(node('b','medal'+(n<=3?' m'+n:''),String(n)),node('span','',String(applied==='class_total'?(r.class_name||'未公开班级'):(r.player_name||r.display_name||'湖工同学'))+(me?' · 我':'')),node('b','',num(applied==='class_total'?(r.total_score??r.score):r.score)));return li}))
 }catch(e){if(fresh(g)&&turn===rankSeq)apply('rank-status',reason(e))}}
 async function refresh(){if(!ctx()){apply('notice',signedOut);return}const g=session.epoch(),seq=++loadSeq;rankSeq++;seenBoards.clear()
 const all=await Promise.allSettled(['/catalog','/me/wallet','/me/daily-tasks'].map(p=>session.api(p)));if(!fresh(g)||seq!==loadSeq)return
 const vals=all.map(x=>x.status==='fulfilled'?x.value.data:null),[cat,wa,ta]=vals
 catalog=new Map();if(Array.isArray(cat?.games)){for(const a of cat.games)if(byId.has(a.id))catalog.set(a.id,a)}
 const w=wa?.wallet||wa?.data?.wallet||wa,t=ta?.daily_tasks||ta?.data?.daily_tasks||ta,rows=Array.isArray(t?.tasks)?t.tasks:null
 apply('coin',num(w?.coin_balance));apply('level',num(w?.level));apply('xp',w?'经验 '+num(w.xp_total):'余额未能读取')
 apply('tasks',rows?rows.filter(x=>x.completed===true).length+'/'+rows.length:'—');apply('tasknote',rows?(rows.find(x=>x.completed!==true)?.title||'今日已全部完成'):'任务暂不可用')
 apply('notice',all.every(x=>x.status==='fulfilled')?'已批准 · 钱包与排行榜来自游戏服务。':'部分资料暂时不可用，可点“刷新资料”重试。');paintCards();void rank();void warmBests(g,seq)
 const wanted=getRoute();if(wanted&&!active&&catalog.has(wanted))void mount(wanted)
 }
 function leave(){clearPlayer();history.replaceState(null,'',location.pathname+location.search);requester?.focus({preventScroll:true});requester=null;if(ctx())void refresh()}
 function askBack(){if(!active){leave();return}active.bridge?.back();clearTimeout(fallbackTimer);const a=active;fallbackTimer=setTimeout(()=>{
 if(active!==a)return;let acknowledged=false;try{acknowledged=!!a.frame?.contentDocument?.querySelector('[data-pg-overlay="pause"]')}catch{}
 if(!acknowledged&&!$('back-dialog').open)$('back-dialog').showModal()},150)}
 async function mount(id){if(!ctx()||!catalog?.has(id))return;clearPlayer();const g=session.epoch(),epoch=++routeSeq,ctrl=new AbortController(),a={id,ctrl,frame:null,bridge:null,timer:null};active=a
 const good=()=>active===a&&epoch===routeSeq&&fresh(g);$('lobby').hidden=true;$('player').hidden=false;apply('game-name',byId.get(id).name);apply('game-state','正在核对官方发布清单…');$('game-back').focus({preventScroll:true})
 try{const info=await resolveEntry(id,catalog.get(id).cdn_entry,{origin:location.origin,keys:PUBLISHERS,signal:ctrl.signal,floors});if(!good())return
 const frame=document.createElement('iframe'),duel=id==='hbut_gomoku';a.frame=frame;frame.title=byId.get(id).name;frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin')
 const params=new URLSearchParams({game_id:id,identity_mode:'host',host_transport:'parent_rpc_v1',host_origin:location.origin,gp_api:location.origin+apiBase,from:'app-center',runtime:'web',app_version:'1.5.0',theme:document.documentElement.dataset.theme})
 function state(which){if(!good())return;if(which==='verified'){clearTimeout(a.timer);frame.classList.remove('loading-frame');apply('game-state','正式游玩 · 结算以服务器回执为准')}
 else{clearTimeout(a.timer);a.bridge?.close();ctrl.abort();frame.remove();apply('game-state',which==='CLASSIC_PROJECTION_UNCONFIRMED'?'这款新游戏暂未开放正式局：服务器尚未确认新旧成绩榜已隔离。':'未能建立正式会话，未开放计分。请返回大厅重试。')}}
 a.bridge=createMountBridge({id,frame,origin:location.origin,session,generation:g,active:good,authority:catalog.get(id),navigate:leave,status:state})
 frame.addEventListener('load',()=>{if(!good())return;try{const doc=frame.contentDocument;if(doc&&(id==='hbut_2048'||id==='hecheng_hugongda')){const css=doc.createElement('link');css.rel='stylesheet';css.href=location.origin+'/playground/legacy-controls.css';doc.head.append(css)}for(const name of ['pointerdown','keydown'])frame.contentDocument?.addEventListener(name,activity,{capture:true,signal:ctrl.signal})}catch{}})
 frame.src=info.entry+'?'+params;frame.classList.toggle('loading-frame',!duel);$('slot').append(frame)
 if(duel)apply('game-state','本地人机 / 好友同屏 · 不计分，不发币')
 else{apply('game-state','已验签 · 正在建立游戏会话…');a.timer=setTimeout(()=>state('unavailable'),18000)}
 }catch(e){if(good())apply('game-state',reason(e))}}
 function activity(e){if(e.isTrusted&&document.visibilityState==='visible'&&ctx())void session.interact()}
 window.addEventListener('message',e=>{if(active?.bridge)void active.bridge.handle(e)})
 window.addEventListener('hashchange',()=>{const id=getRoute();if(active&&id!==active.id){history.pushState({arcade:active.id},'',location.pathname+location.search+'#/play/'+active.id);askBack()}else if(!active&&id&&ctx())void mount(id)})
 for(const n of ['pointerdown','keydown'])window.addEventListener(n,activity,{capture:true})
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!ctx())void session.interact()})
 document.querySelector('.brand').addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();window.scrollTo({top:0,behavior:'auto'})})
 $('login').onclick=()=>{const u=new URL('/auth/start',bff);u.searchParams.set('return_to',location.origin+'/playground/');location.assign(u.href)}
 $('logout').onclick=()=>void session.logout();$('refresh').onclick=()=>void refresh();$('theme').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='light'?'dark':'light'}
 $('featured').onclick=()=>choose('hbut_campus_dash',$('featured'));$('game-back').onclick=askBack;$('stay').onclick=()=>$('back-dialog').close();$('leave').onclick=leave
 for(const game of games.filter(v=>v.id!=='hbut_gomoku')){const opt=node('option','',game.name);opt.value=game.id;$('rank-game').append(opt)}$('rank-game').value=selection;$('rank-game').onchange=()=>{selection=$('rank-game').value;void rank()}
 paintFilters();paintScopes();paintCards();apply('notice',signedOut)
 if(hadCallback){try{await session.exchange(ticket);ticket='';await refresh()}catch(e){ticket='';apply('notice',reason(e))}}
 else if(getRoute())apply('notice','分享链接不包含授权。'+signedOut)
 window.addEventListener('pagehide',e=>{clearPlayer();session.dispose();if(e.persisted)apply('notice','页面已离开；返回后需重新批准。')},{once:true})
}
