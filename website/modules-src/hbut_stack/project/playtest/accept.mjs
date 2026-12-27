import assert from 'node:assert/strict'
import path from 'node:path'
import {rename} from 'node:fs/promises'
import {openBrowser,openTrial,VIEWPORTS} from '../../../../../tools/playtest/player-bot.mjs'
import {attachBoundsGuard} from '../../../../../tools/playtest/bounds-guard.mjs'
const idx=Number(process.argv[2]),v=VIEWPORTS[idx],rec=idx===1
const browser=await openBrowser(),base=process.env.STACK_TEST_URL||'http://127.0.0.1:43973'
const trial=await openTrial(browser,{gameId:'hbut_stack',url:base+'/?debug=1&container=miniapp&seed=79&theme='+(idx===3?'light':'dark'),viewport:v,record:rec})
const p=trial.page,tag='v'+v[0]+'x'+v[1],start=Date.now(),mistakes=[]
p.on('pageerror',e=>mistakes.push(e.message));let guard
async function input(selector){const b=await p.locator(selector).boundingBox();assert(b);if(v[0]<1000)await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);else await p.mouse.click(b.x+b.width/2,b.y+b.height/2)}
const screenshot=async name=>{await guard.check();return trial.screenshot(tag+'-'+name)}
async function align(){
  await p.waitForFunction(()=>{
    const x=s=>{const r=document.querySelector(s).getBoundingClientRect();return r.x+r.width/2}
    return Math.abs(x('.marker.active')-x('.marker.goal'))<4
  },{},{polling:'raf',timeout:4200})
  await input('#drop')
  await p.waitForTimeout(145)
}
try{
 await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__&&document.querySelector('.scene').width>200)
 guard=await attachBoundsGuard(p,{intervalMs:140})
 const required=['getState','getHitboxes','getEventLog','getTuning','restart','setSeed','setTimeScale','step','command','setBreakpoint','onBreakpoint','setTuning']
 assert.equal(await p.evaluate(names=>names.every(k=>typeof window.__PLAYGROUND_DEBUG__[k]==='function'),required),true)
 await p.evaluate(()=>{window.__arcadeBreaks=[];window.__PLAYGROUND_DEBUG__.onBreakpoint(info=>window.__arcadeBreaks.push(info.predicateId))})
 await screenshot('01-intro')
 await input('#drop');await screenshot('02-playing')
 const arm=id=>p.evaluate(s=>window.__PLAYGROUND_DEBUG__.setBreakpoint(s),id)
 for (const pred of ['moves>=1','level>=2','score>=300','combo>=1','player.x<100']){
   await arm(pred);await align()
 }
 const reached=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().level);assert(reached>=3,'high point did not come from play')
 await screenshot('03-peak');await input('[data-pg-action=pause]');await p.getByRole('dialog',{name:'歇一口茶'}).waitFor()
 const stopped=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().elapsedMs);await p.waitForTimeout(rec?1000:240)
 assert.equal(await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().elapsedMs),stopped);await screenshot('04-pause')
 await input('[data-pg-action=resume]')
 // Stay in real-time play until the video has 16+ seconds of physical inputs. No debug mutation.
 while(rec&&Date.now()-start<12500)await align()
 await arm('timeLeft<1');await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__.getState().phase==='result',{},{timeout:9000})
 await p.waitForTimeout(450);await screenshot('05-result')
 const samples=await guard.stop();guard=null
 const result=await p.evaluate(()=>({state:window.__PLAYGROUND_DEBUG__.getState(),events:window.__PLAYGROUND_DEBUG__.getEventLog(),breakpoints:window.__arcadeBreaks}))
 await trial.json(tag+'-bounds',{viewport:v,passes:samples,violations:0,elapsedWallMs:Date.now()-start,errors:mistakes,...result})
 assert.deepEqual(mistakes,[]);console.log(tag,'guard_samples='+samples,'reached='+reached,'breakpoints='+result.breakpoints.join(','))
}finally{
 try{await guard?.stop()}finally{const video=await trial.close();if(video)await rename(video,path.join(trial.dir,tag+'-live.webm'));await browser.close()}
}
