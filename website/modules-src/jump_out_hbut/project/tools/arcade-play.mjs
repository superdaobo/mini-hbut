import {createServer} from 'node:http'
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../dist/',import.meta.url)),kit=process.env.FOX_PLAYTEST_KIT?pathToFileURL(path.resolve(process.env.FOX_PLAYTEST_KIT)+path.sep):new URL('../../../../../tools/playtest/',import.meta.url)
const {openBrowser,openTrial,VIEWPORTS,makeRandom,summarize}=await import(new URL('player-bot.mjs',kit))
const {attachBoundsGuard}=await import(new URL('bounds-guard.mjs',kit))
const cmd=process.argv[2]||'batch',label=process.argv[3]||'test',first=Number(process.argv[4]||1),count=Number(process.argv[5]||4)
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html;charset=utf-8','.svg':'image/svg+xml'}
const server=createServer(async(req,res)=>{try{const raw=new URL(req.url,'http://localhost').pathname,p=path.resolve(root,'.'+raw.replace(/\/$/,'/index.html'))
 if(!p.startsWith(path.resolve(root)+path.sep))return res.writeHead(404).end()
 const body=await readFile(p);res.setHeader('Content-Type',mime[path.extname(p)]||'application/octet-stream');res.end(body)}catch{res.writeHead(404).end()}})
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)})
const browser=await openBrowser(),addr='http://127.0.0.1:'+server.address().port+'/?debug=1&container=miniapp'
const timeout=setTimeout(()=>{console.error('Playtest deadline exceeded');void browser.close().finally(()=>process.exit(124))},54500)
const sel='[data-pg-action=hold]'
const nowState=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
const waitPage=p=>p.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__?.getHitboxes().length)&&(!document.querySelector('[data-pg-action=start]')||!document.querySelector('[data-pg-action=start]').disabled),{},{timeout:10000})
const aim=p=>p.evaluate(()=>{const n=document.querySelector('.pilot-needle').getBoundingClientRect(),z=document.querySelector('.pilot-zone').getBoundingClientRect();return {x:n.x+n.width/2,lo:z.left,hi:z.right}})
const point=async(p,k)=>{const r=await p.locator(k).boundingBox();if(!r)throw Error('Missing '+k);return {x:r.x+r.width/2,y:r.y+r.height/2}}
async function select(p,k){await p.locator(k+':not([disabled])').waitFor({timeout:9000});const {x,y}=await point(p,k);await p.mouse.click(x,y)}
async function scene(trial,mode='casual',seed=1,{clock=true,cap=12,shot=false}={}){
 const p=trial.page,rng=makeRandom(seed*379+41);let s=await nowState(p),inputs=0
 const wait=ms=>clock?p.clock.runFor(Math.ceil(ms)):p.waitForTimeout(ms)
 const delay={blind:165,casual:140,delayed:300,expert:80}[mode]
 const criterion={blind:.10,casual:.28,delayed:.26,expert:.43}[mode]
 let sources=[]
 while(s.phase==='playing'&&inputs<cap){
  await p.keyboard.down('Space')
  let m=await aim(p),holds=0
  const wrong=mode==='delayed'&&rng()<.10
  while(holds++<30&&(m.x<m.lo+(m.hi-m.lo)*criterion||wrong&&holds<5)){
    await wait(delay);m=await aim(p)
  }
  if(shot&&!inputs)await trial.screenshot(label+'-in-charge')
  await p.keyboard.up('Space');inputs++
  if(shot&&!sources.length){await wait(110);await trial.screenshot(label+'-arc');sources.push('arc')}
  s=await nowState(p)
  for(let i=0;i<16&&s.phase==='playing'&&s.motion!=='ready';i++){
    await wait(110);s=await nowState(p)
    if(shot&&!sources.includes('land')&&s.motion==='land'){sources.push('land');await trial.screenshot(label+'-landing')}
  }
 }
 if(s.phase!=='result')throw Error('No real result '+JSON.stringify({mode,seed,inputs,phase:s.phase,motion:s.motion}))
 const events=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())
 return {seed,mode,inputs,durationMs:Math.round(s.time),score:s.score,jumps:s.jumps,reason:s.reason,features:events.filter(e=>e.type==='jump').slice(-inputs).map(e=>e.data.feature),
 offsets:events.filter(e=>e.type==='jump').slice(-inputs).map(e=>Number(e.data.error.toFixed(3))),renderer:s.view.renderer}
}
try{
 if(cmd==='batch'||cmd==='wall'){
  const trial=await openTrial(browser,{gameId:'jump_out_hbut',url:addr,viewport:VIEWPORTS[1]});const p=trial.page,rows=[]
  try{
   await waitPage(p);if(cmd==='batch'){await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:02Z'))}
   await select(p,'[data-pg-action=start]');const g=await attachBoundsGuard(p)
   for(let i=0;i<count;i++){const seed=first+i
    await p.evaluate(seed=>window.__PLAYGROUND_DEBUG__.restart({seed}),seed)
    const mode=['blind','delayed','casual','expert'][i%4]
    const row=await scene(trial,mode,seed,{clock:cmd==='batch',shot:i===0});rows.push(row)
    if(i===0){await trial.screenshot(label+'-result-'+seed);await trial.json(label+'-events-'+seed,await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()))}
    await g.check()
   }
   const samples=await g.stop(),summary={label,first,count,samples,all:summarize(rows),byMode:Object.fromEntries(['blind','casual','delayed','expert'].map(m=>[m,summarize(rows.filter(x=>x.mode===m))])),rows}
   await trial.json(label+'-'+first,summary);console.log(JSON.stringify({samples,...summary.all,first,byMode:summary.byMode,rows:rows.map(x=>[x.seed,x.mode,x.jumps,x.reason])}))
  }finally{await trial.close()}
 }else if(cmd==='perf'){
  const trial=await openTrial(browser,{gameId:'jump_out_hbut',url:addr,viewport:VIEWPORTS[1]});const p=trial.page
  try{
   await waitPage(p);await select(p,'[data-pg-action=start]')
   await p.evaluate(()=>{ // arm and acknowledge the listener BEFORE Playwright dispatches the key
    window.__jumpPerf=new Promise(ok=>{let prev=0,count=0,scope=0,lag=null;const gaps=[]
      const handler=e=>{if(e.code==='Space'){const t=performance.now();requestAnimationFrame(()=>lag=performance.now()-t)}}
      window.addEventListener('keydown',handler,true)
      const tick=t=>{if(prev)gaps.push(t-prev);else scope=t;prev=t;count++
       if(t-scope<2150){requestAnimationFrame(tick);return}window.removeEventListener('keydown',handler,true);gaps.sort((a,b)=>a-b)
       ok({frames:count,fps:Math.round((count-1)*1000/(t-scope)*10)/10,p90FrameMs:gaps[Math.floor(gaps.length*.9)],inputToRafMs:lag})};requestAnimationFrame(tick)})
   })
   await p.keyboard.down('Space');await p.waitForTimeout(490);await p.keyboard.up('Space');const performanceStats=await p.evaluate(()=>window.__jumpPerf)
   await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:02Z'))
   const cdp=await p.context().newCDPSession(p),samples=[]
   for(let i=0;i<32;i++){
    await p.evaluate(seed=>window.__PLAYGROUND_DEBUG__.restart({seed}),i+600)
    await p.clock.runFor(11200) // no fake win: unobstructed real timeouts exercise full teardown/restart at >5 min sim.
    const stats=await nowState(p);if(stats.reason!=='timeout')throw Error('Bad idle end: '+JSON.stringify(stats))
    if([0,10,20,31].includes(i)){await cdp.send('HeapProfiler.collectGarbage');const heap=await cdp.send('Runtime.getHeapUsage')
     samples.push({round:i+1,geomsCached:stats.view.landmarks,dom:await p.locator('*').count(),heapBytes:heap.usedSize})}
   }
   await cdp.detach()
   const report={...performanceStats,samples,simulatedMs:32*11200,gameClock:'Playwright fake clock only for 32 idle rounds; first 2.15s rAF/input measured against real wall clock'}
   await trial.json('quality-'+label,report);console.log(JSON.stringify(report));if(performanceStats.fps<40||performanceStats.inputToRafMs==null||performanceStats.inputToRafMs>50)throw Error('Input/FPS gate')
  }finally{await trial.close()}
 }else if(cmd==='gallery'||cmd==='video'){
  const v=VIEWPORTS[first],video=cmd==='video',trial=await openTrial(browser,{gameId:'jump_out_hbut',url:addr+(first%2?'&theme=light':'&theme=dark'),viewport:v,record:video})
  const p=trial.page,t0=Date.now(),pageErrors=[]
  p.on('pageerror',e=>pageErrors.push(e.message))
  try{
   await waitPage(p);await p.waitForTimeout(100);const guard=await attachBoundsGuard(p)
   await trial.screenshot(label+'-start');await select(p,'[data-pg-action=start]')
   // physical touch validates gesture routing without a fabricated score; then pause using real keyboard.
   const {x,y}=await point(p,sel);if(v[0]<1000){const c=await p.context().newCDPSession(p);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await p.waitForTimeout(110);await c.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});await c.detach();if((await nowState(p)).phase==='paused')await select(p,'[data-pg-action=resume]')}
   await p.keyboard.press('Escape');await p.locator('[data-pg-overlay=pause]').waitFor({timeout:2500});await trial.screenshot(label+'-pause');await select(p,'[data-pg-action=resume]')
   let row=await scene(trial,'expert',first,{clock:false,shot:true})
   await trial.screenshot(label+'-result');await select(p,'[data-pg-action=leaderboard]');await trial.screenshot(label+'-leaderboard')
   await select(p,'[data-pg-action=close-board]')
   if(video){while(Date.now()-t0<15400){await select(p,'[data-pg-action=restart]');await scene(trial,'expert',first,{clock:false});}}
   const samples=await guard.stop();if(pageErrors.length)throw Error(JSON.stringify(pageErrors));const metrics={v,row,samples,errors:pageErrors,wallMs:Date.now()-t0,state:await nowState(p)}
   await trial.json(label+'-metrics',metrics);console.log(JSON.stringify({v,row,samples,wallMs:metrics.wallMs,errors:pageErrors}))
  }finally{const vfile=await trial.close();if(vfile)console.log('Video:',vfile,(await stat(vfile)).size)}
 }else throw Error('Unknown cmd')
}finally{clearTimeout(timeout);await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
