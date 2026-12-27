import {createServer} from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {solve,legalMoves} from '../src/arcade/solver.js'
const dist=fileURLToPath(new URL('../dist/',import.meta.url)),kit=process.env.FOX_PLAYTEST_KIT?pathToFileURL(path.resolve(process.env.FOX_PLAYTEST_KIT)+path.sep):new URL('../../../../../tools/playtest/',import.meta.url)
const {openBrowser,openTrial,VIEWPORTS,makeRandom,summarize}=await import(new URL('player-bot.mjs',kit))
const {attachBoundsGuard}=await import(new URL('bounds-guard.mjs',kit))
const cmd=process.argv[2]||'batch',label=process.argv[3]||'test',first=Number(process.argv[4]||1),count=Number(process.argv[5]||4)
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://localhost').pathname,p=path.resolve(dist,'.'+raw.replace(/\/$/,'/index.html'))
 if(!p.startsWith(path.resolve(dist)+path.sep))return res.writeHead(404).end()
 res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html;charset=utf-8');res.end(await readFile(p))}catch{res.writeHead(404).end()}})
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)})
const browser=await openBrowser(),addr='http://127.0.0.1:'+server.address().port+'/?debug=1&container=miniapp'
const timeout=setTimeout(()=>{console.error('Playtest hard limit');void browser.close().finally(()=>process.exit(124))},54500)
const state=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState()),waitPage=p=>p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__?.getHitboxes().length>36,{},{timeout:5000})
const sel=k=>'[data-pg-action="'+k+'"]'
async function click(p,k){const n=p.locator(sel(k));const b=await n.boundingBox();if(!b)throw Error('Missing '+k);await p.mouse.click(b.x+b.width/2,b.y+b.height/2)}
async function readGrid(p){return p.evaluate(()=>{const rect=document.querySelector('.lot-cars').getBoundingClientRect(),u=rect.width/6
 const arr=Array.from(document.querySelectorAll('.lot-car')).map((n,i)=>{const r=n.getBoundingClientRect(),h=r.width>r.height
 const row=Math.round((r.y-rect.y)/u),col=Math.round((r.x-rect.x)/u),len=Math.round((h?r.width:r.height)/u)
 return {a:{axis:h?'h':'v',lane:h?row:col,n:len,goal:n.dataset.goal==='true',id:n.dataset.id,key:i},pos:h?col:row,px:r.x+r.width/2,py:r.y+r.height/2}})
 return {arr,spec:arr.map(x=>x.a),pose:arr.map(x=>x.pos),unit:u}
 })}
async function drag(p,g,m,f=1,touch=false){const o=g.arr[m.i],d=m.d*g.unit*f,ex=o.px+(o.a.axis==='h'?d:0),ey=o.py+(o.a.axis==='v'?d:0)
 if(!touch){await p.mouse.move(o.px,o.py);await p.mouse.down();await p.mouse.move(ex,ey,{steps:3});await p.mouse.up();return}
 const c=await p.context().newCDPSession(p);try{await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:o.px,y:o.py}]});await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:ex,y:ey}]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}finally{await c.detach()}}
