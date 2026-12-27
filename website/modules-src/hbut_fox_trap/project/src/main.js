import './style.css'
import {MiniHBUTGame,createRegistryGameAdapter} from '../../../_sdk/src/index.js'
import manifest from '../../module.json' with {type:'json'}
import {createHUD,createSafeStage,createFixedLoop,createAudio,installDebug} from '../../../../playground-kit/index.js'
import {cells,size,center,edge,orient,xy,exits,dayKey,daySeed} from './game/hex.js'
import {fromLayout,canPlace,place,warned,teaClue,grade,TUNING,tune,TITLES} from './game/hunt.js'
import {puzzle} from './game/puzzles.js'
import foxArt from './assets/fox.svg?raw'
import scenery from './assets/courtyard.svg?url&no-inline'
const MODULE_ID = 'hbut_fox_trap'
const adapter=createRegistryGameAdapter(manifest.arcade_contract),sdk=MiniHBUTGame.create({gameId:MODULE_ID,adapter})
const app=document.querySelector('#app'),q=new URLSearchParams(location.search),audio=createAudio(),t={...TUNING},hud=createHUD(app,{gameName:'围住小狐'}),stage=createSafeStage(app,{width:310,height:337})
const S=stage.element,make=(k,cls,p,label)=>{const el=document.createElement(k);if(cls)el.className=cls;if(label!==undefined)el.textContent=label;p.append(el);return el}
const banner=make('div','banner',S),caption=make('small','',banner,'LAKE GARDEN  /  南湖茶阵'),title=make('strong','',banner),info=make('span','weather',banner)
const grid=make('div','garden',S);grid.setAttribute('role','group');grid.setAttribute('aria-label','完整六角蜂窝棋盘')
const NS='http://www.w3.org/2000/svg',tiles=[]
let phase='intro',mode='campaign',selected=0,seed=(q.has('seed')?Number(q.get('seed')):Math.floor(Math.random()*2147483647))>>>0,instance=null,game,spec,stageIndex=0,visual=center,anim=null,elapsed=0,idle=0,hintTarget=-1,focus=center,score=0,cleared=0,turns=0,day='',receipt='',canRetry=false,gen=0,run=null,dbg,muted=false,lastMood=''
for(let i=0;i<size;i++){const b=make('button','hex',grid);b.type='button';b.dataset.id=i
 const svg=document.createElementNS(NS,'svg'),u=document.createElementNS(NS,'use');svg.setAttribute('viewBox','0 0 64 64');svg.setAttribute('aria-hidden','true');svg.append(u);b.append(svg);b.onclick=()=>trap(i);tiles.push({b,u})}
const fox=make('div','fox',grid);fox.innerHTML=foxArt;fox.setAttribute('aria-hidden','true')
const note=make('p','note',S),ctrl=make('div','',app);ctrl.dataset.pgControls=''
note.setAttribute('aria-live','polite');
const btn=(id,txt)=>{const b=make('button','',ctrl,txt);b.type='button';b.id=id;return b}
const prev=btn('prev','‹'),startB=btn('start','入阵'),next=btn('next','›'),modes=btn('mode','切换玩法'),hint=btn('hint','看路'),sound=btn('sound','音效'),bank=btn('bank','收成绩')
prev.setAttribute('aria-label','上一阵');next.setAttribute('aria-label','下一阵')
const names={campaign:'茶歇闯关',endless:'无尽竞技',daily:'每日谜题'},modeKeys=Object.keys(names)
const signal=(k,d={})=>dbg?.emit(k,d)
function prep(idx){stageIndex=idx;spec=puzzle(mode==='endless'?(seed+cleared*101)>>>0:seed,idx);game=fromLayout(spec.layout,spec.stage);visual=game.fox;focus=center;hintTarget=idx<8&&mode==='campaign'?teaClue(game):-1;anim=null;lastMood=''}
function layout(i){return xy(cells[orient(i,spec.code)])}
function mood(){if(phase==='between'||game.status==='won'&&!anim)return'pout';if(anim?.motion==='think')return'think';if(anim?.smoke&&anim.motion==='hop')return'smoke';if(!anim&&game.status==='lost')return'smug'
 const e=exits(visual,game.wall);return e.available.length<=1||e.routes.length<=1?'panic':e.distance<=2?'smug':'idle'}
