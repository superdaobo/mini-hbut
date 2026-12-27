import assert from 'node:assert/strict'
import {openBrowser,openTrial} from '../../../../../tools/playtest/player-bot.mjs'
const gameId='hbut_memory_match',origin=process.env.MEMORY_TEST_URL||'http://127.0.0.1:43975'
const browser=await openBrowser();let trial
try{
 trial=await openTrial(browser,{gameId,url:origin});const p=trial.page
 await p.route('**/_local_host_fixture',r=>r.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><iframe title="街机游戏" style="border:0;width:100vw;height:100dvh"></iframe>'}))
 await p.goto(origin+'/_local_host_fixture');await p.evaluate(({origin,gameId})=>{
   window.exitReceipts=[];const fr=document.querySelector('iframe')
   addEventListener('message',ev=>{if(ev.source===fr.contentWindow&&ev.origin===origin&&ev.data?.type==='mini-hbut:game-sdk:exit')window.exitReceipts.push(ev.data)})
   fr.src=origin+'/?debug=1&container=miniapp&game_id='+gameId+'&host_origin='+encodeURIComponent(origin)
 },{origin,gameId})
 const f=p.frameLocator('iframe');await f.locator('#start').click()
 await p.evaluate(({origin,gameId})=>document.querySelector('iframe').contentWindow.postMessage({type:'mini-hbut:game-sdk:back',protocol_version:1,game_id:gameId},origin),{origin,gameId})
 const pause=f.getByRole('dialog',{name:'歇一口茶'});await pause.waitFor({timeout:5000})
 assert.equal(await p.evaluate(()=>window.exitReceipts.length),0,'host back must pause before exit')
 await pause.getByRole('button',{name:'返回大厅'}).click();await p.waitForFunction(()=>window.exitReceipts.length===1)
 const [receipt]=await p.evaluate(()=>window.exitReceipts);assert.equal(receipt.game_id,gameId);assert.equal(receipt.protocol_version,1);assert(receipt.request_id)
 await trial.json('host-back',{confirmed:true,backFirst:'paused',exitCount:1});console.log('host back → pause; explicit exit → one scoped receipt')
}finally{await trial?.close();await browser.close()}
