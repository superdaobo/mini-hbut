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
const dir=path.join(proj,'dist'), id='clumsy_bird_hbut',round=Number(process.argv[2]||1),batch=process.argv[3]||'seeds'
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}
const server=http.createServer(async(q,r)=>{try{const u=new URL(q.url,'http://127.0.0.1'),p=path.resolve(dir,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)))
  if(!p.startsWith(dir+path.sep))throw Error();const body=await fs.readFile(p);r.setHeader('content-type',types[path.extname(p)]||'application/octet-stream');r.end(body)}catch{r.writeHead(404).end()}})
await new Promise((ok,fail)=>server.once('error',fail).listen(33140+round*12+(batch==='evidence'?1:batch==='bounds'?2:0),'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port+'/?debug=1&container=miniapp'
const browser=await openBrowser(),state=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
const assets=await fs.readdir(path.join(dir,'assets')),js=assets.find(x=>x.endsWith('.js'))
const hash=createHash('sha256').update(await fs.readFile(path.join(dir,'assets',js))).digest('hex').slice(0,20)
let timeout=setTimeout(()=>{console.error('60s playtest budget');process.exit(2)},57000)
const folder=evidencePath(id);await fs.mkdir(folder,{recursive:true})
const center=b=>({x:b.x+b.w/2,y:b.y+b.h/2})
async function seedTrial(trial,seed,style,guard){
  const {page:p}=trial,ms={blind:175,clumsy:300,expert:80,idle:300}[style]
  await p.evaluate(seed=>window.__PLAYGROUND_DEBUG__.restart({seed,mode:'free'}),seed)
  const bot=new PlayerBot(p,{seed,delay:ms,errorRate:style==='clumsy'?.10:0})
  const startBox=await p.locator('#action').boundingBox();await p.mouse.click(startBox.x+startBox.width/2,startBox.y+startBox.height/2)
  let actions=0,wasHeld=false,holdFor=0,heldAt=0,spent=0;const input=[]
  for(let i=0;i<420;i++){
    const s=await state(p);if(s.phase==='result')break
    const gate=s.gates.find(g=>g.x+g.w/2>=s.player.x-9)||s.gates.at(-1)
    const target=style==='blind'?(215+Math.sin(s.t*.9)*24):style==='clumsy'?gate.y+10:gate.ringY
    // Capped expert observation horizon is censored (reported separately), never a forced result.
    if(s.t>=22)break
    if(style!=='idle'){
      const look=(style==='expert'?.12:style==='clumsy'?.11:.07)
      const should=s.player.y+Math.max(0,s.player.vy)*look>target+(style==='expert'?6:14)
      if(wasHeld && s.t-heldAt>=holdFor){await p.keyboard.up('Space');wasHeld=false}
      if(!wasHeld&&should){
        if(style==='expert' && s.gatesPassed%4===1 && s.coolLeft<=0 && s.t>3 && gate.x-s.player.x<100 && gate.x>s.player.x+33){
          await p.keyboard.down('Space');wasHeld=true;holdFor=.49;heldAt=s.t;input.push([+s.t.toFixed(2),'hold'])
        }else{await bot.act({kind:'key',key:'Space'});input.push([+s.t.toFixed(2),'lift'])}
        actions++
      }
    }
    await p.evaluate(ms=>window.__PLAYGROUND_DEBUG__.step(ms),ms);spent+=ms
  }
  if(wasHeld)await p.keyboard.up('Space')
  const s=await state(p),log=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())
  if(guard)await guard.check()
  return {seed,style,durationMs:Math.round(s.t*1000),score:s.score,reason:s.phase==='result'?s.reason:'22s-horizon',passed:s.gatesPassed,
    rings:s.rings,dashes:s.dashes,moves:s.moves,actions,input,terminal:s.phase==='result',log:log.slice(-26)}
}
try{
 if(batch==='seeds'){
   const rows=[]
   // All rounds revisit matched seeds for comparability and add 18 new seeds.
   const styles=['blind','clumsy','expert'],seeds=Array.from({length:18},(_,i)=>i+1)
   const jobs=[...seeds.map(s=>({s,style:styles[(s-1)%3]})),...seeds.map(s=>({s:round*100+s,style:styles[(s-1)%3]})),{s:900+round,style:'idle'}]
   const workers=Array.from({length:6},async(_,w)=>{
    const trial=await openTrial(browser,{gameId:id,url:base+'&manual_clock=1',viewport:VIEWPORTS[1]})
    try{await trial.page.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);const guard=await attachBoundsGuard(trial.page)
      try{for(let j=w;j<jobs.length;j+=6){const {s,style}=jobs[j];const row=await seedTrial(trial,s,style,guard);rows.push(row)
          if(j===0||j===1||j===2)await trial.screenshot('r'+round+'-'+style+'-terminal')}
      }finally{await guard.stop()}
    }finally{await trial.close()}
   })
   await Promise.all(workers);rows.sort((a,b)=>a.seed-b.seed)
   const summary={round,hash,chrome:browser.version(),n:rows.length,all:summarize(rows),styles:Object.fromEntries([...styles,'idle'].map(k=>[k,summarize(rows.filter(r=>r.style===k))]))}
   await fs.writeFile(path.join(folder,'r'+round+'-metrics.json'),JSON.stringify({summary,rows},null,2));console.log(JSON.stringify(summary))
 }else if(batch==='soak'){
   const t=await openTrial(browser,{gameId:id,url:base+'&manual_clock=1',viewport:VIEWPORTS[1]})
   try{const p=t.page,cdp=await p.context().newCDPSession(p);await cdp.send('Performance.enable');const snapshots=[],bot=new PlayerBot(p,{delay:80,seed:219});let elapsed=0,tries=0,actions=0
     while(elapsed<300000){await p.evaluate(seed=>window.__PLAYGROUND_DEBUG__.restart({seed}),600+tries++);await p.keyboard.press('Space');let prior=0
       while(elapsed<300000){const s=await state(p);elapsed+=(s.t-prior)*1000;prior=s.t;if(s.phase==='result')break
         const g=s.gates.find(g=>g.x+g.w/2>=s.player.x-9)||s.gates.at(-1);if(s.player.y+Math.max(0,s.player.vy)*.12>g.ringY+6){await bot.act({kind:'key',key:'Space'});actions++}
         await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.step(120))
         if(snapshots.length<=Math.floor(elapsed/60000)){await cdp.send('HeapProfiler.collectGarbage');const metrics=await cdp.send('Performance.getMetrics')
           snapshots.push({atSimMs:Math.round(elapsed),heap:metrics.metrics.find(x=>x.name==='JSHeapUsedSize').value,dom:await p.evaluate(()=>document.getElementsByTagName('*').length),gates:s.gates.length})}
       }
     }
     const data={hash,clock:'fixed simulation time; real Playwright keys; same page',elapsed:Math.round(elapsed),tries,actions,snapshots};await t.json('soak-5m-simulation',data);console.log(JSON.stringify(data))
   }finally{await t.close()}
 }else if(batch==='hooks'){
   const trial=await openTrial(browser,{gameId:id,url:base+'&manual_clock=1',viewport:VIEWPORTS[1]})
   try{const p=trial.page;const predicates=['moves>=1','distance>=15','score>=8','combo>=1','level>=2','player.y<210'];const found=[]
     for(const predicate of predicates){await p.evaluate(predicate=>{const d=window.__PLAYGROUND_DEBUG__;window.__probeOff?.();window.__probeResult=null;window.__probeOff=d.onBreakpoint(e=>{window.__probeResult=e.predicateId});d.setBreakpoint(predicate)},predicate)
       await seedTrial(trial,503,'expert');const hit=await p.evaluate(()=>window.__probeResult);if(hit!==predicate)throw Error('Missed '+predicate);found.push(hit)}
     const methods=await p.evaluate(()=>Object.keys(window.__PLAYGROUND_DEBUG__))
     await trial.json('breakpoints',{hash,predicates:found,methods});console.log(JSON.stringify({predicates:found,methods}))
   }finally{await trial.close()}
 }else if(batch==='bounds'){
   const rows=await Promise.all(VIEWPORTS.map(async(viewport,i)=>{
     const t=await openTrial(browser,{gameId:id,url:base+'&manual_clock=1'+(i%2?'&theme=light':''),viewport})
     try{const p=t.page;await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);const g=await attachBoundsGuard(p)
       try{await t.screenshot('bounds-'+viewport[0]+'-start');await g.check()
         await p.keyboard.press('Space');await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.step(200));await g.check();await p.keyboard.press('Escape');await g.check()
         if((await state(p)).phase!=='paused')throw Error('Escape did not pause')
         const b=await p.locator('[data-pg-action=resume]').boundingBox();await p.mouse.click(b.x+b.width/2,b.y+b.height/2)
         if(i<3){const c=await p.locator('#action').boundingBox();await p.touchscreen.tap(c.x+c.width/2,c.y+c.height/2)}
         await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.step(8000));await g.check()
         if((await state(p)).phase!=='result')throw Error('Missing collision result')
         await t.screenshot('bounds-'+viewport[0]+'-result');await p.locator('[data-pg-action=leaderboard]').click()
         await g.check();return {viewport:viewport.slice(0,2),samples:await g.stop(),violations:0}
       }catch(e){await g.stop();throw e}
     }finally{await t.close()}
   }));await fs.writeFile(path.join(folder,'bounds.json'),JSON.stringify({hash,rows},null,2));console.log(JSON.stringify(rows))
 }else if(batch==='evidence'){
   const t=await openTrial(browser,{gameId:id,url:base,viewport:VIEWPORTS[1],record:round>=4});const p=t.page
   try{await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);const guard=await attachBoundsGuard(p);await t.screenshot('r'+round+'-start')
     const cdp=await p.context().newCDPSession(p);await cdp.send('Performance.enable');const perf=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter(x=>['JSHeapUsedSize','Nodes','TaskDuration','ScriptDuration','LayoutCount','Documents'].includes(x.name)).map(x=>[x.name,x.value]));
     const initial=await p.evaluate(()=>document.getElementsByTagName('*').length);let after1,perf1
     for(let i=0;i<20;i++){await p.evaluate(i=>window.__PLAYGROUND_DEBUG__.restart({seed:i}),i);await p.keyboard.press('Space');await p.keyboard.press('Escape');if(!i){after1=await p.evaluate(()=>document.getElementsByTagName('*').length);perf1=await perf()}}
     const perf20=await perf()
     const after=await p.evaluate(()=>document.getElementsByTagName('*').length)
     await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:803}));await p.keyboard.press('Space')
     const start=Date.now(),bot=new PlayerBot(p,{delay:80,seed:803});let still=0,tries=1,peak=0,n=0,startR=0,renders=0,activeMs=0,lastS,paused=false
     while(Date.now()-start<17000){
       const s=await state(p);if(s.phase==='result'){await p.locator('[data-pg-action=restart]').click();tries++;lastS=undefined;continue}
       if(Date.now()-start>=still*1000){await t.screenshot('r'+round+'-sequence-'+String(still++).padStart(2,'0'))}
       if(s.score>peak){peak=s.score;await t.screenshot('r'+round+'-peak')}
       if(!paused&&Date.now()-start>4500){await p.keyboard.press('Escape');await t.screenshot('r'+round+'-pause');await guard.check();await p.locator('[data-pg-action=resume]').click();paused=true}
       const g=s.gates.find(x=>x.x+x.w/2>s.player.x-9)||s.gates.at(-1)
       if(s.player.y+Math.max(0,s.player.vy)*.15>g.ringY+5)await bot.act({kind:'key',key:'Space'})
       if(lastS&&s.t>=lastS.t){activeMs+=(s.t-lastS.t)*1000;renders+=s.renders-lastS.renders}lastS=s;n++
       await p.waitForTimeout(65)
     }
     let s=await state(p);if(s.phase==='playing')await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__.getState().phase==='result',{},{timeout:6000})
     await t.screenshot('r'+round+'-result');await p.locator('[data-pg-action=leaderboard]').click();await t.screenshot('r'+round+'-board')
     await guard.check();const evidence={hash,round,attempts:tries,peak,inputChecks:n,sequenceFrames:still,spanMs:Date.now()-start,
       approximateRenderHz:Math.round(1000*renders/Math.max(1,activeMs)),domIntro:initial,domPausedAfter1:after1,domPausedAfter20:after,performanceAfter1:perf1,performanceAfter20:perf20,performanceFinal:await perf(),samples:await guard.stop(),
       events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())}
     await t.json('r'+round+'-wall',evidence);console.log(JSON.stringify({...evidence,events:evidence.events.length}))
   }finally{const video=await t.close();if(video)await fs.rename(video,path.join(folder,'r'+round+'-'+hash+'-flight.webm'))}
 }else throw Error('Unknown stage')
}finally{clearTimeout(timeout);await browser.close();server.closeAllConnections();await new Promise(ok=>server.close(ok))}
