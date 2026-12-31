import test from 'node:test'
import assert from 'node:assert/strict'
import {createFixedLoop,createAudio,installDebug,createHUD,createSafeStage} from '../../../website/playground-kit/index.js'
import {assertBounds} from '../bounds-guard.mjs'
import {makeRandom,summarize,VIEWPORTS,evidencePath} from '../player-bot.mjs'
const view={viewport:{x:0,y:0,w:320,h:568},safe:{x:0,y:5,w:320,h:551},reserved:[{x:0,y:5,w:52,h:48}]}
const cell={id:'cell.0',label:'茶格',kind:'cell',x:4,y:100,w:20,h:20,inViewport:true}
test('exports are native modules; unsafe arguments fail',()=>{for(const f of [createFixedLoop,createAudio,installDebug,createHUD,createSafeStage])assert.equal(typeof f,'function')
 assert.throws(()=>createSafeStage(null));assert.throws(()=>createFixedLoop({}));assert.throws(()=>createHUD(null))})
test('fixed dt uses real seconds and carries fractional time',()=>{const ticks=[],frames=[]
 const l=createFixedLoop({update:d=>ticks.push(d),render:a=>frames.push(a),stepMs:10})
 l.step(25);assert.deepEqual(ticks,[.01,.01]);assert.equal(frames.at(-1),.5);l.step(5);assert.equal(ticks.length,3)
 assert.throws(()=>l.setTimeScale(NaN));assert.throws(()=>l.step(-2));l.destroy();l.destroy();l.step(50);assert.equal(ticks.length,3)})
test('silent audio fallback is safe before gesture and after destroy',async()=>{const a=createAudio();a.play('tap');await a.unlock();a.setMuted(true);a.destroy();a.destroy();a.play('win')})
test('production telemetry is read-only; 200 records, seeded restart, constrained breakpoint',()=>{
 const old=globalThis.window;const win=new EventTarget();Object.assign(win,{location:new URL('https://example.test/?debug=1'),performance,CustomEvent});globalThis.window=win
 try{const state={score:0,phase:'playing',player:{y:2},safeTop:3};let opts,val=1
 const h={gameId:'fixture',version:'1',getState:()=>state,getHitboxes:()=>[cell],getTuning:()=>({gain:val}),setTuning:(k,v)=>{val=v},
  restart:o=>{opts=o},command(){}},l=createFixedLoop({update(){},render(){}})
 const first=installDebug(h,{loop:l});assert.equal(win.__PLAYGROUND_DEBUG__.setSeed,undefined)
 win.__PLAYGROUND_DEBUG__.getState().score=12;assert.equal(state.score,0);first.destroy()
 const d=installDebug(h,{loop:l,enabled:true}),api=win.__PLAYGROUND_DEBUG__,hits=[]
 const off=api.onBreakpoint(x=>hits.push(x));api.setSeed(42);assert.deepEqual(opts,{seed:42});assert.throws(()=>api.setSeed(NaN))
 api.setBreakpoint('score>=5');for(let i=0;i<205;i++){state.score=i;d.emit('score',{i})}
 assert.equal(hits.length,1);assert.equal(hits[0].event.data.i,5);assert.equal(api.getEventLog().length,200)
 assert.equal(api.getEventLog()[0].data.i,5);api.setBreakpoint('player.y<safeTop');d.emit('frame');assert.equal(hits.length,2)
 assert.throws(()=>api.setBreakpoint('score+1'));assert.throws(()=>api.setTuning('missing',3));api.setTuning('gain',1.1);assert.equal(val,1.1)
 off();d.destroy();l.destroy();assert.equal(win.__PLAYGROUND_DEBUG__,undefined)}finally{if(old===undefined)delete globalThis.window;else globalThis.window=old}})
test('guard: cell geometry, duplicate ids, 44px, reserved, safe bottom and actual viewport',()=>{
 assert.deepEqual(assertBounds([cell],view,{expectedCells:1}),{count:1,cells:1});assert.throws(()=>assertBounds([],view),/No visible/)
 assert.throws(()=>assertBounds([cell,cell],view),/duplicate/);assert.throws(()=>assertBounds([cell],view,{expectedCells:225}),/225/)
 for(const c of [{x:-10},{y:552},{kind:'action'},{kind:'hud',y:15},{inViewport:false},{w:NaN}]){
  assert.throws(()=>assertBounds([{...cell,...c}],view),/cell.0/)}
 assert.doesNotThrow(()=>assertBounds([{...cell,x:100,y:54,kind:'action',w:44,h:44}],view))})
test('entry animation cannot hide renewed 300ms violations',()=>{
 const cache=new Map();const b={...cell,kind:'entity',x:-3,transitionUntil:299}
 assert.doesNotThrow(()=>assertBounds([b],view,{now:5,transitionStarts:cache}))
 assert.throws(()=>assertBounds([{...b,transitionUntil:500}],view,{now:312,transitionStarts:cache}),/Outside/)
 assert.throws(()=>assertBounds([{...b,kind:'cell'}],view,{now:0}),/Outside/)})
test('seeded play samples, six viewports, evidence names and percentiles',()=>{
 const a=makeRandom(7),b=makeRandom(7);assert.deepEqual([a(),a()],[b(),b()]);assert.equal(VIEWPORTS.length,6)
 assert.throws(()=>evidencePath('../private'));assert.throws(()=>evidencePath('..'))
 assert.deepEqual(summarize([{durationMs:11,score:2,reason:'lost'},{durationMs:17,score:4,reason:'won'}]),{n:2,p50Ms:11,p90Ms:17,meanScore:3,reasons:{lost:1,won:1}})})
