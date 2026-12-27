import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {size,center,cells,neigh,edge,rim,xy,orient,exits,dayKey,daySeed} from '../src/game/hex.js'
import {fromLayout,canPlace,copy,place,grade,warned,tune,TUNING} from '../src/game/hunt.js'
import {library,puzzle} from '../src/game/puzzles.js'
import {createRegistryGameAdapter} from '../../../_sdk/src/index.js'
import manifest from '../../module.json' with {type:'json'}
const plans=[0,5,10,15].flatMap(n=>JSON.parse(readFileSync(new URL('./witness/chapter-'+n+'.json',import.meta.url),'utf8')))
test('37 pointy hexes, 18 edge places; 12 symmetries are bijections and preserve graph adjacency',()=>{assert.equal(size,37);assert.equal(rim.length,18);for(let c=0;c<12;c++){const ids=cells.map((_,i)=>orient(i,c));assert.equal(new Set(ids).size,37);for(let i=0;i<size;i++){assert(neigh[i].every(n=>neigh[ids[i]].includes(ids[n])));const p=xy(cells[ids[i]]);assert(p.x>=1/14-.000001&&p.x<=1-1/14+.000001&&p.y>=.0908&&p.y<=.9092)}}})
test('80 certified real solutions: no pre-won maps, no first-step exit; every move and fox traversed edge legal',()=>{assert.equal(library.length,80);assert.equal(plans.length,80)
 for(let i=0;i<80;i++){const s=fromLayout(library[i],Math.floor(i/4)),initial=exits(s.fox,s.wall);assert(initial.distance>=3);assert(initial.available.length>=2);assert(initial.routes.length>=2)
  for(const a of plans[i]){const prev=s.fox,forewarn=warned(s);assert(canPlace(s,a));assert(place(s,a));let last=prev;for(const j of s.path){assert.equal(s.wall[j],0);assert(neigh[last].includes(j));last=j}if(s.path.length>1)assert(forewarn);assert(s.turn<=s.limit)}
  assert.equal(s.status,'won');assert.equal(s.reason,'enclosed');assert(exits(s.fox,s.wall).available.length===0);assert(grade(s)>0)
 }})
test('invalid/shared/occupied/past-terminal placements cannot change score, turn, ledger or position',()=>{const s=fromLayout(library[0],0),before=structuredClone(s);assert(!place(s,center));assert(!place(s,-1));assert(!place(s,s.wall.findIndex(x=>x)));assert.deepEqual(s,before);for(const i of plans[0])place(s,i);const old=structuredClone(s);assert(!place(s,center));assert.deepEqual(old,s)})
test('50 blind legal games always terminate in <=step limit and earn zero on escape or budget loss',()=>{for(let i=0;i<50;i++){const v=puzzle(i*983,i%20),s=fromLayout(v.layout,v.stage);while(s.status==='playing'){const list=cells.map((_,i)=>i).filter(k=>canPlace(s,k));assert(list.length);place(s,list[(i+s.turn*17)%list.length])}assert(s.turn<=s.limit);if(s.status==='lost')assert.equal(grade(s),0)}})
test('BFS across a blocked rim has no exit; seam neighbors never wrap',()=>{const closed=Array(size).fill(0);for(const j of rim)closed[j]=1;assert.equal(exits(center,closed).distance,-1);const free=Array(size).fill(0);assert.equal(exits(center,free).distance,3);for(const n of neigh[center])assert(!edge(n))})
test('simulated turns are isolated; daily date independent of browser timezone and deterministic',()=>{const s=fromLayout(library[0]),v=copy(s);place(v,plans[0][0]);assert.equal(s.turn,0);assert.equal(s.wall[plans[0][0]],0);const day=dayKey(new Date('2026-12-26T16:00:01Z'));assert.equal(day,'2026-12-27');assert.deepEqual(puzzle(daySeed(day),5),puzzle(daySeed(day),5));assert.notEqual(daySeed(day),daySeed('2026-12-26'))})
test('frozen registry: official order13, no classic/legacy, V2 verified board; grader scores actual wins only',()=>{const a=createRegistryGameAdapter(manifest.arcade_contract);assert.equal(manifest.order,13);assert.equal(a.metric.name,'cleared_stages');assert.equal(a.metric.max,256);assert.equal(a.capabilities.classicMirror,false);assert.equal(a.capabilities.legacyCompatible,false);assert.equal(a.leaderboard.board,'verified');assert.deepEqual(a.extraKeys,['mode','trapsPlaced','stageIndex']);assert.equal(grade(fromLayout(library[0])),0);assert.throws(()=>tune({...TUNING},'thinkMs',0))})
