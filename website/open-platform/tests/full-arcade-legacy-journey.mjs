// Interactive long-physics test: input "play" to take a bounded 25s segment; "stop" closes.
// No save injection, test clock, game-state mutation or fabricated scores: one untouched live iframe throughout.
import {chromium} from 'playwright-core'
import {integratedFixture,openOfficial} from './full-arcade-fixture.js'
import {createInterface} from 'node:readline'
import {writeFile} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const id='hecheng_hugongda',out=process.env.FOX_INTEGRATION_EVIDENCE,dist=process.env.FOX_BUILT_MODULES
if(!out||!dist)throw Error('Set local artifact and evidence directories first')
const rl=createInterface({input:process.stdin,crlfDelay:Infinity}),after=[],fx=await integratedFixture({after:fn=>after.push(fn)},dist)
const br=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']}),{context,page:p,errors,third}=await openOfficial(br,fx),wait=n=>new Promise(r=>setTimeout(r,n)),ev={id,views:[],segmentPlayingMs:[],acceptedDrops:0,inputs:0,boundsSamples:0,rank:'',errors,externalRequests:third}
const save=()=>writeFile(path.join(out,'arcade-'+id+'.json'),JSON.stringify(ev,null,2))
try{
 await p.locator('[data-game="'+id+'"]').click();await p.waitForFunction(()=>document.querySelector('#game-state')?.textContent.includes('正式游玩'));const fr=p.frames().find(x=>x.parentFrame()===p.mainFrame()),ff=p.frameLocator('#slot iframe');await ff.locator('.current-ball').waitFor()
 const geometry=()=>fr.evaluate(()=>{const w=innerWidth,h=innerHeight,b=document.querySelector('canvas').getBoundingClientRect(),buttons=[...document.querySelectorAll('button')].filter(x=>x.checkVisibility()&&x.getClientRects().length).map(x=>{const r=x.getBoundingClientRect();return {w:r.width,h:r.height,y:r.y,bottom:r.bottom}});return {board:{x:b.left,y:b.top,w:b.width,h:b.height,right:b.right,bottom:b.bottom},w,h,buttons,overflow:document.documentElement.scrollWidth>w+1}})
 for(const [w,h] of [[375,667],[390,844],[412,915],[768,1024],[1280,800],[320,568]]){await p.setViewportSize({width:w,height:h});await wait(220);const g=await geometry(),b=g.board;assert(!g.overflow&&b.w>0&&b.x>=-1&&b.y>=-1&&b.right<=g.w+1&&b.bottom<=g.h+1,'entire classic board visible: '+JSON.stringify({w,h,g}));for(const c of g.buttons)assert(c.w>=43.8&&c.h>=43.8,'classic button hit target '+JSON.stringify(c));ev.views.push([w,h,'classic board/controls']);ev.boundsSamples++;await p.screenshot({path:path.join(out,id+'-'+w+'.png')})}
 await p.setViewportSize({width:390,height:844});await wait(180);console.log('READY send play to take a real-time 25s segment')
 let finish=false;for await(const line of rl){
  if(line.trim()==='stop')break;if(line.trim()!=='play'){console.log('Commands: play / stop');continue}
  const start=Date.now();let count=0
  while(Date.now()-start<25000&&fx.receipts.size===0){
   // Aim at the same edge as one would to build a tall tower. Wait for the genuine next-drop preview.
   const current=ff.locator('.current-ball'),canvas=ff.locator('canvas').first()
   if(await current.isVisible()){const b=await canvas.boundingBox();await p.mouse.click(b.x+b.width*.075,b.y+b.height*.35);ev.inputs++;await wait(65);if(!await current.isVisible()){ev.acceptedDrops++;count++}}
   if(count>0&&count%18===0){count++;await wait(2400)}else await wait(90)
   const b=await geometry();assert(b.board.right<=b.w+1&&b.board.bottom<=b.h+1);ev.boundsSamples++
  }
  ev.segmentPlayingMs.push(Date.now()-start);ev.elapsedPlayingMs=ev.segmentPlayingMs.reduce((n,x)=>n+x,0);ev.receipts=[...fx.receipts.values()].filter(x=>x.game===id);await save()
  console.log('SEGMENT',JSON.stringify({ms:ev.elapsedPlayingMs,acceptedDrops:ev.acceptedDrops,segments:ev.segmentPlayingMs.length,receipts:ev.receipts}))
  if(ev.receipts.length){assert(ev.elapsedPlayingMs>=20000&&ev.acceptedDrops>8);await p.screenshot({path:path.join(out,id+'-finish.png')});await p.locator('#game-back').click();await p.locator('#leave').waitFor();await p.locator('#leave').click();await p.locator('#rank-game').selectOption(id);await p.locator('#refresh').click();const best=Math.max(...ev.receipts.map(x=>x.score));assert(best>0);await p.waitForFunction(n=>document.querySelector('#ranking')?.textContent.includes(String(n)),best);assert.deepEqual(errors,[]);assert.deepEqual(third,[]);ev.rank='official fixture leaderboard refreshed: '+best;ev.ok=true;await save();console.log('PASSED');finish=true;break}
  if(ev.segmentPlayingMs.length>=6)throw Error('No natural terminal after six bounded physical-play segments')
 }
 if(!finish){ev.ok=false;ev.error='Interrupted before natural settlement';await save();process.exitCode=1}
}catch(e){console.error(e.message);ev.ok=false;ev.error=e.message;await save();process.exitCode=1}
finally{rl.close();await context.close();await br.close();for(const fn of after.reverse())await fn()}
