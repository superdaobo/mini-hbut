import assert from 'node:assert/strict'
import {openBrowser,openTrial} from '../../../../../tools/playtest/player-bot.mjs'
import {certificate,tap,st,replay} from './proofs.mjs'
import {daySeed} from '../src/game/hex.js'
const what=process.argv[2]||'campaign',base=process.env.FOX_TEST_URL||'http://127.0.0.1:43976',gameId='hbut_fox_trap',br=await openBrowser()
try{if(['campaign','endless'].includes(what)){const seed=121,k=what==='campaign'?20:4,tr=await openTrial(br,{gameId,url:base+'/?debug=1&seed='+seed}),p=tr.page
  try{if(what==='endless')await tap(p,p.locator('#mode'));await tap(p,p.locator('#start'));const turns=[]
   for(let i=0;i<k;i++){const plan=certificate(what==='endless'?(seed+i*101)>>>0:seed,i);await replay(p,plan);const a=await st(p);assert.equal(a.cleared,i+1);turns.push(a.turn);if(i<k-1)await tap(p,p.locator('#start'))}
   if(what==='endless')await tap(p,p.locator('#bank'));const a=await st(p);assert.equal(a.phase,'result');assert.equal(a.cleared,k);assert(a.score>0);const out={what,seed,clears:k,turns,score:a.score,moves:a.moves};await tr.json(what+'-sequence',out);console.log(JSON.stringify(out))
  }finally{await tr.close()}
 }else if(what==='daily'){const tr=await openTrial(br,{gameId,url:base+'/?debug=1&seed=377'}),p=tr.page;const pairs=[]
  try{for(let i=0;i<3;i++){await p.goto(base+'/?debug=1&seed='+(200+i));const day=i<2?'2026-12-27':'2026-12-28';await p.clock.setFixedTime(new Date(day+'T05:00:00Z'))
    await tap(p,p.locator('#mode'));await tap(p,p.locator('#mode'));await tap(p,p.locator('#start'));const g=await st(p);assert.equal(g.day,day)
    const shape=await p.locator('.hex').evaluateAll(ns=>ns.map(b=>[b.dataset.q,b.dataset.r,b.dataset.kind].join(':')).join(';'));const plan=certificate(daySeed(day),daySeed(day)%20);await replay(p,plan)
    const a=await st(p);assert.equal(a.phase,'result');assert.equal(a.cleared,1);const best=await p.evaluate(d=>localStorage.getItem('fox-trap:d:'+d),day);assert.equal(Number(best),plan.length);pairs.push({day,shape,turns:a.turn,best})}
   assert.equal(pairs[0].shape,pairs[1].shape);assert.notEqual(pairs[1].shape,pairs[2].shape);await tr.json('daily-seeds',pairs);console.log('daily same day/other seed matched; next Beijing day changed; real legal wins; only local best saved')
  }finally{await tr.close()}}
 else throw Error('Unknown mode')
}finally{await br.close()}
