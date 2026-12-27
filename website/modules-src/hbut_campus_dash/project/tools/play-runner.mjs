import {createServer} from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const dist=fileURLToPath(new URL('../dist/',import.meta.url)),kit=process.env.FOX_PLAYTEST_KIT?pathToFileURL(path.resolve(process.env.FOX_PLAYTEST_KIT)+path.sep):new URL('../../../../../tools/playtest/',import.meta.url)
const {openBrowser,openTrial,VIEWPORTS,makeRandom,summarize}=await import(new URL('player-bot.mjs',kit)),{attachBoundsGuard}=await import(new URL('bounds-guard.mjs',kit))
const [cmd='batch',label='trial',start='1',cnt='4']=process.argv.slice(2),first=Number(start),count=Number(cnt)
const s=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost'),p=path.resolve(dist,'.'+url.pathname.replace(/\/$/,'/index.html'))
 if(!p.startsWith(path.resolve(dist)+path.sep))return res.writeHead(404).end();res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html');res.end(await readFile(p))}catch{res.writeHead(404).end()}})
await new Promise((ok,fail)=>{s.once('error',fail);s.listen(0,'127.0.0.1',ok)})
const browser=await openBrowser(),url='http://127.0.0.1:'+s.address().port+'/?debug=1&container=miniapp'
const timeout=setTimeout(()=>{console.error('Hard time budget');void browser.close().finally(()=>process.exit(124))},55000)
const st=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState()),waitPage=p=>p.waitForFunction(()=>document.querySelector('#app')?.dataset.mapReady==='true'&&window.__PLAYGROUND_DEBUG__?.getHitboxes().length>=2,{}, {timeout:5000})
const click=async(p,k)=>{const b=await p.locator('[data-pg-action="'+k+'"]').boundingBox();if(!b)throw Error('Missing '+k);await p.mouse.click(b.x+b.width/2,b.y+b.height/2)}
async function sim(p){await p.emulateMedia({reducedMotion:'reduce'});await p.clock.install({time:new Date('2026-01-01T00:00:00Z')});await p.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))}
async function control(p,a,how){
 if(how==='key')return p.keyboard.press({jump:'ArrowUp',slide:'ArrowDown',dash:'KeyD'}[a])
 if(how==='button')return click(p,a)
 const b=await p.locator('.run-field').boundingBox(),x=b.x+b.width*.55,y=b.y+b.height*.73
 if(how==='touch'){if(a==='jump')return p.touchscreen.tap(x,y);const c=await p.context().newCDPSession(p);try{
 await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+(a==='dash'?45:0),y:y+(a==='slide'?27:0)}]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}finally{await c.detach()}return}
 await p.mouse.move(x,y);await p.mouse.down();if(a!=='jump')await p.mouse.move(x+(a==='dash'?50:0),y+(a==='slide'?32:0),{steps:2});await p.mouse.up()
}
// Obstacle positions come from rendered scene elements, not the game's PRNG or future obstacle sequence.
async function observe(p){return p.evaluate(()=>{const d=window.__PLAYGROUND_DEBUG__.getState(),o=[...document.querySelectorAll('#items [data-entity]')].filter(n=>n.dataset.passed!=='true'&&n.dataset.entity.startsWith('gate')&&Number(n.getAttribute('x'))+Number(n.getAttribute('width'))>=117).map(n=>({id:n.dataset.entity,kind:n.dataset.kind,x:Number(n.getAttribute('x')),w:Number(n.getAttribute('width'))})).sort((a,b)=>a.x-b.x)[0];return {phase:d.phase,time:d.time,speed:d.speed,dodges:d.dodges,y:d.player.y,jumps:d.player.jumps,o}})}
async function play(t,mode,seed,{clock=true,how='key',stopAfter=Infinity,photo}={}){
 const p=t.page,r=makeRandom(seed*2099+5),advance=n=>clock?p.clock.runFor(Math.ceil(n)):p.waitForTimeout(Math.ceil(n))
 let j=0,misses=0,actions=0,seen='',did=0,prev=0,second=false,slideTwice=false,photos=0;const decisions=[]
 const ms={blind:165,casual:130,delayed:300,expert:65,idle:350}[mode]
 while(j++<750){const d=await observe(p);if(d.phase!=='playing')break
  const o=d.o;if(o?.id!==seen){seen=o?.id;did=0;second=false;slideTwice=false}
  if(!o||mode==='idle'||d.dodges>=stopAfter){await advance(410);continue}
  const arrival=(o.x-141)/d.speed
  if(arrival>.92){await advance(Math.min(620,(arrival-.75)*1000));continue}
  let a
  const lead=mode==='expert'?.21:mode==='casual'?.24:mode==='blind'?.16:.23
  if(!did&&arrival<=lead){a=o.kind==='awning'?'slide':'jump';if(mode==='blind'&&o.kind==='awning'&&r()<.63)a='jump'
   if(mode==='delayed'&&r()<.10){a=a==='slide'?'jump':'slide';misses++}did=1;prev=d.time}
  else if(did&&o.kind!=='awning'&&!second&&d.jumps===1&&d.time-prev>(mode==='expert'?310:mode==='casual'?385:510)&&o.x+o.w>119){if(mode!=='blind'||r()<.25)a='jump';second=true}
  else if(did&&o.kind==='awning'&&!slideTwice&&d.time-prev>460&&mode!=='blind'){a='slide';slideTwice=true}
  else if(mode==='expert'&&d.dodges>0&&d.dodges%4===0&&arrival>.7){a='dash'}
  if(a){await control(p,a,how);actions++;if(decisions.length<50)decisions.push({at:d.time,id:seen,type:o.kind,a,leadMs:Math.round(arrival*1000)})}
  if(photo&&did&&photos<2&&d.time-prev>100){await t.screenshot(photo+'-action'+ ++photos)}
  await advance(ms)
 }
 const d=await st(p);if(d.phase!=='result')throw Error('No terminal state '+JSON.stringify({seed,mode,time:d.time}))
 return {seed,mode,durationMs:Math.round(d.time),score:d.score,distance:d.distance,reason:d.collisionKind||d.reason,dodges:d.dodges,tickets:d.tickets,combo:d.comboPeak,shieldUsed:d.shieldsUsed,rhythm:d.rhythm,styleBonus:d.styleBonus,actions,misses,decisions}
}
try{
 if(['batch','wall'].includes(cmd)){
 const t=await openTrial(browser,{gameId:'hbut_campus_dash',url,viewport:VIEWPORTS[1]});try{const p=t.page;await waitPage(p);if(cmd==='batch')await sim(p)
 await click(p,'practice');const guard=await attachBoundsGuard(p),rows=[],modes=['blind','delayed','casual','expert']
 for(let i=0;i<count;i++){const seed=first+i;await p.evaluate(v=>window.__PLAYGROUND_DEBUG__.restart({seed:v}),seed)
 const row=await play(t,modes[i%4],seed,{clock:cmd==='batch',how:i%4===0?'pointer':'key'});rows.push(row);await guard.check()
 if(!i){await t.screenshot(label+'-result-'+first);await t.json(label+'-events-'+first,await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()))}}
 const samples=await guard.stop(),all=summarize(rows),byMode=Object.fromEntries(modes.map(k=>[k,summarize(rows.filter(x=>x.mode===k))]));await t.json(label+'-'+first,{all,byMode,samples,rows});console.log(JSON.stringify({all,samples,rows:rows.map(x=>[x.mode,x.score,x.reason])}))
 }finally{await t.close()}
 }else if(cmd==='trace'){
 const t=await openTrial(browser,{gameId:'hbut_campus_dash',url,viewport:VIEWPORTS[1]}),p=t.page;try{await waitPage(p)
 await p.evaluate(()=>{window.__probe={ev:[],long:[],frames:[],marks:[]};const a=window.__probe;new PerformanceObserver(l=>a.long.push(...l.getEntries().map(e=>[Math.round(e.startTime),Math.round(e.duration),e.name]))).observe({type:'longtask',buffered:true})
 let prev=performance.now();const tick=t=>{if(t-prev>30)a.frames.push([Math.round(prev),Math.round(t-prev)]);prev=t;requestAnimationFrame(tick)};requestAnimationFrame(tick);
 for(const type of ['keydown','pointerdown','click'])window.addEventListener(type,e=>{const t=performance.now(),v={type,key:e.code||e.target.dataset.pgAction||'',start:t};a.ev.push(v);queueMicrotask(()=>v.handler=performance.now()-t);requestAnimationFrame(()=>{v.next=performance.now()-t})},true)})
 await click(p,'practice');for(let i=0;i<6;i++){await control(p,i%2?'slide':'jump','key');await p.waitForTimeout(200)}
 const m=await p.evaluate(()=>window.__probe);await t.json(label,m);console.log(JSON.stringify(m))
 }finally{await t.close()}
 }else if(cmd==='quality'||cmd==='prove'){
 const t=await openTrial(browser,{gameId:'hbut_campus_dash',url,viewport:VIEWPORTS[1]}),p=t.page
 try{await waitPage(p)
 if(cmd==='quality'){
 const paint=p.evaluate(()=>new Promise(ok=>document.addEventListener('pointerdown',()=>{const q=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>ok(performance.now()-q)))},{once:true,capture:true})));await click(p,'practice');const openPaintMs=await paint
 await p.evaluate(()=>{window.__runPerf=new Promise(ok=>{let begin,last,lag,n=0;const gaps=[];const key=()=>{const a=performance.now();requestAnimationFrame(()=>{lag??=performance.now()-a})};window.addEventListener('keydown',key,true)
 const f=ts=>{if(begin===undefined)begin=ts;else gaps.push(ts-last);last=ts;n++;if(ts-begin<2100){requestAnimationFrame(f);return}window.removeEventListener('keydown',key,true);gaps.sort((a,b)=>a-b);ok({fps:Math.round((n-1)*10000/(ts-begin))/10,inputMs:lag,p90FrameMs:gaps[Math.floor(gaps.length*.9)]})};requestAnimationFrame(f)})})
 await control(p,'jump','key');const perf=await p.evaluate(()=>window.__runPerf);await sim(p);const dev=await p.context().newCDPSession(p),samples=[];let activeMs=0
 for(let i=0;i<75;i++){await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:321}));await p.clock.runFor(4100);const d=await st(p);activeMs+=d.time;if([0,24,49,74].includes(i)){await dev.send('HeapProfiler.collectGarbage');const h=await dev.send('Runtime.getHeapUsage');samples.push({round:i+1,nodes:await p.locator('*').count(),heap:h.usedSize,phase:d.phase})}}
 const r={openPaintMs,...perf,activeMs,samples};await t.json(label,r);console.log(JSON.stringify(r));if(!Number.isFinite(perf.inputMs)||perf.inputMs>50||perf.fps<40||activeMs<300000)throw Error('performance gate')
 }else{
 await sim(p);await click(p,'practice');await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:24}))
 const preds=['distance>=10','player.y>12','combo>=2','score>=420','level>=2','distance>=177']
 await p.evaluate(x=>{const d=window.__PLAYGROUND_DEBUG__;window.__hits=[];let i=0;d.setBreakpoint(x[i]);d.onBreakpoint(e=>{window.__hits.push(e.predicateId);if(++i<x.length)d.setBreakpoint(x[i])})},preds)
 const row=await play(t,'expert',24,{how:'key'}),hits=await p.evaluate(()=>window.__hits),events=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())
 await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:47}));const b=await p.locator('.run-field').boundingBox(),x=b.x+b.width*.45,y=b.y+b.height*.5;await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y+25,{steps:2});const beforeLift=(await st(p)).slide;await p.mouse.up();await p.clock.runFor(750);const after750=(await st(p)).slide
 await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:92}));const idle=await play(t,'idle',92),r={hits,events,row,idle,beforeLift,after750};await t.json(label,r)
 if(hits.length!==6||row.reason!=='cleared'||idle.durationMs>10000||idle.score||beforeLift<=0||after750<=0)throw Error('unverified breakpoint, gesture, idle or end route');console.log(JSON.stringify({hits,cleared:row.reason,idleMs:idle.durationMs,beforeLift,after750}))
 }
 }finally{await t.close()}
 }else if(cmd==='gallery'||cmd==='video'){
 const v=VIEWPORTS[first],t=await openTrial(browser,{gameId:'hbut_campus_dash',url:url+(first%2?'&theme=light':'&theme=dark'),viewport:v,record:cmd==='video'})
 try{const p=t.page,t0=Date.now(),err=[];p.on('pageerror',e=>err.push(e.message));await waitPage(p);if(cmd==='gallery')await sim(p)
 const g=await attachBoundsGuard(p);await t.screenshot(label+'-intro');await click(p,'practice');await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.restart({seed:24}));await p.keyboard.press('Escape');await t.screenshot(label+'-pause');await click(p,'resume')
 const row=await play(t,'expert',24,{clock:cmd==='gallery',how:v[0]>=1000?'key':'touch',stopAfter:3,photo:label});await t.screenshot(label+'-result');await click(p,'leaderboard');await t.screenshot(label+'-ranking');await click(p,'close-board')
 if(cmd==='video'&&Date.now()-t0<15050){await click(p,'restart');await p.waitForTimeout(15050-(Date.now()-t0))}
 const aux=await p.evaluate(()=>{const box=s=>{const n=document.querySelector(s),r=n.getBoundingClientRect();return {visible:n.getClientRects().length>0,top:r.top,bottom:r.bottom}};return {map:box('.run-line'),note:box('.run-note'),hud:box('[data-pg-hud]'),controls:box('.run-controls')}});if(aux.map.visible&&aux.map.top<aux.hud.bottom-1||aux.note.visible&&aux.note.bottom>aux.controls.top+1)throw Error('Auxiliary card overlap '+JSON.stringify(aux));const samples=await g.stop();if(err.length)throw Error(err.join(';'));await t.json(label+'-metrics',{v,samples,row,err,aux});console.log(JSON.stringify({v,samples,score:row.score,wall:Date.now()-t0}))
 }finally{const v=await t.close();if(v)console.log(v,(await stat(v)).size)}
 }else throw Error('Unknown cmd')
}finally{clearTimeout(timeout);await browser.close();s.closeAllConnections();await new Promise(ok=>s.close(ok))}