async function attempt(t,mode,seed,{clock=false,shot=false,desktop=true}={}){
 const p=t.page,rng=makeRandom(seed*613+509),wait=x=>clock?p.clock.runFor(x):p.waitForTimeout(x)
 const delay={blind:150,casual:120,delayed:300,expert:80}[mode]
 const init=await state(p),t0=init.time;let gestures=0,miss=0,failReads=0,oldPose='',same=0,hintSeen=0,coolBlocked=0,keyboardMoves=0
 let s=init
 await wait(delay) // initial decision latency is part of each observed run
 while(s.phase==='playing'&&gestures<Math.max(18,3*init.optimal+6)){
  const g=await readGrid(p),r=solve(g.spec,g.pose,80000)
  if(!r.ok||!r.moves.length){if(failReads++>4)throw Error('Unstable rendered grid:'+r.reason);await wait(180);s=await state(p);continue}
  let m=r.moves[0],fraction=1
  if(mode==='blind'){
    // A first-time driver first tries the amber bus, then uses the visible lane geometry. No game state/tuning for aiming.
    if(!gestures)m={i:g.spec.findIndex(a=>a.goal),d:1}
    if(Math.abs(m.d)===1&&same<2)fraction=.40+.25*rng()
  }
  if(mode==='casual'&&Math.abs(m.d)>1&&rng()<.35)m={i:m.i,d:Math.sign(m.d)}
  if(mode==='delayed'){
    if(gestures===0||same===2){const disabled=await p.locator(sel('hint')).isDisabled()
      if(!disabled){await click(p,'hint');hintSeen++}else coolBlocked++}
    if(rng()<.10){const wrong=legalMoves(g.spec,g.pose).filter(x=>x.i!==m.i||x.d!==m.d)
      if(wrong.length)m=wrong[Math.floor(rng()*wrong.length)]}
    fraction=Math.abs(m.d)===1?.43+.38*rng():1
  }
  if(mode==='expert'&&Math.abs(m.d)===1&&gestures%3===0){
    const o=g.arr[m.i];await p.mouse.click(o.px,o.py);await p.keyboard.press(o.a.axis==='h'?(m.d>0?'ArrowRight':'ArrowLeft'):(m.d>0?'ArrowDown':'ArrowUp'));keyboardMoves++
  }else await drag(p,g,m,fraction,!desktop&&gestures===0)
  gestures++;await wait(Math.max(delay+(clock?65:75),175));s=await state(p);const key=s.pose.join('')
  if(key===g.pose.join('')){same++;miss++}else same=0
  if(shot&&gestures===1)await t.screenshot(label+'-active')
  if(shot&&s.phase==='playing'&&gestures===2)await t.screenshot(label+'-glow')
 }
 let reason=s.phase==='result'?'cleared':'stalled'
 if(reason==='stalled'){await p.keyboard.press('Escape');await click(p,'exit')}
 return {seed,mode,level:init.level,optimal:init.optimal,gestures,miss,hintSeen,coolBlocked,keyboardMoves,steps:s.steps,stars:s.stars,score:s.score,durationMs:Math.round(s.time-t0),reason}
}
try{
 if(cmd==='batch'||cmd==='wall'||cmd==='campaign'){
 const t=await openTrial(browser,{gameId:'hbut_parking',url:addr,viewport:VIEWPORTS[1]});const p=t.page
 try{await waitPage(p);if(cmd!=='wall'){await p.emulateMedia({reducedMotion:'reduce'});await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))}
 await click(p,cmd==='campaign'?'start':'practice');const g=await attachBoundsGuard(p,{expectedCells:36});const rows=[]
 const n=cmd==='campaign'?24:count
 for(let i=0;i<n;i++){const seed=first+i,mode=cmd==='campaign'?'expert':['blind','delayed','casual','expert'][i%4]
   if(cmd!=='campaign')await p.evaluate(seed=>window.__PLAYGROUND_DEBUG__.restart({seed,mode:'practice'}),seed)
   const row=await attempt(t,mode,seed,{clock:cmd!=='wall',shot:i===0});rows.push(row)
   if(!i){await t.json(label+'-events-'+seed,await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()));await t.screenshot(label+'-result-'+seed)}
   await g.check();if(cmd==='campaign'&&i<23){if(row.reason!=='cleared')throw Error('Actual campaign failed');await click(p,'restart')}
 }
 const samples=await g.stop(),summary={rows,all:summarize(rows),samples,last:await state(p),byMode:Object.fromEntries(['blind','casual','delayed','expert'].map(x=>[x,summarize(rows.filter(r=>r.mode===x))]))}
 await t.json(label+'-'+first,summary);console.log(JSON.stringify({n:rows.length,samples,...summary.all,stalls:rows.filter(r=>r.reason==='stalled').length,miss:rows.reduce((a,b)=>a+b.miss,0),stars:rows.reduce((a,b)=>a+b.stars,0),cleared:summary.last.cleared}))
 }finally{await t.close()}
 }else if(cmd==='breakpoints'){
 const t=await openTrial(browser,{gameId:'hbut_parking',url:addr,viewport:VIEWPORTS[1]}),p=t.page
 try{await waitPage(p);await p.emulateMedia({reducedMotion:'reduce'});await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));await click(p,'start')
 await p.evaluate(()=>{window.__lotBreaks=[];window.__PLAYGROUND_DEBUG__.onBreakpoint(e=>window.__lotBreaks.push(e.predicateId))})
 const armed=pred=>p.evaluate(x=>window.__PLAYGROUND_DEBUG__.setBreakpoint(x),pred)
 for(const [i,pred] of ['moves>=1','combo>=2','score>=10000','level>=4','level>=5'].entries()){
  await armed(pred);const x=await attempt(t,'expert',21+i,{clock:true});if(x.reason!=='cleared')throw Error('Physical route did not clear')
  if(i<4)await click(p,'restart')
 }
 const hits=await p.evaluate(()=>window.__lotBreaks);await t.json(label,{hits});if(new Set(hits).size!==5)throw Error('Missing declared breakpoints '+JSON.stringify(hits));console.log(hits)
 }finally{await t.close()}
 }else if(cmd==='probe'){
 const t=await openTrial(browser,{gameId:'hbut_parking',url:addr,viewport:VIEWPORTS[1]});const p=t.page
 try{await waitPage(p);await click(p,'practice');await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:19,mode:'practice',level:11}))
 await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
 await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:19,mode:'practice',level:11}))
 await click(p,'hint');let seen=0,arrowFrames=0,whenNext=0,after=0
 for(let i=0;i<=22;i++){const s=await state(p);if(s.hint){seen++;if(await p.locator('.lot-car[data-hint=true] .route-sign').count())arrowFrames++}
   if(!whenNext&&i>0&&!(await p.locator(sel('hint')).isDisabled()))whenNext=i*300
   if(i===0)await t.screenshot(label+'-hint');await p.clock.runFor(300);after=s.time}
 const result={scene:'11',samples:23,interval:300,hintFrames:seen,boardArrowFrames:arrowFrames,nextHintEnableMs:whenNext,elapsed:after}
 await t.json(label+'-probe',result);console.log(JSON.stringify(result))
 }finally{await t.close()}
 }else if(cmd==='quality'){
 const t=await openTrial(browser,{gameId:'hbut_parking',url:addr,viewport:VIEWPORTS[1]});const p=t.page
 try{await waitPage(p);const visualReady=p.evaluate(()=>new Promise(ok=>document.addEventListener('pointerdown',()=>{const q=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>ok(performance.now()-q)))},{once:true,capture:true})));await click(p,'practice');const boardFirstPaintMs=await visualReady;await p.evaluate(()=>{window.__carPerf=new Promise(ok=>{let lag,begin,last,n=0;const gaps=[]
 const down=()=>{const q=performance.now();requestAnimationFrame(()=>{lag??=performance.now()-q})};window.addEventListener('pointerdown',down,true)
 const frame=t=>{if(begin===undefined)begin=t;else gaps.push(t-last);last=t;n++
 if(t-begin<2100){requestAnimationFrame(frame);return}window.removeEventListener('pointerdown',down,true);gaps.sort((a,b)=>a-b);ok({fps:Math.round((n-1)*10000/(t-begin))/10,inputToFrameMs:lag,p90FrameMs:gaps[Math.floor(gaps.length*.9)]})};requestAnimationFrame(frame)})})
 const table=await readGrid(p);await drag(p,table,solve(table.spec,table.pose).moves[0]);const perf=await p.evaluate(()=>window.__carPerf)
 await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
 const dev=await p.context().newCDPSession(p),samples=[]
 for(let i=0;i<30;i++){await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:19,mode:'practice',level:11}));await p.clock.runFor(10500)
 if([0,9,19,29].includes(i)){await dev.send('HeapProfiler.collectGarbage');const h=await dev.send('Runtime.getHeapUsage');samples.push({round:i+1,nodes:await p.locator('*').count(),heapBytes:h.usedSize})}}
 const r={...perf,boardFirstPaintMs,samples,gameMs:315000,description:'real rAF and input, then 30 restarts with 315s Playwright simulation (not 5 minutes wall clock)'}
 await t.json(label,r);console.log(JSON.stringify(r));if(!Number.isFinite(perf.inputToFrameMs)||perf.inputToFrameMs>50||perf.fps<40)throw Error('Input/FPS gate')
 }finally{await t.close()}
 }else if(cmd==='gallery'||cmd==='video'){
 const v=VIEWPORTS[first],t=await openTrial(browser,{gameId:'hbut_parking',url:addr+(first%2?'&theme=light':'&theme=dark'),viewport:v,record:cmd==='video'});const p=t.page,t0=Date.now(),errors=[]
 try{p.on('pageerror',e=>errors.push(e.message));await waitPage(p);const guard=await attachBoundsGuard(p,{expectedCells:36});await t.screenshot(label+'-intro')
  await click(p,'practice');await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:20,mode:'practice',level:11}));await p.keyboard.press('Escape');await t.screenshot(label+'-pause');await click(p,'resume')
  await click(p,'hint');await t.screenshot(label+'-hint');const row=await attempt(t,'expert',20,{shot:true,desktop:v[0]>1000});if(row.reason!=='cleared')throw Error('Gallery did not finish')
  await t.screenshot(label+'-result');await click(p,'leaderboard');await t.screenshot(label+'-ranking');await click(p,'close-board')
  if(cmd==='video'){while(Date.now()-t0<15100){await click(p,'restart');await attempt(t,'expert',43)}}
  const samples=await guard.stop();if(errors.length)throw Error(errors.join(';'));await t.json(label+'-metrics',{v,samples,row,errors});console.log(JSON.stringify({v,samples,row,wall:Date.now()-t0}))
 }finally{const vid=await t.close();if(vid)console.log(vid,(await stat(vid)).size)}
 }else throw Error('Unknown cmd')
}finally{clearTimeout(timeout);await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
