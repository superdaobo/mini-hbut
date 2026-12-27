import assert from 'node:assert/strict'
import path from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {integratedFixture,openOfficial} from './full-arcade-fixture.js'
import {assertBounds,attachBoundsGuard} from '../../../tools/playtest/bounds-guard.mjs'
import {read as pastryRead,choose as pastryChoose} from '../../modules-src/hbut_match3/project/playtest/player.mjs'
import {look as foxLook,choose as foxChoose} from '../../modules-src/hbut_fox_trap/project/playtest/observer.mjs'
import {solve} from '../../modules-src/hbut_parking/project/src/arcade/solver.js'
const ids=process.argv.slice(2),out=process.env.FOX_INTEGRATION_EVIDENCE,dist=process.env.FOX_BUILT_MODULES;if(!out||!dist||!ids.length)throw Error('Set local artifact and evidence directories; list game IDs')
if(ids.includes('hecheng_hugongda'))throw Error('Use full-arcade-legacy-journey.mjs for the naturally long merge round; its 25s stages retain one real browser session.')
const ports=[[375,667],[390,844],[412,915],[768,1024],[1280,800],[320,568]],old=new Set(['hecheng_hugongda','hbut_2048'])
const after=[],fx=await integratedFixture({after:f=>after.push(f)},dist),browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']})
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function trial(id){
 const h=await openOfficial(browser,fx),p=h.page,ev={id,inputs:0,views:[],elapsedPlayingMs:0,rank:'',errors:h.errors,externalRequests:h.third},evidence=path.join(out,'arcade-'+id+'.json');let guard
 try{
 await p.locator('[data-game="'+id+'"]').click();await p.waitForFunction(()=>/正式游玩|好友同屏/.test(document.querySelector('#game-state')?.textContent));const fr=p.frames().find(f=>f.parentFrame()===p.mainFrame());assert(fr);const ff=p.frameLocator('#slot iframe')
 await ff.locator('body').waitFor();const localPt=async(x,y)=>{const o=await p.locator('#slot iframe').boundingBox();return {x:o.x+x,y:o.y+y}},tapXY=async(x,y)=>{const pos=await localPt(x,y);await p.mouse.click(pos.x,pos.y);ev.inputs++}
 const press=async(sel)=>{const x=ff.locator(sel).first();if(!await x.isVisible()||!await x.isEnabled())return false;await x.click({timeout:1200});ev.inputs++;return true},key=async(k)=>{await p.keyboard.press(k);ev.inputs++}
 const get=()=>fr.evaluate(()=>window.__PLAYGROUND_DEBUG__?.getState()),btn=name=>'[data-pg-action="'+name+'"]'
 for(const [w,h] of ports){
  await p.setViewportSize({width:w,height:h});await fr.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const b=await fr.evaluate(()=>{const el=document.querySelector('[data-pg-stage][data-pg-metrics]'),d=window.__PLAYGROUND_DEBUG__,root=document.documentElement;return {viewport:[innerWidth,innerHeight],overflow:root.scrollWidth>innerWidth+1,kit:!!(el&&d),boxes:d?.getHitboxes(),metrics:el&&JSON.parse(el.dataset.pgMetrics),board:document.querySelector('canvas,.game-container,.grid-container')?.getBoundingClientRect().toJSON(),buttons:[...document.querySelectorAll('button')].filter(n=>n.checkVisibility()&&n.getClientRects().length).map(n=>{const r=n.getBoundingClientRect();return [r.width,r.height]})}})
  assert(!b.overflow,id+' horizontal scroll '+w);if(b.kit)assertBounds(b.boxes,b.metrics);else {assert(old.has(id));assert(b.board&&b.board.width>0&&b.board.left>=-1&&b.board.right<=b.viewport[0]+1&&b.board.top>=-1&&b.board.bottom<=b.viewport[1]+1,id+' complete classic board');for(const [w,h] of b.buttons)assert(w>=43.8&&h>=43.8,'classic control has 44px target');ev.boundsSamples=(ev.boundsSamples||0)+1}
  ev.views.push([w,h,b.kit?'kit':'legacy-board']);await p.screenshot({path:path.join(out,id+'-'+w+'.png')})
 }
 await p.setViewportSize({width:390,height:844});await delay(140);if(!old.has(id))guard=await attachBoundsGuard(fr,{intervalMs:180})
 const waitForPlayStart=Date.now();let j=0,done=false,duel=0,parkingLevel=0,carMoves=[]
 const restart=async()=>{if(await press(btn('restart'))){return true}return false}
 const start={hbut_stack:'#drop',jump_out_hbut:btn('start'),clumsy_bird_hbut:'#action',hbut_match3:'#primary',hbut_miner:'#launch',hbut_parking:btn('start'),hbut_memory_match:'#start',hbut_gomoku:btn('friend'),hbut_campus_dash:btn('start'),hbut_fox_trap:'#start'}
 if(start[id]){if(id==='clumsy_bird_hbut')await press('#route');await press(start[id])}else if(id==='hbut_2048'){await ff.locator('body').click({position:{x:8,y:18}})}
 const pending=()=>[...fx.receipts.values()].filter(x=>x.game===id)
 while(Date.now()-waitForPlayStart<41000){
  j++;const elapsed=Date.now()-waitForPlayStart,st=await get();if(!old.has(id)&&st?.phase==='result'){
   if(id==='hbut_parking'&&st.cleared<24&&await press(btn('next')))continue
   if(id==='hbut_gomoku'&&duel>=9&&elapsed>=20000){done=true;break}
   if(elapsed>=20000&&pending().length){done=true;break}
   if(id!=='hbut_parking'&&id!=='hbut_gomoku'){if(await restart()){continue}}}
  if(elapsed>=20000&&pending().length&&(old.has(id)||st?.phase==='result')){done=true;break}
  if(id==='hbut_stack'){if(st?.phase==='intro')await press('#drop');else if(st?.phase==='playing'){await press('#drop');await delay(310)}}
  if(id==='jump_out_hbut'){if(st?.phase==='intro')await press(btn('start'));if(st?.phase==='playing'){const hold=ff.locator(btn('hold'));if(await hold.isVisible()){const b=await hold.boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await delay(380+(j%3)*95);await p.mouse.up();ev.inputs++}await delay(260)}}
  if(id==='clumsy_bird_hbut'){if(st?.phase==='intro')await press('#action');else if(st?.phase==='playing'){if((st.player?.y??0)>235)await press('#action');await delay(110)}}
  if(id==='hbut_miner'){if(st?.phase==='intro')await press('#launch');else if(st?.phase==='playing'){await press('#launch');await delay(j%4===0?240:400)}}
  if(id==='hbut_match3'){if(st?.phase==='intro')await press('#primary');if(st?.phase==='playing'){const o=await pastryRead(fr);if(!o.busy){const m=pastryChoose(o,'expert',Math.random);if(m){const [a,b]=m;await tapXY(o.boxes[a].x,o.boxes[a].y);await tapXY(o.boxes[b].x,o.boxes[b].y)}}await delay(310)}}
  if(id==='hbut_memory_match'){if(st?.phase==='intro')await press('#start');if(st?.phase==='playing'){const obs=await fr.evaluate(()=>[...document.querySelectorAll('.stamp')].map((n,i)=>({i,matched:n.classList.contains('done')||n.classList.contains('matched'),face:n.classList.contains('up')||n.classList.contains('flipped'),disabled:n.disabled,name:n.className})));const avail=obs.filter(v=>!v.disabled&&!v.matched&&!v.face),picked=avail[Math.floor(Math.random()*avail.length)];if(picked){const n=ff.locator('.stamp').nth(picked.i);if(await n.isEnabled()){await n.click({timeout:800});ev.inputs++}}await delay(250)}}
  if(id==='hbut_fox_trap'){if(st?.phase==='intro')await press('#start');else if(st?.phase==='between'){if(elapsed>=19600)await press('#bank');else await press('#start')}else if(st?.phase==='playing'){const o=await foxLook(fr);if(!o.locked){const v=foxChoose(o,'expert',Math.random);if(v)await tapXY(v.x,v.y)}await delay(500)}}
  if(id==='hbut_gomoku'&&duel<9){const pairs=[[3,6],[2,9],[4,6],[3,9],[5,6],[4,9],[6,6],[5,9],[7,6]],pt=pairs[duel],box=(await fr.evaluate(()=>window.__PLAYGROUND_DEBUG__.getHitboxes().filter(x=>x.kind==='cell')))[pt[1]*15+pt[0]];await tapXY(box.x+box.w/2,box.y+box.h/2);duel++;await delay(2200)}
  if(id==='hbut_campus_dash'){if(st?.phase==='intro')await press(btn('start'));if(st?.phase==='playing'){const o=await fr.evaluate(()=>[...document.querySelectorAll('#items [data-entity]')].map(n=>({kind:n.dataset.kind,x:+n.getAttribute('x'),w:+n.getAttribute('width'),passed:n.dataset.passed==='true',gate:n.dataset.entity.startsWith('gate')})).filter(n=>n.gate&&!n.passed&&n.x+n.w>117).sort((a,b)=>a.x-b.x)[0]);if(o&&o.x<231&&o.x>120){if(/umbrella|low/.test(o.kind))await key('ArrowDown');else if(!st.player.y||st.player.jumps===0)await key('ArrowUp')}await delay(55)}}
  if(id==='hbut_parking'&&st?.phase==='playing'){
    if(parkingLevel!==st.level||!carMoves.length){const sol=solve(st.spec,st.pose,80000);assert(sol?.moves?.length,'visible parking puzzle should be solvable');carMoves=sol.moves.slice();parkingLevel=st.level}
    const m=carMoves.shift(),n=ff.locator('.lot-car').nth(m.i),r=await n.boundingBox(),axes=st.spec[m.i],unit=(axes.axis==='h'?r.height:r.width);const x=r.x+r.width/2,y=r.y+r.height/2;await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+(axes.axis==='h'?m.d*unit:0),y+(axes.axis==='v'?m.d*unit:0),{steps:2});await p.mouse.up();ev.inputs++;await delay(40)
  }else if(id==='hbut_parking'&&st?.phase==='result'&&st.cleared<24){const n=ff.getByRole('button',{name:/下一/}).first();if(await n.isVisible()){await n.click();ev.inputs++}}
  if(id==='hbut_2048'){for(let i=0;i<8;i++)await key(['ArrowUp','ArrowLeft','ArrowDown','ArrowRight'][Math.random()*4|0]);await delay(55)}

  await delay(8)
 }
 ev.elapsedPlayingMs=Date.now()-waitForPlayStart;ev.receipts=pending();ev.terminal=await get();if(guard){ev.boundsSamples=await guard.stop();guard=null}
 await p.screenshot({path:path.join(out,id+'-finish.png')});assert(done&&ev.elapsedPlayingMs>=20000&&ev.inputs>=4,'no genuine terminal receipt in time; inputs='+ev.inputs+', terminal='+JSON.stringify({phase:ev.terminal?.phase,level:ev.terminal?.level,moves:ev.terminal?.moves,receipt:ev.receipts.length}))
 if(id==='hbut_gomoku'){assert.equal(ev.receipts.length,0);assert.equal(ev.terminal.phase,'result')}else assert(ev.receipts.length>0)
 await p.locator('#game-back').click();await delay(240);const leave=p.locator('#leave');if(!await leave.isVisible()){const b=ff.locator('[data-pg-action=exit]');if(await b.isVisible())await b.click()}if(await leave.isVisible())await leave.click()
 await p.evaluate(()=>{location.hash=''});if(await p.locator('#player').isVisible()){if(await leave.isVisible())await leave.click();else await p.locator('#game-back').click();await delay(200);if(await leave.isVisible())await leave.click()}
 // Reload the authenticated lobby in this same document only; never manufacture a session or a score.
 if(id==='hbut_gomoku'){assert(!await p.locator('#rank-game option[value=hbut_gomoku]').count());ev.rank='duel excluded'}else{await p.locator('#rank-game').selectOption(id);await p.locator('#refresh').click();if(['hbut_fox_trap','hbut_campus_dash'].includes(id)){await p.waitForFunction(()=>document.querySelector('#rank-status').textContent.includes('暂未开放'));ev.rank='verified board unavailable (501 policy), no substitute'}else{const expected=Math.max(...ev.receipts.map(x=>x.score));if(expected>0)await p.waitForFunction(n=>document.querySelector('#ranking')?.textContent.includes(String(n)),expected);ev.rank='official fixture leaderboard refreshed: '+expected}}
 assert.deepEqual(h.errors,[]);assert.deepEqual(h.third,[]);ev.ok=true
 }catch(e){ev.error=e.message;ev.failureReceipts=[...fx.receipts.values()].filter(x=>x.game===id);ev.serverActions=fx.events.filter(x=>x.id===id).map(x=>x.path);console.error(id,ev.error);process.exitCode=1}
 finally{if(guard)try{ev.boundsSamples=await guard.stop()}catch(e){ev.guardError=e.message;ev.ok=false;process.exitCode=1}try{await p.screenshot({path:path.join(out,id+'-last.png')})}catch{}await writeFile(evidence,JSON.stringify(ev,null,2));await h.context.close();console.log(id,ev.ok||false,ev.inputs,ev.elapsedPlayingMs,ev.rank,ev.guardError||'')}
}
try{await mkdir(out,{recursive:true});await Promise.all(ids.map(trial))}finally{await browser.close();for(const fn of after.reverse())await fn()}