function draw(){
 grid.classList.toggle('smoke-warning',phase==='playing'&&warned(game)&&!anim);grid.style.setProperty('--cue-ms',t.cueMs+'ms');
 const intro=phase==='intro',e=exits(game.fox,game.wall),warn=warned(game),kinds=['open','pond','tea','fence'],labs={open:'可落竹篱',gate:'出口，可落竹篱',pond:'池塘',tea:'茶桌',fence:'竹篱',fox:'小狐'}
 title.textContent=intro?(mode==='daily'?'今日南湖谜阵':mode==='endless'?'无尽茶园':TITLES[selected]):TITLES[spec.stage]
 caption.textContent=(mode==='daily'?'DAILY PUZZLE':'LAKE GARDEN')+'  /  '+(mode==='daily'?(day||dayKey()):String((intro?selected:stageIndex)+1).padStart(2,'0')+' · 南湖茶阵')
 info.textContent=intro?names[mode]:warn?'烟雾预告 · 下手后两跳':'余 '+Math.max(0,game.limit-game.turn)+' 篱';info.classList.toggle('warn',warn)
 for(let i=0;i<size;i++){const {b,u}=tiles[i],pt=layout(i),di=orient(i,spec.code),[x,y]=cells[di];b.style.left=pt.x*100+'%';b.style.top=pt.y*100+'%';b.dataset.q=x;b.dataset.r=y
  const kind=game.wall[i]?kinds[game.wall[i]]:i===visual?'fox':edge(i)?'gate':'open'
  if(b.dataset.kind!==kind){b.dataset.kind=kind;if(['tea','pond','fence','gate'].includes(kind))u.setAttribute('href',scenery+'#'+kind);else u.removeAttribute('href')}
  b.setAttribute('aria-label',(x+4)+'列'+(y+4)+'行 '+labs[kind]);b.setAttribute('aria-disabled',String(!canPlace(game,i)||!!anim||phase!=='playing'));b.tabIndex=i===focus?0:-1;b.classList.toggle('hinted',hintTarget===i);b.classList.toggle('trail',phase==='playing'&&game.turn>0&&i===game.previous&&i!==visual&&!game.wall[i]);b.classList.toggle('smoke-gate',warn&&edge(i)&&e.fd[i]>0&&e.fd[i]<=2&&!game.wall[i])
 }
 const pt=layout(visual);fox.style.left=pt.x*100+'%';fox.style.top=pt.y*100+'%';const now=mood();if(lastMood!==now){fox.dataset.pose=now;lastMood=now}
 const left=game.limit-game.turn
 hud.update({phase,score,level:intro?names[mode]+' · 20 阵':names[mode]+' · 已围 '+cleared+' 阵',hint:intro?'堵住去茶门的所有路径，不用贴身围一圈':phase==='between'?'已合围，继续下一阵或收下成绩':warn?'下次落篱后，小狐会沿合法路连跳两步':('已落 '+game.turn+' 篱 · 还可用 '+Math.max(0,left))})
 note.textContent=intro?'灯门是出口；茶桌与池塘不能穿过。点空格或茶门落竹篱。':phase==='between'?'小狐鼓着脸坐下了。下一阵，还是收工？':anim?.motion==='think'?'小狐歪头找路…':warn?'它准备了烟雾！下一步沿通路连跳两格。':game.stage<4&&game.turn===1?'小狐下一手会停下喝茶，抢先堵路。':hintTarget>=0?'茶金虚线提示能缩小当前逃生路的落点，不保证必胜。':'堵住通向所有灯门的路 · 已落的篱不能重复放'
 ctrl.hidden=phase==='paused'||phase==='result';prev.hidden=next.hidden=!intro||mode!=='campaign';startB.hidden=!(intro||phase==='between');modes.hidden=!intro;hint.hidden=sound.hidden=phase!=='playing';bank.hidden=phase!=='between'
 startB.textContent=intro?'开始布阵':'下一阵';modes.textContent='玩法 · '+names[mode];hint.disabled=!!anim
}
function openSession(given){void audio.unlock();gen++;hud.clearOverlay();phase='playing';if(mode==='daily'){day=dayKey();seed=daySeed(day)}else seed=given===undefined?(Math.imul(seed,1664525)+1013904223)>>>0:given>>>0
 cleared=score=turns=elapsed=idle=0;receipt='';canRetry=false;prep(mode==='daily'?seed%20:mode==='campaign'?selected:0)
 // Pure V2 game: the child never receives wbs_. No classic fallback, XP scoreboard or daily farming.
 run=mode==='daily'?null:sdk.startRun({replaceActive:true});draw();loop.resume();signal('restart',{seed,mode});signal('phase',{phase})}
