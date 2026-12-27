import test from 'node:test'
import assert from 'node:assert/strict'
import {N,numeric,choices,think,defaults,observedLine} from '../src/game/brain.js'
import {newTable,start,play,advance,undo,pick,center} from '../src/game/table.js'
test('225 intersections are reachable, literal corners included; surrounding glass is not a move',()=>{for(let i=0;i<N*N;i++){const {x,y}=center(i);assert.equal(pick(x,y),i)}assert.equal(pick(0,0),-1);assert.equal(pick(479,479),-1)})
test('three worker levels return legal moves on a seeded position without mutating source',()=>{const s=newTable();start(s);play(s,112);const a=numeric(s.game.board),orig=Array.from(a)
 for(const level of ['easy','mid','hard']){const r=think(a,2,{level,seed:18});assert.ok(r.i>=0);assert.equal(a[r.i],0);assert.ok(r.depth>=1&&r.depth<=3);assert.deepEqual(Array.from(a),orig)}})
test('forced win beats blocking; every level blocks a single open four',()=>{const a=new Uint8Array(225);a[105]=2;for(let i=106;i<110;i++)a[i]=1
 for(const level of ['easy','mid','hard'])assert.equal(think(a,2,{level}).i,110);for(let i=130;i<134;i++)a[i]=2
 for(const l of ['easy','mid','hard'])assert.ok([129,134].includes(think(a,2,{level:l}).i))})
test('finite search without time slice returns last safe layer; isolated board picks Tengen',()=>{const a=new Uint8Array(225);assert.equal(choices(a,1)[0].i,112);a[112]=1
 const r=think(a,2,{level:'hard',budgetMs:0});assert.equal(r.depth,1);assert.equal(a[r.i],0)})
test('five and threat geometry from actual alternating play; terminal board cannot change',()=>{const s=newTable('friend');start(s)
 for(const i of [95,1,96,21,97])assert.equal(play(s,i),true);assert.equal(s.threats[0].n,3)
 for(const i of [43,98,66,99])assert.equal(play(s,i),true);assert.equal(s.phase,'result');assert.equal(s.outcome,'black');assert.equal(s.cause,'five');assert.equal(observedLine(s.game.board,s.game.lastMove).n,5);assert.equal(play(s,188),false)})
test('occupied point rejects; friend undo needs confirmation; AI undo removes last complete pair',()=>{const s=newTable('friend');start(s);play(s,0);assert.equal(play(s,0),false)
 play(s,224);assert.equal(undo(s),'confirm');assert.equal(s.game.moves.length,2);assert.equal(undo(s),true);assert.equal(s.game.moves.length,1)
 const a=newTable();start(a);play(a,112);play(a,113);assert.equal(undo(a),true);assert.equal(a.game.moves.length,0);assert.equal(a.game.currentPlayer,'black')})
test('clocks change only active side; idle loss, pause freezes, no generated score',()=>{const s=newTable('friend','easy',30);advance(s,20,defaults.pulseMs);assert.equal(s.clock.black,30);start(s);advance(s,2,180);play(s,12);advance(s,3,180)
 assert.deepEqual(s.clock,{black:28,white:27});s.phase='paused';advance(s,40,180);assert.equal(s.clock.white,27);s.phase='playing';assert.equal(advance(s,28,180),true);assert.equal(s.cause,'timeout');assert.equal(s.outcome,'black');assert.equal(s.game.moves.length,1)})
