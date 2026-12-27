import assert from 'node:assert/strict'
import path from 'node:path'
import {rename} from 'node:fs/promises'
import {openBrowser,openTrial,VIEWPORTS,makeRandom} from '../../../../../tools/playtest/player-bot.mjs'
import {attachBoundsGuard} from '../../../../../tools/playtest/bounds-guard.mjs'
import {read,choose} from './player.mjs'
const idx=Number(process.argv[2]),v=VIEWPORTS[idx],rec=idx===1,id='hbut_match3',base=process.env.MATCH_TEST_URL||'http://127.0.0.1:43974',start=Date.now(),rng=makeRandom(7003)
const br=await openBrowser(),tr=await openTrial(br,{gameId:id,url:base+'/?debug=1&container=miniapp&seed=7003&theme='+(idx===3?'light':'dark'),viewport:v,record:rec}),p=tr.page,tag='v'+v[0]+'x'+v[1],errors=[]
p.on('pageerror',e=>errors.push(e.message));let guard
const hit=async n=>{const b=await n.boundingBox();assert(b);if(v[0]<1000)await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);else await p.mouse.click(b.x+b.width/2,b.y+b.height/2)}
const shot=async s=>{await guard.check();await tr.screenshot(tag+'-'+s)}
const state=()=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
const arm=id=>p.evaluate(s=>window.__PLAYGROUND_DEBUG__.setBreakpoint(s),id)
async function exchange(){
 await p.waitForFunction(()=>{const s=window.__PLAYGROUND_DEBUG__.getState();return !s.busy||s.phase==='result'},{},{timeout:4500})
 const o=await read(p);if(o.phase==='result')return false;const m=choose(o,'expert',rng);assert(m);const [a,b]=m.map(i=>o.boxes[i])
 if(v[0]<1000){await p.touchscreen.tap(a.x,a.y);await p.touchscreen.tap(b.x,b.y)}
 else{await p.mouse.move(a.x,a.y);await p.mouse.down();await p.mouse.move(b.x,b.y,{steps:6});await p.mouse.up()}
 return true
}
try{
 await p.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__&&document.querySelector('.tile use')?.getAttribute('href')))
 guard=await attachBoundsGuard(p,{intervalMs:140})
 await p.evaluate(()=>{window.matchBreaks=[];window.__PLAYGROUND_DEBUG__.onBreakpoint(b=>window.matchBreaks.push(b.predicateId))})
 await shot('01-intro');await hit(p.locator('#primary'));await shot('02-playing')
 const widths=await p.locator('.tile').evaluateAll(ns=>ns.map(b=>Math.min(b.getBoundingClientRect().height,b.getBoundingClientRect().width)))
 assert(widths.length===36&&Math.min(...widths)>=44,'tiny cell '+Math.min(...widths))
 const initial=await state();await arm('moves>=1');await exchange();await arm('score>=30');await exchange();await arm('turn<'+initial.turn);await exchange()
 await arm('combo>=1');await exchange();let st=await state(),i=0
 while(!Object.values(st.specials).some(x=>x>0)&&st.combo<2&&i++<5){await exchange();st=await state()}assert(st.combo>=2||Object.values(st.specials).some(x=>x>0))
 await shot('03-peak');await arm('level>=0');await hit(p.locator('[data-pg-action=pause]'));await p.getByRole('dialog',{name:'歇一口茶'}).waitFor()
 const frozen=await state();await p.waitForTimeout(rec?850:180);assert.equal((await state()).elapsedMs,frozen.elapsedMs);await shot('04-pause');await hit(p.locator('[data-pg-action=resume]'))
 for(let turn=0;turn<40;turn++){
  if((await state()).phase==='result')break
  if(rec&&Date.now()-start<15800){await p.waitForTimeout(700);if((await state()).phase==='playing'&&await p.locator('#hint').isVisible())await hit(p.locator('#hint'))}
  if(!await exchange())break
 }
 await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__.getState().phase==='result',{},{timeout:6500});await p.waitForTimeout(480);await shot('05-result')
 const n=await guard.stop();guard=null;const breaks=await p.evaluate(()=>window.matchBreaks);assert.equal(new Set(breaks).size,5);assert.deepEqual(errors,[])
 await tr.json(tag+'-bounds',{viewport:v,passes:n,violations:0,minCell:Math.min(...widths),breaks,wallMs:Date.now()-start,final:await state(),errors,events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())});console.log(tag,n,'bounds=0,minCell='+Math.min(...widths).toFixed(1),'breaks='+breaks)
}finally{try{await guard?.stop()}finally{const video=await tr.close();if(video)await rename(video,path.join(tr.dir,tag+'-live.webm'));await br.close()}}