function continuation(){if(phase!=='between')return;phase='playing';prep(mode==='endless'?Math.min(19,cleared):Math.min(19,stageIndex+1));draw();loop.resume();signal('level',{stage:stageIndex})}
function trap(i){if(phase!=='playing'||anim)return;if(!canPlace(game,i)){const b=tiles[i]?.b;if(b){b.classList.remove('refused');void b.offsetWidth;b.classList.add('refused');note.textContent=i===game.fox?'小狐在这里，选它下一步想跑的空格。':'这里已有茶桌、池塘或竹篱，请点空地。';signal('occupied',{i})}return}focus=i;idle=0;hintTarget=-1
 const from=game.fox,smoke=warned(game);if(!place(game,i))return;turns++;anim={motion:'think',wait:t.thinkMs,path:game.path.slice(),smoke:smoke&&game.wasSmoke,from}
 audio.play('tap');signal('place',{i,turn:game.turn});draw()
}
function finishMotion(){
 if(!anim)return
 if(anim.path.length){anim.motion='hop';anim.wait=t.hopMs;visual=anim.path.shift();audio.play(anim.smoke?'combo':'tap',.48);draw();signal('hop',{smoke:anim.smoke});return}
 anim=null;visual=game.fox
 if(game.status==='won'){cleared=Math.min(256,cleared+1);score=Math.min(1e9,score+grade(game,t));audio.play('win');signal('score',{score,cleared});hud.combo('合围成功 · 小狐落座')
   if(mode==='daily'||cleared>=256||mode==='campaign'&&stageIndex===19){void settle('won');return}phase='between';loop.pause();draw();signal('phase',{phase});return}
 if(game.status==='lost'){void settle('lost');return}
 if(mode==='campaign'&&game.stage<5&&game.turn<=2)hintTarget=teaClue(game);
 draw();signal('turn',{turn:game.turn,smokeWarning:warned(game)})
}
function peek(){if(phase!=='playing'||anim)return;hintTarget=teaClue(game);idle=0;draw();signal('hint')}
const loop=createFixedLoop({update:dt=>{if(phase!=='playing')return;elapsed+=dt*1000;idle+=dt*1000
 if(anim){anim.wait-=dt*1000;if(anim.wait<=0)finishMotion()}else if(idle>=t.hintMs&&hintTarget<0)peek()},render:()=>{}})
function pause(source){if(phase!=='playing')return;phase='paused';loop.pause();draw();hud.showPause('茶阵与小狐的脚步都停在原处。');signal('pause',{source})}
function resume(){if(phase!=='paused')return;phase='playing';hud.clearOverlay();draw();loop.resume();signal('phase',{phase})}
function menu(){gen++;phase='intro';hud.clearOverlay();prep(mode==='campaign'?selected:0);draw()}
function dayBest(){const k='fox-trap:d:'+day;try{const old=Number(localStorage.getItem(k))||Infinity;if(game.status==='won'&&game.turn<old)localStorage.setItem(k,String(game.turn));const best=Math.min(old,game.status==='won'?game.turn:Infinity);return Number.isFinite(best)?'本机同日最佳 '+best+' 篱，不重复发奖':'本机每日谜题，不计经济奖励'}catch{return '每日谜题，不计经济奖励'}}
const dialog=make('dialog','board-dialog',app);make('h2','',dialog,'围狐 · 已验证个人榜');const content=make('div','',dialog),close=make('button','',dialog,'收起');close.onclick=()=>dialog.close()
async function ranks(){if(!dialog.open)dialog.showModal();content.textContent='读取已验证成绩中…';const g=gen
 try{if(sdk.mode!=='verified')throw Error('仅限已验证个人榜，目前不可用');const r=await sdk.leaderboard({board:'verified',scope:'school',limit:16});if(!dialog.open||g!==gen)return
 if(r?.success!==true||r?.source!=='v2'||r?.board!=='verified')throw Error('已验证个人榜暂未开放');content.replaceChildren();if(!r.entries?.length)content.textContent='尚无已验证成绩';else r.entries.forEach(v=>make('p','',content,(v.display_name||'湖工学子')+' · '+(Number(v.score)||0)))
 }catch(e){if(g===gen&&dialog.open)content.textContent=e?.message||'已验证个人榜暂不可用'}}
function result(reason){const won=reason==='won';hud.showResult({title:won?'狐狸收起了尾巴':game.reason==='out_of_turns'?'最后一根竹篱':'小狐溜出茶门',reason:(won?'真正合围 '+cleared+' 阵':game.reason==='out_of_turns'?'竹篱用完，仍有到茶门的路。':'小狐沿合法路径跑到了边缘。')+' · 共放 '+turns+' 篱',score,reward:receipt,leaderboard:mode!=='daily'&&sdk.mode==='verified'&&sdk.capabilities.leaderboard})
 if(canRetry&&run){const actions=app.querySelector('[data-pg-actions]');if(actions){const b=make('button','',actions,'重试本局上传');b.type='button';b.dataset.pgAction='retry';b.onclick=()=>{b.disabled=true;canRetry=false;readReceipt(run.retry(),gen,reason)}}}}
