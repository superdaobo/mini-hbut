import assert from 'node:assert/strict'
import {openBrowser,openTrial} from '../../../../../tools/playtest/player-bot.mjs'
const base=process.env.FOX_TEST_URL||'http://127.0.0.1:43976',gameId='hbut_fox_trap',browser=await openBrowser(),trial=await openTrial(browser,{gameId,url:base}),p=trial.page
try{await p.route('**/fox-test-shell',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><iframe title="围狐" style="height:98vh;width:98vw"></iframe>'}))
 await p.goto(base+'/fox-test-shell');await p.evaluate(({base,gameId})=>{const f=document.querySelector('iframe');window.receipts=[]
  addEventListener('message',e=>{if(e.origin===base&&e.source===f.contentWindow&&e.data?.type==='mini-hbut:game-sdk:exit')window.receipts.push(e.data)})
  f.src=base+'/?container=miniapp&debug=1&game_id='+gameId+'&host_origin='+encodeURIComponent(base)},{base,gameId})
 const f=p.frameLocator('iframe');await f.locator('#start').click();await p.evaluate(({base,gameId})=>document.querySelector('iframe').contentWindow.postMessage({type:'mini-hbut:game-sdk:back',protocol_version:1,game_id:gameId},base),{base,gameId})
 const pause=f.getByRole('dialog',{name:'歇一口茶'});await pause.waitFor({timeout:4000});assert.equal(await p.evaluate(()=>window.receipts.length),0)
 await pause.getByRole('button',{name:'返回大厅'}).click();await p.waitForFunction(()=>window.receipts.length===1);const [r]=await p.evaluate(()=>window.receipts)
 assert.equal(r.game_id,gameId);assert.equal(r.protocol_version,1);assert(r.request_id);await trial.json('host-back',{pauseFirst:true,confirmedExits:1,gameId});console.log('Verified hosted back pauses; explicit exit produces one scoped message.')
}finally{await trial.close();await browser.close()}
