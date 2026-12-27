import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import express from 'express'
import {chromium} from 'playwright-core'
import {listen} from './fixtures.js'
import {integratedFixture,openOfficial} from './full-arcade-fixture.js'
test('the SDK embeds exactly the same origin-checked transport as the signed CDN adapter fixture',async()=>{
 const local=await readFile(new URL('../../modules-src/_sdk/src/cdn-parent-rpc.js',import.meta.url)),publicCopy=await readFile(new URL('../../../website-next/public/playground/child-rpc.mjs',import.meta.url))
 assert.equal(local.toString().replaceAll('\r\n','\n'),publicCopy.toString().replaceAll('\r\n','\n'))
})
test('full build: no-input memory timeout never writes a finish or reward',{skip:!process.env.FOX_BUILT_MODULES,timeout:42000},async t=>{
 const fx=await integratedFixture(t,process.env.FOX_BUILT_MODULES),br=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});t.after(()=>br.close());const h=await openOfficial(br,fx);t.after(()=>h.context.close());const p=h.page
 await p.locator('[data-game=hbut_memory_match]').click();await p.waitForFunction(()=>document.querySelector('#game-state')?.textContent.includes('正式游玩'))
 const f=p.frameLocator('#slot iframe');await f.locator('#start').click();await f.getByText('未完成记分操作，不上传成绩或奖励',{exact:true}).waitFor({timeout:24000})
 assert.equal(fx.receipts.size,0);assert.equal(fx.events.filter(x=>x.path.endsWith('/finish')).length,0);assert.deepEqual(h.errors,[])
})
test('actual exported homepage: mirror download links still work after opening the native disclosure',{skip:!process.env.FOX_WEBSITE_DIST,timeout:20000},async t=>{
 const app=express(),origin=await listen(app,t);app.use(express.static(process.env.FOX_WEBSITE_DIST));const br=await chromium.launch({channel:'chrome',headless:true});t.after(()=>br.close())
 const p=await br.newPage({viewport:{width:1024,height:768},reducedMotion:'reduce'});await p.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
 await p.goto(origin+'/',{waitUntil:'domcontentloaded'});const mirrors=p.locator('#download-mirrors');await mirrors.waitFor({state:'attached'});assert.equal(await mirrors.getAttribute('open'),null);assert.equal(await mirrors.locator('a:visible').count(),0)
 await mirrors.locator('summary').click({timeout:8500});await mirrors.locator('a[href^="https://"]:visible').first().waitFor({timeout:5000});assert.equal(await mirrors.evaluate(n=>n.open),true)
})
