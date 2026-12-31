import path from 'node:path'
import {writeFile} from 'node:fs/promises'
import {openBrowser,openTrial,PlayerBot,makeRandom,evidencePath} from '../../../../../tools/playtest/player-bot.mjs'
import {read,choose} from './player.mjs'
const [round='r1',start='0',n='3']=process.argv.slice(2),base=process.env.MATCH_TEST_URL||'http://127.0.0.1:43974',id='hbut_match3'
const browser=await openBrowser()
async function one(index){const seed=6461+index*271,mode=['blind','impaired','expert'][index%3],rng=makeRandom(seed),level=Math.floor(index/3)%3,trial=await openTrial(browser,{gameId:id,url:base+'/?debug=1&container=miniapp&seed='+seed}),p=trial.page,errors=[]
 p.on('pageerror',e=>errors.push(e.message));try{
 await p.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__));await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
 const tap=async(sel)=>{const box=await p.locator(sel).boundingBox();await p.touchscreen.tap(box.x+box.width/2,box.y+box.height/2)}
 for(let k=0;k<level;k++)await tap('#next');await tap('#primary');const bot=new PlayerBot(p,{seed,delay:0,errorRate:mode==='impaired'?.10:0})
 const tick=ms=>p.evaluate(n=>window.__PLAYGROUND_DEBUG__.step(n),ms)
 const buttonBoxes=()=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getHitboxes().filter(b=>b.kind==='cell'))
 let attempts=0,invalid=0,shots=0
 if(index<3)await trial.screenshot(round+'-'+mode+'-start')
 for(let k=0;k<110;k++){let o=await read(p);if(o.phase==='result')break;if(o.phase!=='playing')throw Error('unexpected phase '+o.phase)
  if(o.busy){await tick(190);continue}
  const selected=o.boxes.findIndex(b=>b.selected);if(selected>=0){const b=o.boxes[selected];await p.touchscreen.tap(b.x,b.y)}
  const m=choose(o,mode,rng);if(!m)throw Error('stable pan lacks move')
  await tick(mode==='expert'?430:mode==='impaired'?590:790)
  const boxes=await buttonBoxes(),before=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().moves)
  for(const idx of m){if(mode==='impaired')await tick(300);const b=o.boxes[idx];await bot.act({kind:'tap',x:b.x,y:b.y},boxes)}
  attempts++;const after=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().moves);if(after===before)invalid++
  if(index<3&&after>=4&&!shots++){await trial.screenshot(round+'-'+mode+'-mid')}
  await tick(235+Math.floor(rng()*100))
 }
 const st=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState());if(errors.length)throw Error(errors.join(';'))
 if(index<3){await trial.screenshot(round+'-'+mode+'-end');await trial.json(round+'-'+mode+'-trace',{st,errors,events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())})}
 return {seed,mode,level,durationMs:st.elapsedMs,score:st.score,reason:st.phase!=='result'?'censored':st.orderMade?'order_served':'order_short',orders:st.orders,moves:st.moves,attempts,invalid,specials:st.specials,phase:st.phase}
 }finally{await trial.close()}}
try{const out=[];for(let i=Number(start);i<Number(start)+Number(n);i+=3)out.push(...await Promise.all(Array.from({length:Math.min(3,Number(start)+Number(n)-i)},(_,j)=>one(i+j))))
 await writeFile(path.join(evidencePath(id),round+'-'+start+'.json'),JSON.stringify(out,null,2));console.log(round,start,out.map(r=>[r.mode,r.score,r.reason]))
}finally{await browser.close()}
