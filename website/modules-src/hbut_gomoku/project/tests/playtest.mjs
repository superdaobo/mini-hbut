// Local, real Chrome input. Fixed-step seed sweeps advance time alone, never set
// score/physics; the evidence run additionally uses ordinary wall-clock RAF.
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
const proj=fileURLToPath(new URL('../',import.meta.url))
const tools=process.env.FOX_PLAYTEST_TOOLS||path.resolve(proj,'../../../../tools/playtest')
const {openBrowser,openTrial,PlayerBot,VIEWPORTS,summarize,evidencePath}=await import(pathToFileURL(path.join(tools,'player-bot.mjs')))
const {attachBoundsGuard}=await import(pathToFileURL(path.join(tools,'bounds-guard.mjs')))
const dir=path.join(proj,'dist'), id='hbut_gomoku',round=Number(process.argv[2]||1),batch=process.argv[3]||'seeds'
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}
const server=http.createServer(async(q,r)=>{try{const u=new URL(q.url,'http://127.0.0.1'),p=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)))
  if(!p.startsWith(dir+path.sep))throw Error();const body=await fs.readFile(p);r.setHeader('content-type',types[path.extname(p)]||'application/octet-stream');r.end(body)}catch{r.writeHead(404).end()}})
await new Promise((ok,fail)=>server.once('error',fail).listen(35400+round*20+['blind','clumsy','expert','idle','bounds','hooks','evidence','soak','levels','probe'].indexOf(batch),'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port+'/?debug=1&container=miniapp'
const browser=await openBrowser(),state=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
const assets=await fs.readdir(path.join(dir,'assets')),js=assets.find(x=>x.startsWith('index-')&&x.endsWith('.js'))
const fingerprint=createHash('sha256');for(const f of assets.sort())fingerprint.update(await fs.readFile(path.join(dir,'assets',f)));const hash=fingerprint.digest('hex').slice(0,20)
let timeout=setTimeout(()=>{console.error('60s playtest budget');process.exit(2)},57000)
const folder=evidencePath(id);await fs.mkdir(folder,{recursive:true})
import {choices,numeric,think,N} from '../src/game/brain.js'
const at=(b)=>({x:b.x+b.w/2,y:b.y+b.h/2}),step=(p,ms)=>p.evaluate(ms=>window.__PLAYGROUND_DEBUG__.step(ms),ms)
const btn=async(p,key)=>{const r=await p.locator('[data-pg-action="'+key+'"]').boundingBox();if(!r)throw Error('missing '+key);return p.mouse.click(r.x+r.width/2,r.y+r.height/2)}
const sinceRestart=log=>log.slice(log.findLastIndex(e=>e.type==='restart')+1)
const waitAI=p=>p.waitForFunction(()=>{const s=window.__PLAYGROUND_DEBUG__.getState();return s.phase!=='playing'||(!s.job&&s.current==='black')},undefined,{timeout:2500,polling:8})
const reset=(p,seed)=>p.evaluate(s=>window.__PLAYGROUND_DEBUG__.restart({seed:s}),seed)
const cells=async p=>(await p.evaluate(async()=>{await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));return window.__PLAYGROUND_DEBUG__.getHitboxes()})).filter(b=>b.kind==='cell')
async function point(p,locs,i,touch=false,offset=0){const b=(await cells(p))[i],{x,y}=at(b);return touch&&p.viewportSize().width<1000?p.touchscreen.tap(x+offset*b.w,y+offset*b.h):p.mouse.click(x+offset*b.w,y+offset*b.h)}
function strategy(s,style,seed){const a=numeric(s.board),ply=s.moves,poss=choices(a,1,(seed+ply)>>>0),rnd=(Math.imul(seed*7+ply+31,2654435761)>>>0)
 if(!ply)return style==='blind'?[110,82,116,138,94][rnd%5]:[112,97,111,127][rnd%4]
 if(style==='blind'){const lis=[...Array(225).keys()].filter(i=>!a[i]&&Math.abs(i%15-7)<6&&Math.abs(Math.floor(i/15)-7)<6);return lis[rnd%lis.length]??poss[0]?.i}
 if(style==='clumsy')return poss[(rnd%5===0?Math.min(4,poss.length-1):0)].i
 return think(a,1,{level:'hard',seed,budgetMs:22}).i
}
async function match(t,seed,style){
 const p=t.page;await reset(p,seed);await btn(p,'level-easy');await btn(p,'ai');const locs=await cells(p),ms={blind:180,clumsy:300,expert:100}[style]
 const bot=new PlayerBot(p,{delay:ms,errorRate:style==='clumsy'?.1:0,seed});let actions=0,misplaced=0;const inputs=[];let st=Date.now()
 for(let n=0;n<32;n++){
   await waitAI(p);const s=await state(p);if(s.phase==='result'||s.moves>=32)break
   const intended=strategy(s,style,seed),live=await cells(p),target=live[intended],c=at(target)
   // Real simulated thumb uncertainty, not arbitrary synthetic coordinates: up to .34 cells along both axes.
   const jitter=style==='clumsy'?((seed+n)%5-2)*.17:0
   await p.waitForTimeout(ms);await step(p,ms);await bot.act({kind:n%3===0?'tap':'click',x:c.x+jitter*target.w,y:c.y+jitter*target.h},live)
   const got=await state(p);if(got.moves<=s.moves||got.board[Math.floor(intended/N)][intended%N]!=='black')misplaced++
   inputs.push([s.moves,intended,got.last,got.moves]);actions++
 }
 await waitAI(p);const s=await state(p),events=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())
 const localLog=sinceRestart(events);return {seed,style,durationMs:Math.round(s.elapsed*1000),wallMs:Date.now()-st,reason:s.cause==='five'?s.outcome+'-five':s.cause||(s.moves>=32?'32-ply-horizon':'32-input-horizon'),
  score:s.score,plies:s.moves,peak:s.peak,actions,misplaced,misses:s.mistaps,outcome:s.outcome,inputs,workerMs:localLog.filter(e=>e.type==='ai-ready').map(e=>e.data.ms),events:localLog}
}
const styles=['blind','clumsy','expert'],url=base+'&manual_clock=1',logging=(p)=>p.on('pageerror',e=>console.error('PAGE',e.message))
async function walkFriend(t,locs,guard,delay=1){
 const p=t.page,seq=[105,0,106,17,107,51,108,65,109];for(const [k,i] of seq.entries()){await point(p,locs,i,k%2===0);if(delay>2)await p.waitForTimeout(delay);if(guard)await guard.check()}
 return state(p)
}
try{
 if(styles.includes(batch)){
   const t=await openTrial(browser,{gameId:id,url,viewport:VIEWPORTS[1]});logging(t.page)
   try{const rows=[];const si=styles.indexOf(batch),seeds=[...Array.from({length:4},(_,i)=>1+si*4+i),...Array.from({length:4},(_,i)=>round*100+si*8+i+1)]
    for(const z of seeds)rows.push(await match(t,z,batch))
    await t.screenshot('r'+round+'-'+batch);const stats={...summarize(rows),meanPlies:rows.reduce((a,x)=>a+x.plies,0)/rows.length,errors:rows.reduce((a,x)=>a+x.misplaced,0),hash}
    await t.json('r'+round+'-'+batch+'-metrics',{stats,rows});console.log(JSON.stringify({round,batch,...stats}))
   }finally{await t.close()}
 }else if(batch==='idle'){
  const t=await openTrial(browser,{gameId:id,url});try{await reset(t.page,round*1000+991);await btn(t.page,'ai');for(const ms of [60000,60000,60000])await step(t.page,ms)
   const s=await state(t.page);if(s.moves||s.score||s.cause!=='timeout')throw Error('idle scored or did not flag');const r={hash,s:{moves:s.moves,score:s.score,elapsed:s.elapsed,outcome:s.outcome,cause:s.cause}};await t.json('r'+round+'-idle',r);console.log(JSON.stringify(r))}finally{await t.close()}
 }else if(batch==='bounds'){
  const reports=[];for(const v of VIEWPORTS){const t=await openTrial(browser,{gameId:id,url:url+(v[0]===768||v[0]===320?'&theme=light':''),viewport:v});logging(t.page)
   const p=t.page,g=await attachBoundsGuard(p,{expectedCells:225});try{await g.check();await t.screenshot('bounds-'+v[0]+'-start');await btn(p,'friend')
   const locs=await cells(p);if(locs.length!==225)throw Error('bad board size')
   let order=[0,14,210,224];for(const i of order)await point(p,locs,i,v[0]<1000);if((await state(p)).moves!==4)throw Error('a corner is not clickable')
   await g.check();await p.keyboard.press('Escape');await g.check();await btn(p,'resume');await btn(p,'undo');await btn(p,'undo')
   if((await state(p)).moves!==3)throw Error('friend undo did not require both taps')
   await p.keyboard.press('Escape');await btn(p,'restart');const q=await walkFriend(t,await cells(p),g)
   if(q.outcome!=='black'||q.moves!==9||await p.locator('[data-pg-action="leaderboard"]').count())throw Error('bad friendly result')
   await t.screenshot('bounds-'+v[0]+'-result');reports.push({viewport:v.slice(0,2),cells:locs.length,corners:4,samples:await g.check(),violations:0})
   }finally{await g.stop();await t.close()}}
  await fs.writeFile(path.join(folder,'bounds.json'),JSON.stringify({hash,reports},null,2));console.log(JSON.stringify(reports))
 }else if(batch==='hooks'){
  const t=await openTrial(browser,{gameId:id,url}),p=t.page;try{const methods=await p.evaluate(()=>Object.keys(window.__PLAYGROUND_DEBUG__));const got=[],forbidden=[];p.on('request',r=>{if(/leaderboard|wallet|runs|gomoku-relay/i.test(r.url()))forbidden.push(r.url())})
   for(const pred of ['moves>=1','turn==2','combo>=3','player.x>=10','timeLeft<149','level==3']){
     await reset(p,82);if(pred==='level==3')await btn(p,'level-hard');await btn(p,'friend')
     await p.evaluate(v=>{const d=window.__PLAYGROUND_DEBUG__;window._hit=0;const off=d.onBreakpoint(e=>{window._hit=e.predicateId;off()});d.setBreakpoint(v)},pred)
     if(pred==='timeLeft<149'){await step(p,2500);await p.keyboard.press('Escape')}
     else if(pred==='combo>=3'){for(const i of [105,0,106,20,107])await point(p,await cells(p),i)}
     else await point(p,await cells(p),pred==='player.x>=10'?145:112)
     if(await p.evaluate(()=>window._hit)!==pred)throw Error('unfired '+pred);got.push(pred)}
   await reset(p,39);await btn(p,'level-hard');await btn(p,'ai');await btn(p,'hint');await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__.getState().hint>=0);const h=(await state(p)).hint
   const locs=await cells(p);await point(p,locs,h);await waitAI(p);if((await state(p)).moves!==2)throw Error('hard did not respond');await btn(p,'undo');if((await state(p)).moves)throw Error('wrong AI undo')
   await p.keyboard.press('Escape');await btn(p,'resume');await p.locator('canvas').focus();await p.keyboard.press('ArrowRight');await p.keyboard.press('Enter');await waitAI(p);if((await state(p)).moves!==2)throw Error('keyboard play failed')
   if(forbidden.length)throw Error('unexpected ranking/relay side effect');const r={hash,methods,got,hint:h,rankRequests:forbidden.length};await t.json('breakpoints',r);console.log(JSON.stringify(r))
  }finally{await t.close()}
 }else if(batch==='evidence'){
  const t=await openTrial(browser,{gameId:id,url:base,record:round===4}),p=t.page,g=await attachBoundsGuard(p,{expectedCells:225});logging(p)
  try{await t.screenshot('r'+round+'-start');await btn(p,'friend');const locs=await cells(p);let frame=0
   for(const [k,i] of [105,0,106,17,107,51,108,65,109].entries()){
    await point(p,locs,i,k%2===0);await p.waitForTimeout(790);await t.screenshot('r'+round+'-sequence-'+frame++);if(k===4)await t.screenshot('r'+round+'-peak')
    if(k===5){await p.keyboard.press('Escape');await t.screenshot('r'+round+'-pause');await p.waitForTimeout(550);await btn(p,'resume')}
    await p.waitForTimeout(760);await g.check()}
   if((await state(p)).outcome!=='black'){const failed=await state(p),events=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog());await t.json('r'+round+'-wall-diagnosis',{hash,events,input:failed.moves,phase:failed.phase,elapsed:failed.elapsed});throw Error('wall session did not finish: '+JSON.stringify({moves:failed.moves,phase:failed.phase,elapsed:failed.elapsed,events:events.map(e=>e.type).slice(-16)}))};await t.screenshot('r'+round+'-result');await p.waitForTimeout(700)
   const s=await state(p),r={hash,frames:frame,outcome:s.outcome,cause:s.cause,plies:s.moves,elapsed:s.elapsed,samples:await g.check(),events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())};await t.json('r'+round+'-wall',r);console.log(JSON.stringify({...r,events:r.events.length}))
  }finally{await g.stop();const v=await t.close();if(v)await fs.rename(v,path.join(folder,'r'+round+'-'+hash+'-table.webm'))}
 }else if(batch==='levels'){
   const t=await openTrial(browser,{gameId:id,url}),p=t.page;try{const reports=[]
    for(const level of ['easy','mid','hard']){await reset(p,832);await btn(p,'level-'+level);await btn(p,'ai');for(let i=0;i<8;i++){const s=await state(p);if(s.phase==='result')break;const move=strategy(s,'expert',1803);await point(p,await cells(p),move);await waitAI(p)}
     const log=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()),jobs=sinceRestart(log).filter(e=>e.type==='ai-ready').map(e=>e.data);if(!jobs.length)throw Error('worker never responded: '+level);reports.push({level,jobs:jobs.length,depths:jobs.map(x=>x.depth),maxMs:Math.max(...jobs.map(x=>x.ms)),final:(await state(p)).moves})}
    await t.json('three-levels',{hash,reports});console.log(JSON.stringify(reports))
   }finally{await t.close()}
 }else if(batch==='probe'){
   const t=await openTrial(browser,{gameId:id,url:base});const p=t.page;try{await btn(p,'friend');const locs=await cells(p);for(const [j,i] of [105,0,106,17,107,51,108,65,109].entries()){const m=await cells(p),c=at(m[i]);const target=await p.evaluate(({x,y})=>document.elementFromPoint(x,y)?.outerHTML.slice(0,100),c);await point(p,locs,i,j%2===0);await p.waitForTimeout(120);let s=await state(p);console.log(i,c,target,s.phase,s.moves,s.last,s.elapsed.toFixed(2));if(j===5){await p.keyboard.press('Escape');console.log('paused',(await state(p)).phase);await btn(p,'resume');console.log('resumed',(await state(p)).phase)}}}finally{await t.close()}
 }else if(batch==='soak'){
  const t=await openTrial(browser,{gameId:id,url}),p=t.page;try{const cdp=await p.context().newCDPSession(p);await cdp.send('Performance.enable');await btn(p,'friend');const locs=await cells(p),snaps=[]
   for(let i=0;i<30;i++){if((await state(p)).phase!=='playing'){await p.keyboard.press('Escape');await btn(p,'restart')}
    const s=await state(p),free=s.board.flat().map((v,j)=>v?-1:j).filter(j=>j>=0);await point(p,locs,free[(i*71)%free.length]);await step(p,10000)
    if((i+1)%6===0){await cdp.send('HeapProfiler.collectGarbage');const m=await cdp.send('Performance.getMetrics');snaps.push({at:(i+1)*10,heap:m.metrics.find(x=>x.name==='JSHeapUsedSize').value,dom:await p.locator('*').count()})}}
   const restarts=[];for(let i=0;i<20;i++){if((await state(p)).phase==='playing')await p.keyboard.press('Escape');await btn(p,'restart');await point(p,await cells(p),112);await p.keyboard.press('Escape');restarts.push(await p.locator('*').count());await btn(p,'resume')}
   await t.json('soak',{hash,simulatedMs:300000,physicalMoves:50,snaps,restarts});console.log(JSON.stringify({snaps,dom:[restarts[0],restarts.at(-1)]}))
  }finally{await t.close()}
 }else throw Error('Unknown mode')
}finally{clearTimeout(timeout);await browser.close();await new Promise(ok=>server.close(ok))}
