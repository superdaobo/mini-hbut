import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRegistryGameAdapter} from '../../../_sdk/src/index.js'
import manifest from '../../module.json' with {type:'json'}
import {library,puzzle} from '../src/game/puzzles.js'
import {fromLayout,canPlace,teaClue,place,grade} from '../src/game/hunt.js'
const a=createRegistryGameAdapter(manifest.arcade_contract),plans=[0,5,10,15].flatMap(n=>JSON.parse(readFileSync(new URL('./witness/chapter-'+n+'.json',import.meta.url),'utf8')))
test('official envelope counts cleared boards, never selected level; retains only frozen extra and caps at 256',()=>{const input={score:752,maxLevel:1,endedReason:'won',durationMs:4444,moveCount:5,extra:{mode:'campaign',trapsPlaced:5,stageIndex:18,notInSchema:88}}
 const {result,diagnostics}=a.buildResult(input);assert.deepEqual(result.metric,{name:'cleared_stages',value:1});assert.equal(result.score,752);assert.equal(result.moves,5);assert.deepEqual(result.extra,{mode:'campaign',trapsPlaced:5,stageIndex:18});assert.deepEqual(diagnostics.droppedExtraKeys,['notInSchema'])
 assert.equal(a.buildResult({...input,maxLevel:0}).result.metric.value,0);assert.throws(()=>a.buildResult({...input,maxLevel:257}))})
test('public hint suggests only an open spot, never edits state, and handles all 80 distinct maps',()=>{assert.equal(new Set(library.map(l=>JSON.stringify(l.pond)+JSON.stringify(l.tables))).size,80)
 for(let i=0;i<80;i++){const s=fromLayout(library[i],Math.floor(i/4)),orig=structuredClone(s);assert(canPlace(s,teaClue(s)));assert.deepEqual(s,orig);for(const k of plans[i])place(s,k);assert.equal(teaClue(s),-1)}})
test('rotation / reflected artwork does not alter actual model, score or stage identity',()=>{const seen=new Set()
 for(let seed=0;seed<220;seed++){const x=puzzle(seed,11);seen.add(x.code);const g=fromLayout(x.layout,x.stage);for(const k of plans[x.stage*4+x.variant])assert(place(g,k));assert.equal(g.status,'won');assert(grade(g)>0)}assert.equal(seen.size,12)})
