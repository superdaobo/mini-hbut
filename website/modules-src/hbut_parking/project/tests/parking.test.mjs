import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {solve,specOf,poseOf,valid,solved,legalMoves} from '../src/arcade/solver.js'
import {createShift,starsFor} from '../src/arcade/shift.js'
const levels=JSON.parse(await readFile(new URL('../src/game/levels.json',import.meta.url)))
for(const [i,l] of levels.entries())test('BFS minimum and physical replay '+(i+1)+' '+l.name,()=>{
 const spec=specOf(l),p=poseOf(l);assert.ok(valid(spec,p));const solution=solve(spec,p);assert.equal(solution.ok,true);assert.equal(solution.moves.length,l.optimal)
 for(const m of solution.moves){assert.ok(legalMoves(spec,p).some(x=>x.i===m.i&&x.d===m.d));p[m.i]+=m.d;assert.ok(valid(spec,p))}
 assert.ok(solved(spec,p));assert.deepEqual(solve(spec,p).moves,[])
})
test('24 different physical puzzles, not duplicate renamed boards',()=>{assert.equal(levels.length,24)
 assert.equal(new Set(levels.map(l=>JSON.stringify(l.vehicles.map(v=>[v.orientation,v.row,v.col,v.length]).sort()))).size,24)})
test('undo never returns spent moves, hints expire/cool down, pause freezes elapsed time',()=>{
 const g=createShift(levels);g.start({mode:'practice',level:0,seed:1});assert.ok(g.hint());assert.ok(!g.hint())
 const m=g.state.hint;assert.ok(g.move(m.i,m.d));const cells=g.state.totalCells;assert.ok(g.undo());assert.equal(g.state.moves,1);assert.equal(g.state.totalCells,cells)
 g.pause();g.tick(50);assert.equal(g.state.time,0);g.resume();g.tick(6);assert.ok(g.hint());g.tick(6);assert.ok(!g.hint());assert.equal(g.state.hintsUsed,2)
 assert.throws(()=>g.setTuning('score',1000));assert.equal(starsFor(2,2,1,0),2);assert.equal(starsFor(2,2,0,0),3)
})
test('a campaign settles only after 24 distinct physically achieved exits',()=>{
 const g=createShift(levels);g.start();let cells=0;for(let i=0;i<24;i++){const s=g.state,r=solve(s.spec,s.pose)
 for(const m of r.moves){g.tick(.25);cells+=Math.abs(m.d);assert.ok(g.move(m.i,m.d))}
 assert.equal(g.state.cleared,i+1);assert.equal(g.state.stars,3);assert.equal(g.state.reason,i===23?'won':'level-cleared');assert.equal(g.next(),i<23)}
 assert.equal(g.state.totalCells,cells);assert.equal(g.state.score,240000-cells*10-Math.floor(g.state.time/1000))
})
test('blocked, wrong index and zero moves cannot make any progress or cause reward',()=>{
 const g=createShift(levels);g.start({seed:1});const before=g.state.pose.slice();assert.ok(!g.move(0,20));assert.ok(!g.move(-1,1));assert.ok(!g.move(1,0))
 assert.deepEqual(g.state.pose,before);assert.equal(g.state.cleared,0);assert.equal(g.state.score,0);assert.equal(g.state.moves,0)
})
