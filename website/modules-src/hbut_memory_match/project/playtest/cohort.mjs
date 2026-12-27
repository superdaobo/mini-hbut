import path from 'node:path'
import {writeFile} from 'node:fs/promises'
import {openBrowser,openTrial,PlayerBot,makeRandom,evidencePath} from '../../../../../tools/playtest/player-bot.mjs'
import {observe,Notebook} from './observer.mjs'
const [round='r1',start='0',n='3']=process.argv.slice(2),base=process.env.MEMORY_TEST_URL||'http://127.0.0.1:43975',id='hbut_memory_match'
const br=await openBrowser()
async function one(i){const seed=98477+i*151,profile=['blind','impaired','expert'][i%3],level=[0,3,6,9,11][Math.floor(i/3)%5],tr=await openTrial(br,{gameId:id,url:base+'/?debug=1&container=miniapp&seed='+seed}),p=tr.page,rng=makeRandom(seed+7),brain=new Notebook(profile,rng),bot=new PlayerBot(p,{seed,delay:0,errorRate:profile==='impaired'?.1:0}),errors=[]
 p.on('pageerror',e=>errors.push(e.message));try{await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
 const tap=async sel=>{const b=await p.locator(sel).boundingBox();await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2)},step=ms=>p.evaluate(n=>window.__PLAYGROUND_DEBUG__.step(n),ms)
 for(let j=0;j<Math.min(level,12-level);j++)await tap(level<=6?'#next':'#prev');await tap('#start')
 if(i<3)await tr.screenshot(round+'-'+profile+'-start')
 let actions=0,seenSwaps=0,seenMid=false
 for(let k=0;k<230;k++){const o=await observe(p);if(o.phase==='result')break;if(o.phase!=='playing')throw Error('unexpected phase '+o.phase);brain.update(o);if(o.locked){if(o.swap.length)seenSwaps++;await step(210);continue}
  const v=brain.choose(o);if(!v)throw Error('no facedown cards')
  await step((profile==='expert'?235:profile==='impaired'?550:450)+Math.floor(rng()*160)+(profile==='impaired'?300:0))
  if((await observe(p)).phase==='result')break
  const boxes=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getHitboxes().filter(x=>x.kind==='cell'));await bot.act({kind:'tap',x:v.x,y:v.y},boxes)
  const after=await observe(p);brain.update(after);actions++
  if(i<3&&actions>=4&&!seenMid){await tr.screenshot(round+'-'+profile+'-mid');seenMid=true}
  await step(65)
 }
 const st=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState());if(errors.length)throw Error(errors.join(';'))
 if(i<3){await tr.screenshot(round+'-'+profile+'-end');await tr.json(round+'-'+profile+'-trace',{st,events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog()),errors})}
 return {seed,profile,level,actions,durationMs:st.elapsedMs,score:st.score,reason:st.phase!=='result'?'censored':st.status==='won'?'matched':'clock',pairs:st.pairs,mistakes:st.mistakes,peak:st.peak,swaps:st.swaps,seenSwapTicks:seenSwaps}
 }finally{await tr.close()}}
try{const arr=[];for(let i=Number(start);i<Number(start)+Number(n);i+=3)arr.push(...await Promise.all(Array.from({length:Math.min(3,Number(start)+Number(n)-i)},(_,j)=>one(i+j))));await writeFile(path.join(evidencePath(id),round+'-'+start+'.json'),JSON.stringify(arr));console.log(round,start,arr.map(x=>[x.score,x.reason]))}finally{await br.close()}
