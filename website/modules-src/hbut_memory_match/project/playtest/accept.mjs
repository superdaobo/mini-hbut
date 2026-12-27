import assert from 'node:assert/strict'
import path from 'node:path'
import {rename} from 'node:fs/promises'
import {openBrowser,openTrial,VIEWPORTS,makeRandom} from '../../../../../tools/playtest/player-bot.mjs'
import {attachBoundsGuard} from '../../../../../tools/playtest/bounds-guard.mjs'
import {Notebook,observe} from './observer.mjs'
const idx=Number(process.argv[2]),vp=VIEWPORTS[idx],rec=idx===1,level=idx===5?11:6,id='hbut_memory_match',base=process.env.MEMORY_TEST_URL||'http://127.0.0.1:43975',tag='v'+vp[0]+'x'+vp[1],start=Date.now()
const br=await openBrowser(),tr=await openTrial(br,{gameId:id,url:base+'/?debug=1&seed=99232&container=miniapp&theme='+(idx===3?'light':'dark'),viewport:vp,record:rec}),p=tr.page,brain=new Notebook('expert',makeRandom(722)),errors=[]
p.on('pageerror',e=>errors.push(e.message));let guard,peak=false,paused=false
const tap=async el=>{const b=await el.boundingBox();assert(b);if(vp[0]<1000)await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);else await p.mouse.click(b.x+b.width/2,b.y+b.height/2)}
const shot=async k=>{await guard.check();await tr.screenshot(tag+'-'+k)}
const state=()=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
const arm=pred=>p.evaluate(s=>window.__PLAYGROUND_DEBUG__.setBreakpoint(s),pred)
try{
 await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__&&document.querySelector('.stamp'));guard=await attachBoundsGuard(p,{intervalMs:150})
 await p.evaluate(()=>{window.stampBreaks=[];window.__PLAYGROUND_DEBUG__.onBreakpoint(v=>window.stampBreaks.push(v.predicateId))})
 for(let k=0;k<Math.min(level,12-level);k++)await tap(p.locator(level<=6?'#next':'#prev'))
 await shot('01-intro');await tap(p.locator('#start'));await shot('02-playing')
 const boxes=await p.locator('.stamp').evaluateAll(ns=>ns.map(b=>Math.min(b.getBoundingClientRect().width,b.getBoundingClientRect().height)));assert(Math.min(...boxes)>=44)
 assert.equal(await p.locator('.stamp:not(.up) use[href]').count(),0)
 const remaining=['level>=6','moves>=1','score>=100','turn>=1','combo>=1'];await arm(remaining.shift());let prevCount=0,acts=0
 while((await state()).phase==='playing'&&acts<140){const o=await observe(p);brain.update(o)
  const count=await p.evaluate(()=>window.stampBreaks.length);if(count>prevCount&&remaining.length){prevCount=count;await arm(remaining.shift())}
  if(o.swap.length&&!peak){await shot('03-peak');peak=true}
  if(peak&&!paused){if(vp[0]>=1000)await p.keyboard.press('Escape');else await tap(p.locator('[data-pg-action=pause]'))
    await p.getByRole('dialog',{name:'歇一口茶'}).waitFor();const before=await state();await p.waitForTimeout(rec?800:290);assert.equal((await state()).elapsedMs,before.elapsedMs);assert.equal((await state()).timeLeft,before.timeLeft)
    await shot('04-pause');await tap(p.locator('[data-pg-action=resume]'));paused=true;continue}
  if(o.locked){await p.waitForTimeout(65);continue}
  const next=brain.choose(o);if(!next){await p.waitForTimeout(45);continue}
  if(rec&&Date.now()-start<14500)await p.waitForTimeout(315);else await p.waitForTimeout(75)
  if((await state()).phase!=='playing')break
  if(vp[0]<1000)await p.touchscreen.tap(next.x,next.y);else await p.mouse.click(next.x,next.y)
  brain.update(await observe(p));acts++
 }
 await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__.getState().phase==='result',{},{timeout:5000});assert(peak&&paused);await p.waitForTimeout(420);await shot('05-result')
 const n=await guard.stop();guard=null;const bs=await p.evaluate(()=>window.stampBreaks);assert.equal(new Set(bs).size,5);assert.deepEqual(errors,[])
 await tr.json(tag+'-bounds',{viewport:vp,level,cards:boxes.length,minCard:Math.min(...boxes),passes:n,violations:0,breaks:bs,elapsedWallMs:Date.now()-start,actions:acts,final:await state(),errors});console.log(tag,n,'bounds=0, minCard='+Math.min(...boxes).toFixed(1),'breaks='+bs.length)
}finally{try{await guard?.stop()}finally{const video=await tr.close();if(video)await rename(video,path.join(tr.dir,tag+'-live.webm'));await br.close()}}
