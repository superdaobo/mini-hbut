import test from 'node:test'
import assert from 'node:assert/strict'
import {newGame,advance,drop,repair,shapes,W,H} from '../src/game/arcade.js'
import {TUNING,tune} from '../src/game/tuning.js'
test('seed determines spawn and wind',()=>{const a=newGame(70),b=newGame(70);for(let i=0;i<108;i++){advance(a,1/60);advance(b,1/60)}assert.deepEqual(a,b)})
test('perfect gives one layer; immediate double input cannot score twice',()=>{let g=newGame(8);g.moving.left=g.blocks[0].left;assert.equal(drop(g).type,'perfect');assert.equal(drop(g),null);assert.equal(g.layers,1);assert.equal(g.perfectCount,1)})
test('overhang trims; one token restores width but not points',()=>{const g=newGame(67);g.moving.left=g.blocks[0].left+33;drop(g);advance(g,.13);const old=g.score,w=g.blocks.at(-1).width;assert(repair(g));assert(g.blocks.at(-1).width>w);assert.equal(g.score,old);assert.equal(g.repairs,0);assert(!repair(g))})
test('explicit miss and no play terminate honestly',()=>{const g=newGame(91);g.blocks[0].left=220;g.moving.left=16;g.moving.width=40;drop(g);assert.equal(g.reason,'miss');const k=newGame(91);for(let i=0;i<400;i++)advance(k,1/60);assert.equal(k.reason,'timeout');assert.equal(k.score,0)})
test('camera keeps every rendered block on canvas; second repair earned once',()=>{const g=newGame(19);for(let i=0;i<90;i++){advance(g,.14);g.moving.left=g.blocks.at(-1).left;drop(g);for(const b of [...shapes(g).blocks,shapes(g).moving]){assert(b.x>=0&&b.x+b.width+b.dx<W);assert(b.y-b.dy-20>0&&b.y+17<H)}}assert.equal(g.repairs,2)})
test('tuning rejects unknowns or out of range',()=>{const t={...TUNING};assert.throws(()=>tune(t,'wind',999));assert.throws(()=>tune(t,'oops',1));tune(t,'wind',8);assert.equal(t.wind,8)})
