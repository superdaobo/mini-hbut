import assert from 'node:assert/strict'
import path from 'node:path'
import {rename} from 'node:fs/promises'
import {openBrowser,openTrial,VIEWPORTS} from '../../../../../tools/playtest/player-bot.mjs'
import {attachBoundsGuard} from '../../../../../tools/playtest/bounds-guard.mjs'
import {dramatic,tap,st} from './proofs.mjs'
const idx=Number(process.argv[2]),vp=VIEWPORTS[idx],rec=idx===1,gameId='hbut_fox_trap',base=process.env.FOX_TEST_URL||'http://127.0.0.1:43976',tag='v'+vp[0]+'x'+vp[1],f=dramatic()
const br=await openBrowser(),tr=await openTrial(br,{gameId,url:base+'/?debug=1&container=miniapp&seed='+f.seed+'&theme='+(idx===3?'light':'dark'),viewport:vp,record:rec}),p=tr.page,begin=Date.now(),errors=[]
p.on('pageerror',e=>errors.push(e.message));const go=sel=>tap(p,p.locator(sel),vp[0]<1000),state=()=>st(p);let guard
async function shot(k){await guard.check();await tr.screenshot(tag+'-'+k)}
try{await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__&&document.querySelectorAll('.hex').length===37);guard=await attachBoundsGuard(p,{expectedCells:37,intervalMs:140})
 for(let k=0;k<f.stage;k++)await go('#next');await shot('01-intro');await go('#start');await shot('02-playing')
 const cells=await p.locator('.hex').evaluateAll(ns=>ns.map(b=>{const r=b.getBoundingClientRect();return [b.dataset.q+':'+b.dataset.r,r.width,r.height]}))
 assert.equal(new Set(cells.map(x=>x[0])).size,37);const minCell=Math.min(...cells.flatMap(x=>x.slice(1)));assert(minCell>=44,'cell under 44: '+minCell)
 await p.evaluate(()=>{const list=['moves>=1','turn>=1','level>=8','player.x<311','combo>=1'],d=window.__PLAYGROUND_DEBUG__;window.gardenBreaks=[];d.setBreakpoint(list.shift());d.onBreakpoint(e=>{window.gardenBreaks.push(e.predicateId);if(list.length)d.setBreakpoint(list.shift())})})
 let peak=false,paused=false,usedSmoke=false
 for(let n=0;n<f.path.length;n++){const before=await state();assert.equal(before.phase,'playing')
  if(before.smoke){peak=true;await shot('03-peak')}
  if(!paused&&n>=1){if(vp[0]>=1000)await p.keyboard.press('Escape');else await go('[data-pg-action=pause]')
   await p.getByRole('dialog',{name:'歇一口茶'}).waitFor({timeout:4000});const a=await state();await p.waitForTimeout(rec?750:220);assert.equal((await state()).elapsedMs,a.elapsedMs);await shot('04-pause');await go('[data-pg-action=resume]');paused=true}
  if(rec){if(n===f.path.length-1){await go('#hint');await p.waitForTimeout(Math.max(0,15800-(Date.now()-begin)))}else await p.waitForTimeout(1380)}
  await go('.hex[data-id="'+f.path[n]+'"]');await p.waitForFunction(()=>!window.__PLAYGROUND_DEBUG__.getState().thinking,{},{timeout:3000})
  usedSmoke||=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog().some(e=>e.type==='hop'&&e.data.smoke))
 }
 assert(peak&&paused&&usedSmoke);assert.equal((await state()).phase,'between');await go('#bank');await p.waitForTimeout(250);await shot('05-result')
 const score=await state();assert.equal(score.phase,'result');assert.equal(score.cleared,1);const samples=await guard.stop();guard=null;const breaks=await p.evaluate(()=>window.gardenBreaks)
 assert.equal(new Set(breaks).size,5);assert.deepEqual(errors,[]);await tr.json(tag+'-bounds',{viewport:vp,passes:samples,violations:0,cells:cells.length,minCell,usedSmoke,breaks,final:score,errors});console.log(tag,samples,'0 violations',minCell,breaks.length)
}finally{try{await guard?.stop()}finally{const v=await tr.close();if(v)await rename(v,path.join(tr.dir,tag+'-live.webm'));await br.close()}}