async function readReceipt(req,g,reason){try{const val=await req;if(g!==gen||phase!=='result')return;canRetry=Boolean(val?.retryable&&!val?.uploaded);receipt=val?.uploaded?'正式成绩已确认':val?.message||'未确认上榜'}catch{if(g!==gen||phase!=='result')return;canRetry=true;receipt='网络不可用，未确认上榜'}result(reason)}
async function settle(reason){if(phase==='result')return;phase='result';loop.pause();draw();if(mode==='daily'){receipt=dayBest();result(reason);signal('settled',{reason,daily:true});return}
 const g=gen;receipt='等待验证当前会话';result(reason);signal('settled',{reason,cleared,score});try{await sdk.ready}catch{}if(g!==gen||phase!=='result')return
 if(!run||sdk.mode!=='verified'||!sdk.capabilities.canSubmit){receipt='本机练习，不计正式榜';result(reason);return}
 await readReceipt(run.finish({score,maxLevel:cleared,moveCount:turns,durationMs:Math.round(elapsed),endedReason:reason,extra:{mode,trapsPlaced:turns,stageIndex}}),g,reason)}
prev.onclick=()=>{selected=(selected+19)%20;menu()};next.onclick=()=>{selected=(selected+1)%20;menu()};modes.onclick=()=>{mode=modeKeys[(modeKeys.indexOf(mode)+1)%3];menu()};startB.onclick=()=>phase==='between'?continuation():openSession(seed);hint.onclick=peek;sound.onclick=()=>{muted=!muted;audio.setMuted(muted);sound.textContent=muted?'静音':'音效'};bank.onclick=()=>{if(phase==='between')void settle('won')}
const deltas={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1],KeyE:[1,-1],KeyZ:[-1,1]}
grid.addEventListener('keydown',ev=>{const d=deltas[ev.code];if(!d||phase!=='playing')return;ev.preventDefault();const [q,r]=cells[orient(focus,spec.code)],i=tiles.findIndex((_,j)=>{const [a,b]=cells[orient(j,spec.code)];return a===q+d[0]&&b===r+d[1]});if(i>=0){focus=i;tiles[i].b.focus();draw()}})
function host(type,extra={}){const o=q.get('host_origin');if(parent===window||!o)return;try{const u=new URL(o);if(u.origin!==o||!/^https?:$/.test(u.protocol))return}catch{return}
 parent.postMessage({type,protocol_version:1,game_id:MODULE_ID,module_id: MODULE_ID,...extra},o)}
function sizeHost(){const height=Math.round(window.visualViewport?.height||innerHeight);document.documentElement.style.setProperty('--module-vh',height+'px');host('mini-hbut:module-size',{moduleId:MODULE_ID,height})}
window.addEventListener('orientationchange',sizeHost);window.addEventListener('resize',sizeHost);window.visualViewport?.addEventListener('resize',sizeHost);sizeHost()
app.addEventListener('pg:action',e=>{const a=e.detail.action;if(a==='pause')pause(e.detail.source);if(a==='resume')resume();if(a==='restart')openSession();if(a==='leaderboard')void ranks();if(a==='exit'){if(parent!==window&&q.has('host_origin'))host('mini-hbut:game-sdk:exit',{request_id:crypto.randomUUID?.()||('leave-'+Date.now())});else menu()}})
function boxes(){const out=[];for(const [el,id,kind] of [...tiles.map(({b},i)=>[b,'hex-'+i,'cell']),[fox,'fox-avatar','entity'],...[...ctrl.children,close].map(b=>[b,b.id||'close','action'])]){
 if(el.getClientRects().length&&el.checkVisibility?.()!==false){const r=el.getBoundingClientRect();out.push({id,kind,x:r.x,y:r.y,w:r.width,h:r.height,visible:true})}}return out}
dbg=installDebug({gameId:MODULE_ID,version:'arcade.1',getState:()=>({phase,seed,score,level:stageIndex,combo:cleared,turn:game.turn,moves:turns,timeLeft:Math.max(0,t.hintMs-idle)/1000,distance:exits(game.fox,game.wall).distance,elapsedMs:Math.round(elapsed),mode,reason:game.reason,cleared,remaining:game.limit-game.turn,thinking:!!anim,smoke:warned(game),pose:fox.dataset.pose,player:{x:Math.round(layout(visual).x*310),y:Math.round(layout(visual).y*280)},day:mode==='daily'?day:null}),
 getHitboxes:boxes,getTuning:()=>({...t}),setTuning:(k,v)=>tune(t,k,v),restart:o=>openSession(o.seed),command:(op,p)=>{if(op==='trap')trap(p.i);else if(op==='hint')peek();else if(op==='pause')pause('debug');else if(op==='resume')resume();else throw Error('未知动作')}},{loop})
prep(0);draw();addEventListener('pagehide',()=>{gen++;loop.destroy();audio.destroy();hud.destroy();stage.destroy();dbg.destroy();sdk.dispose?.()},{once:true})
