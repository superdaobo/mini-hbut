import assert from 'node:assert/strict'
import {openBrowser,openTrial,makeRandom} from '../../../../../tools/playtest/player-bot.mjs'
import {Notebook,observe} from './observer.mjs'
const id='hbut_memory_match',base=process.env.MEMORY_TEST_URL||'http://127.0.0.1:43975',prefix=process.argv[2]||'final',br=await openBrowser()
async function one(n){
 const date=n<2?'2026-12-27T02:00:00Z':'2026-12-28T02:00:00Z'
 const tr=await openTrial(br,{gameId:id,url:base+'/?debug=1&seed='+(123+n)+'&container=miniapp'}),p=tr.page,brain=new Notebook('expert',makeRandom(11))
 try{
 await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);await p.clock.install({time:new Date(date)});await p.clock.pauseAt(new Date(Date.parse(date)+1000))
 const tap=async sel=>{const b=await p.locator(sel).boundingBox();await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2)},state=()=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState()),step=ms=>p.evaluate(v=>window.__PLAYGROUND_DEBUG__.step(v),ms)
 await tap('#mode');await tap('#start');const st=await state();assert.equal(st.timeLeft,60)
 const reveal=[]
 for(let i=0;i<2;i++){let o=await observe(p),s=o.slots[i];await p.touchscreen.tap(s.x,s.y);o=await observe(p);reveal.push(o.slots[i].face);brain.update(o)}
 let lifecycle
 if(!n){
   const alt=await p.context().newPage();await alt.bringToFront();await new Promise(r=>setTimeout(r,200))
   if((await state()).phase==='paused')lifecycle='native-tab-switch'
   else{ // Some headless builds keep every page visible. Exercise the DOM lifecycle handler, not the game state.
     await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))});lifecycle='simulated-document-hidden'
   }
   const before=await state();assert.equal(before.phase,'paused');await step(3000);const after=await state();assert.equal(before.timeLeft,after.timeLeft);assert.equal(before.lock,after.lock)
   await alt.close();await p.bringToFront();if(lifecycle==='simulated-document-hidden')await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
   await tap('[data-pg-action=resume]')
 }
 if(n===0){for(let i=0;i<420;i++){const o=await observe(p);if(o.phase==='result')break;brain.update(o)
   if(o.locked){await step(220);continue}const v=brain.choose(o);await step(345);if((await state()).phase==='result')break
   await p.touchscreen.tap(v.x,v.y);brain.update(await observe(p));await step(90)}
   const final=await state();assert.equal(final.elapsedMs,60000);assert.equal(final.phase,'result');assert(final.pages>=1);await tr.json(prefix+'-daily-finish',{initial:st,final,lifecycle,reveal})
 }
 return {day:st.day,seed:st.seed,reveal,lifecycle}
 }finally{await tr.close()}}
try{const result=await Promise.all([0,1,2].map(one));assert.equal(result[0].seed,result[1].seed);assert.deepEqual(result[0].reveal,result[1].reveal);assert.notEqual(result[0].seed,result[2].seed)
 console.log(JSON.stringify(result))}finally{await br.close()}
