import test from 'node:test'
import assert from 'node:assert/strict'
import {makeFlight,defaults,H,PX,dailySeed,resultOf,limits} from '../src/game/flight.js'
test('Wuhan daily seed changes at local midnight and all gates replay',()=>{
  assert.equal(dailySeed(Date.parse('2026-12-27T16:00:00Z')),20261228)
  assert.equal(dailySeed(Date.parse('2026-12-27T15:59:59Z')),20261227)
  assert.deepEqual(makeFlight(194).state.gates,makeFlight(194).state.gates)
  assert.notDeepEqual(makeFlight(194).state.gates,makeFlight(195).state.gates)
})
test('idle never farms score; collision position is clamped and score stops',()=>{
  const f=makeFlight(2);f.start();for(let i=0;i<600;i++)f.tick(1/60);assert.equal(f.state.phase,'result')
  assert.equal(f.state.score,0);assert.ok(f.state.player.y<=H-15);const t=f.state.t;f.tick(1);assert.equal(f.state.t,t)
})
test('tap and charge are distinct; one release yields one dash and cooldown prevents a second',()=>{
  const f=makeFlight(2);f.start();f.down();f.up();assert.equal(f.state.dashes,0)
  f.down();for(let i=0;i<Math.ceil(defaults.charge*60)+2;i++)f.tick(1/60);f.up();assert.equal(f.state.dashes,1)
  f.up();assert.equal(f.state.dashes,1);assert.ok(f.state.coolLeft>0)
})
test('a gate counts once even over multiple intersecting fixed ticks; shield absorbs one collision',()=>{
  const f=makeFlight(2),s=f.state;f.start()
  const g=s.gates[0];Object.assign(g,{x:PX+6,y:s.player.y,ringY:s.player.y,shield:true});f.tick(1/60)
  assert.equal(s.shield,true);assert.equal(s.rings,1)
  for(let i=0;i<30;i++)f.tick(1/60);assert.equal(s.gatesPassed,1);assert.equal(s.rings,1)
  const score=s.score;for(let i=0;i<320&&s.phase==='playing';i++)f.tick(1/60)
  assert.equal(s.shield,false);assert.equal(s.phase,'result');assert.equal(s.score,score)
})
test('non-gameplay legacy history never replaces this run score; extras use the B1 whitelist',()=>{
  const s={score:11,t:3.5,moves:6,rings:1,dashes:0,distance:39};const v=resultOf(s,94)
  assert.equal(v.score,11);assert.equal(v.maxLevel,94);assert.deepEqual(v.extra,{distanceM:39,ringsPassed:1,dashCount:0})
  assert.equal(resultOf({...s,score:100001},11).maxLevel,100000)
})
test('all tuned values bounded and all first routes admit a reachable corridor',()=>{
  for(const [k,v] of Object.entries(defaults))assert.ok(v>=limits[k][0]&&v<=limits[k][1],k)
  for(let seed=1;seed<=120;seed++){const f=makeFlight(seed);for(const g of f.state.gates){assert.ok(g.y-g.gap>=32);assert.ok(g.y+g.gap<=H-35)}}
})
