import assert from 'node:assert/strict'
import {openBrowser,openTrial,makeRandom} from '../../../../../tools/playtest/player-bot.mjs'
import {read,choose} from './player.mjs'
const prefix=process.argv[2]||'final',base=process.env.MATCH_TEST_URL||'http://127.0.0.1:43974',id='hbut_match3'
const browser=await openBrowser()
async function sweep(n){const seed=110091+n*433,tr=await openTrial(browser,{gameId:id,url:base+'/?seed='+seed+'&debug=1&container=miniapp'}),p=tr.page,rng=makeRandom(seed)
 try{await p.waitForFunction(()=>Boolean(window.__PLAYGROUND_DEBUG__));await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
  const tap=async sel=>{const s=await p.locator(sel).boundingBox();await p.touchscreen.tap(s.x+s.width/2,s.y+s.height/2)}
  if(n===3)await tap('#prev');else await tap('#mode');await tap('#primary')
  const start=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState());assert.equal(start.endless,n!==3);if(n===3)assert.equal(start.level,23)
  let end=start,max=0
  for(let i=0;i<44&&end.phase==='playing';i++){const o=await read(p);const pair=choose(o,'expert',rng);assert(pair)
    for(const j of pair){const q=o.boxes[j];await p.touchscreen.tap(q.x,q.y)}
    await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.step(3000));end=await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState());max=Math.max(max,end.moves+end.turn-start.turn)}
  await tr.json(prefix+'-mode-'+n,{seed,start,end,earned:max,censored:end.phase==='playing',events:await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getEventLog())})
  return {seed,mode:end.endless?'endless':'level24',moves:end.moves,orders:end.orders,earned:max,phase:end.phase}
 }finally{await tr.close()}}
try{const r=await Promise.all([0,1,2,3].map(sweep));assert(r.slice(0,3).some(x=>x.earned>0&&x.orders>0));assert.equal(r[3].phase,'result');console.log(JSON.stringify(r))}finally{await browser.close()}
