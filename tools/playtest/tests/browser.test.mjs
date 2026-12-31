import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {openBrowser,openTrial,VIEWPORTS} from '../player-bot.mjs'
import {attachBoundsGuard} from '../bounds-guard.mjs'
const names=new Set(['index.js','tokens.css','stage.js','hud.js','audio.js','loop.js','debug.js'])
test('actual headless Chrome: six viewports, pointer/key/touch, modal focus, 25 visible cells, negative guard', {timeout:55000}, async t=>{
 const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname,asset=p.slice(5)
   if(p==='/'||p==='/fixture.html'){res.setHeader('Content-Type','text/html;charset=utf-8');res.end(await readFile(new URL('./fixture.html',import.meta.url)));return}
   if(p.startsWith('/kit/')&&names.has(asset)){res.setHeader('Content-Type',asset.endsWith('.js')?'text/javascript':'text/css')
    res.end(await readFile(new URL('../../../website/playground-kit/'+asset,import.meta.url)));return}
   res.writeHead(404).end()}catch{res.writeHead(500).end()}})
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});t.after(()=>{server.closeAllConnections();return new Promise(ok=>server.close(ok))})
 const browser=await openBrowser();t.after(()=>browser.close())
 for(const v of VIEWPORTS)await t.test(v[0]+'x'+v[1],async()=>{
   const record=process.env.PG_RECORD_FIXTURE==='1' && v[0]===390
   const trial=await openTrial(browser,{record,gameId:'playground-kit',url:'http://127.0.0.1:'+server.address().port+'/?debug=1&container=miniapp&theme='+(v[0]===390?'light':'dark'),viewport:v})
   const p=trial.page,errors=[];p.on('pageerror',e=>errors.push(e.message));let g
   try{await p.waitForFunction(()=>window.__PLAYGROUND_DEBUG__?.getHitboxes().length===25,{},{timeout:4000})
     await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
     g=await attachBoundsGuard(p,{expectedCells:25})
     const m=await p.evaluate(()=>window.fixture.stage.getMetrics());assert.equal(m.reserved.length,2);assert.ok(m.content.y>=m.safe.y+48)
     assert.equal(await p.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--pg-bg').trim()),v[0]===390?'#FAF5EC':'#121A2A')
     await p.keyboard.press('Escape');await p.locator('[data-pg-overlay=pause]').waitFor({timeout:2000})
     assert.equal(await p.evaluate(()=>document.activeElement.dataset.pgAction),'resume')
     await p.locator('[data-pg-action=resume]').click({timeout:2000});await g.check()
     for(let i=0;i<3;i++){const b=p.locator('#grid button').nth(i);if(v[0]<1000)await b.tap({timeout:2000});else await b.click({timeout:2000})}
     await p.locator('[data-pg-overlay=result]').waitFor({timeout:2000});assert.equal(await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().score),3)
     await trial.screenshot(v[0]+'x'+v[1]+'-result');await trial.json(v[0]+'x'+v[1]+'-events',await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()))
     const samples=await g.stop();g=null;assert.ok(samples>1)
     await p.locator('[data-pg-action=restart]').click({timeout:2000})
     if(record){
      const end=Date.now()+15500;let rounds=0;const sizes=[]
      while(Date.now()<end){
        await p.locator('#grid button').nth(rounds%25).tap({timeout:2000})
        if(await p.locator('[data-pg-overlay=result]').count()){
          await p.locator('[data-pg-action=restart]').tap({timeout:2000});rounds++
          sizes.push(await p.locator('*').count())
        }
        await p.waitForTimeout(90)
      }
      await trial.json('fixture-recording-metrics',{rounds,minNodes:Math.min(...sizes),maxNodes:Math.max(...sizes)})
      assert.ok(rounds>=20,'20 restart leak sample');assert.ok(Math.max(...sizes)-Math.min(...sizes)<=3)
     }
     if(v[0]===320){
      const guard=await attachBoundsGuard(p,{expectedCells:25})
      await p.evaluate(()=>{const el=document.querySelector('#grid button');el.style.transform='translateY(1000px)';window.fixture.debug.emit('phase');el.style.transform=''})
      await assert.rejects(guard.stop(),/Outside viewport.*cell-0/)
      const before=await p.evaluate(()=>window.fixture.stage.getMetrics().content)
      await p.setViewportSize({width:568,height:320});await p.waitForFunction(()=>window.fixture.stage.getMetrics().viewport.w===568)
      const after=await p.evaluate(()=>window.fixture.stage.getMetrics().content);assert.ok(after.w<before.w)
     }
     assert.deepEqual(errors,[])
   }finally{if(g)await g.stop().catch(()=>{});await trial.close()}
 })
})
