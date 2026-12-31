// Real Chrome, real touch / keyboard. Only the local debug clock is stepped for repeatable soak cohorts;
// no score, position, random result or player action is assigned through debug. All three policies
// read the TWO VISIBLE alignment marks (DOM geometry), not the game's numeric physics or tuning.
import {openBrowser,openTrial,PlayerBot,makeRandom,VIEWPORTS,evidencePath} from '../../../../../tools/playtest/player-bot.mjs'
import {attachBoundsGuard} from '../../../../../tools/playtest/bounds-guard.mjs'
import {writeFile,mkdir,readFile,rename} from 'node:fs/promises'
import path from 'node:path'
const [round='r1',arg='0',count='10']=process.argv.slice(2),start=Number(arg),N=Number(count)
const root=evidencePath('hbut_stack'),base=process.env.STACK_TEST_URL||'http://127.0.0.1:43973'
const browser=await openBrowser()
const step=(p,ms)=>p.evaluate(n=>window.__PLAYGROUND_DEBUG__.step(n),ms)
const cols=async p=>p.evaluate(()=>{
 const box=el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width}}
 const left=box(document.querySelector('.marker.active')),goal=box(document.querySelector('.marker.goal')),d=box(document.querySelector('#drop')),c=box(document.querySelector('.scene'))
 return {x:(left.x-c.x+c.w/2)/c.w,goal:(goal.x-c.x+c.w/2)/c.w,drop:d,cwidth:c.w,
    phase:document.querySelector('[data-pg-hud]')?.dataset.pgPhase,repair:box(document.querySelector('#repair')),canRepair:!document.querySelector('#repair').disabled}
})
async function realDrop(p,bot,o,mode,boxes){await bot.act(mode==='expert'?{kind:'key',key:'Space'}:{kind:'tap',x:o.drop.x,y:o.drop.y},boxes)}
async function cohort(idx){
 const seed=52991+idx*97,mode=['blind','impaired','expert'][idx%3],rng=makeRandom(seed+8)
 const trial=await openTrial(browser,{gameId:'hbut_stack',url:base+'/?debug=1&seed='+seed+'&container=miniapp'}),p=trial.page
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 try{
  await p.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__&&document.querySelector('.scene').width))
  // Freeze only wall clock; keyboard/taps still go through the browser. Local loop.step advances normal fixed updates.
  await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
  const bot=new PlayerBot(p,{seed,delay:0,errorRate:mode==='impaired'?.10:0})
  let o=await cols(p);await p.touchscreen.tap(o.drop.x,o.drop.y)
  let attempts=0,frames=0,prior=null,perShotBias=(rng()-.5)*.06,logshots=[]
  const details=(idx<3)
  if(details)await trial.screenshot(round+'-'+mode+'-start')
  while(frames++<800){
   const tick=mode==='expert'?52:mode==='impaired'?130:105
   await step(p,tick);let v=await cols(p);if(v.phase==='result')break
   if(v.phase!=='playing')throw Error('unexpected phase '+v.phase)
   const velocity=prior===null?0:(v.x-prior)/tick
   const delta=v.x-v.goal,visualWidth=v.cwidth
   const target=mode==='expert'?delta+velocity*65:delta
   const hold=mode==='expert'?(.012+Math.min(.012,Math.abs(velocity)*tick*.30)):mode==='blind'?.082:.092
   if(Math.abs(target+perShotBias)<hold||rng()<(mode==='expert'?.0015:.009)){
    await step(p,mode==='expert'?42+Math.floor(rng()*55):mode==='impaired'?300:75+Math.floor(rng()*200))
    const boxes=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getHitboxes())
    if(v.canRepair&&rng()<(mode==='expert'?.11:.035))await p.touchscreen.tap(v.repair.x,v.repair.y)
    else await realDrop(p,bot,v,mode,boxes)
    attempts++;prior=null;perShotBias=(rng()-.5)*(mode==='expert'?.031:.13)
    if(details && attempts<=8)logshots.push({attempt:attempts,delta:Number(delta.toFixed(4)),visibleWidth:Math.round(visualWidth)})
    if(details&&attempts===3)await trial.screenshot(round+'-'+mode+'-mid')
    await step(p,125)
   }else prior=v.x
  }
  const st=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
  const events=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())
  if(details){await trial.screenshot(round+'-'+mode+'-end');await trial.json(round+'-'+mode+'-trace',{seed,st,events,logshots,errors})}
  if(errors.length)throw Error('browser: '+errors.join(';'))
  return {seed,mode,durationMs:st.elapsedMs,score:st.score,layers:st.level,perfect:st.perfect,repairs:st.repairsUsed,reason:st.phase==='result'?st.reason:'time_censored',attempts,frames}
 }finally{await trial.close()}
}
try{
 await mkdir(root,{recursive:true})
 const values=[]
 for(let i=start;i<start+N;i+=3)values.push(...await Promise.all(Array.from({length:Math.min(3,start+N-i)},(_,j)=>cohort(i+j))))
 await writeFile(path.join(root,round+'-'+start+'.json'),JSON.stringify(values,null,2))
 console.log(round,start,values.map(s=>[s.seed,s.mode,s.layers,s.durationMs,s.reason]))
}finally{await browser.close()}
