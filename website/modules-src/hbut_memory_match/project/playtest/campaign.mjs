import assert from 'node:assert/strict'
import {openBrowser,openTrial,makeRandom} from '../../../../../tools/playtest/player-bot.mjs'
import {Notebook,observe} from './observer.mjs'
const id='hbut_memory_match',base=process.env.MEMORY_TEST_URL||'http://127.0.0.1:43975',br=await openBrowser(),tr=await openTrial(br,{gameId:id,url:base+'/?debug=1&seed=17713&container=miniapp'}),p=tr.page
const tap=async sel=>{const b=await p.locator(sel).boundingBox();assert(b);await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2)},st=()=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState()),tick=ms=>p.evaluate(n=>window.__PLAYGROUND_DEBUG__.step(n),ms)
try{await p.waitForFunction(()=>!!window.__PLAYGROUND_DEBUG__);await p.clock.install({time:new Date('2020-01-01T10:00:00Z')});await p.clock.pauseAt(new Date('2020-01-01T10:00:01Z'))
 const pages=[]
 for(let l=0;l<12;l++){await tap('#start');const before=await st();assert.equal(before.level,l);assert.equal(before.practice,false);const brain=new Notebook('expert',makeRandom(5+l))
  for(let i=0;i<260;i++){const o=await observe(p);if(o.phase==='result')break;brain.update(o);if(o.locked){await tick(166);continue};const v=brain.choose(o);await tick(235);if((await st()).phase==='result')break;await p.touchscreen.tap(v.x,v.y);brain.update(await observe(p));await tick(70)}
  let fin=await st();assert.equal(fin.status,'won','page '+l);pages.push({level:l,score:fin.score,pairs:fin.pairs,swaps:fin.swaps,elapsedMs:fin.elapsedMs});if(l<11)await tap('[data-pg-action=next-page]')
 }
 await tr.json('campaign-real-12',{pages,totalPairs:pages.reduce((n,p)=>n+p.pairs,0)});console.log('12/12 pages via physical flips; pairs '+pages.reduce((n,p)=>n+p.pairs,0)+' swaps '+pages.reduce((n,p)=>n+p.swaps,0))
}finally{await tr.close();await br.close()}
