import {writeFile} from 'node:fs/promises'
import path from 'node:path'
import {openBrowser,openTrial,PlayerBot,makeRandom,evidencePath} from '../../../../../tools/playtest/player-bot.mjs'
import {look,choose} from './observer.mjs'
const [round='r1',start='0',n='3']=process.argv.slice(2),id='hbut_fox_trap',url=process.env.FOX_TEST_URL||'http://127.0.0.1:43976',br=await openBrowser()
async function one(i){const seed=32491+i*211,profile=['blind','impaired','expert'][i%3],level=[0,4,8,12,16][Math.floor(i/3)%5],rng=makeRandom(seed+22),tr=await openTrial(br,{gameId:id,url:url+'/?debug=1&container=miniapp&seed='+seed}),p=tr.page,bot=new PlayerBot(p,{seed,delay:0,errorRate:profile==='impaired'?.1:0}),errors=[]
 p.on('pageerror',e=>errors.push(e.message));try{await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
 const tap=async sel=>{const v=await p.locator(sel).boundingBox();await p.touchscreen.tap(v.x+v.width/2,v.y+v.height/2)},step=ms=>p.evaluate(n=>window.__PLAYGROUND_DEBUG__.step(n),ms)
 for(let k=0;k<Math.min(level,20-level);k++)await tap(level<=10?'#next':'#prev');await tap('#start')
 if(i<3)await tr.screenshot(round+'-'+profile+'-start')
 let acts=0,slips=0
 for(let k=0;k<125;k++){const o=await look(p);if(o.phase==='result')break;if(o.phase==='between'){await tap('#bank');continue}if(o.phase!=='playing')throw Error('unexpected '+o.phase)
  if(o.locked){await step(180);continue}const v=choose(o,profile,rng);if(!v)throw Error('no place to move')
  await step((profile==='expert'?565:profile==='impaired'?650+300:425)+Math.floor(rng()*260))
  const before=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().moves);const boxes=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getHitboxes().filter(v=>v.kind==='cell'))
  if(profile==='expert')await p.mouse.click(v.x,v.y);else await bot.act({kind:'tap',x:v.x,y:v.y},boxes)
  const after=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState().moves);if(after===before)slips++
  if(i<3&&acts===1)await tr.screenshot(round+'-'+profile+'-mid');acts++;await step(170)
 }
 const st=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState());if(errors.length)throw Error(errors.join(';'));if(i<3){await tr.screenshot(round+'-'+profile+'-end');await tr.json(round+'-'+profile+'-trace',{st,events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()),errors})}
 return {seed,profile,level,durationMs:st.elapsedMs,score:st.score,reason:st.phase==='result'?st.reason:'censored',moves:st.moves,cleared:st.cleared,attempts:acts,slips}
 }finally{await tr.close()}}
try{const rows=[];for(let i=Number(start);i<Number(start)+Number(n);i+=3)rows.push(...await Promise.all(Array.from({length:Math.min(3,Number(start)+Number(n)-i)},(_,j)=>one(i+j))))
 await writeFile(path.join(evidencePath(id),round+'-'+start+'.json'),JSON.stringify(rows));console.log(round,start,rows.map(x=>[x.profile,x.score,x.reason]))
}finally{await br.close()}
