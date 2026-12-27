import test from 'node:test'
import assert from 'node:assert/strict'
import {AX,AY,H,W,PAD,HOME,LAST,maxLength,tip,site,makeDive,resultOf,defaults} from '../src/game/dive.js'
test('rope envelope: every direction and overshoot clamps the full hook and cargo inside',()=>{
 for(let i=-1075;i<=1075;i++){let a=i/1000;for(const len of [0,HOME,maxLength(a)/2,10000]){const p=tip(a,len)
 assert.ok(p.x>=PAD-1e-6&&p.x<=W-PAD+1e-6&&p.y>=PAD&&p.y<=H-PAD+1e-6)}}
})
test('24 seeded progressive cargo sites; all treasure in reach and enough eligible points',()=>{
 assert.equal(LAST,24);for(let l=1;l<=LAST;l++){if(l>1)assert.ok(site(7,l).target>site(7,l-1).target)
 for(let seed=0;seed<80;seed++){const d=site(seed,l);assert.ok(d.items.reduce((n,o)=>n+(o.type==='parcel'?o.price:o.value),0)>=d.target)
 for(const o of d.items){assert.ok(o.x-o.r>=0&&o.x+o.r<=W&&o.y-o.r>=0&&o.y+o.r<=H)
 assert.ok(Math.hypot(o.x-AX,o.y-AY)<=maxLength(Math.atan2(o.x-AX,o.y-AY))+.001)}}}
 assert.deepEqual(site(7,5),site(7,5));assert.notDeepEqual(site(7,5),site(8,5))
})
test('no control yields no score and a time-stopped loss',()=>{
 const m=makeDive(5);m.start();for(let i=0;i<2000;i++)m.tick(1/60);assert.equal(m.state.reason,'lost');assert.equal(m.state.score,0);const t=m.state.t;m.tick(2);assert.equal(m.state.t,t)
})
test('one cargo scores once and only at the dock; a miss cannot collect through a rock',()=>{
 const m=makeDive(9),s=m.state;m.start();s.items=[{id:'r',x:AX,y:AY+80,r:13,type:'stone',value:11},{id:'g',x:AX,y:AY+124,r:14,type:'gem',value:32}]
 m.drop();while(s.hook.mode==='out')m.tick(1/60);assert.equal(s.hook.cargo.id,'r');assert.equal(s.score,0)
 while(s.hook.mode!=='swing')m.tick(1/60);assert.equal(s.score,11);assert.equal(s.items[1].taken,undefined);for(let i=0;i<10;i++)m.tick(1/60);assert.equal(s.score,11)
})
test('fictional clear charge only clears a caught waste rock; it cannot score or fire twice',()=>{
 const m=makeDive(8),s=m.state;m.start();assert.equal(m.bomb(),false)
 s.items=[{id:'r',x:AX,y:AY+73,r:15,type:'stone',value:11}];m.drop();while(s.hook.mode==='out')m.tick(1/60)
 assert.equal(m.bomb(),true);assert.equal(m.bomb(),false);assert.equal(s.bombsUsed,1);assert.equal(s.score,0)
})
test('a sealed chest reveals once; jewels resonate only on collected chains; result follows B1',()=>{
 const events=[],m=makeDive(7,{...defaults,firstQuota:800},(t,d)=>events.push([t,d])),s=m.state;m.start()
 function dock(o){s.hook.mode='home';s.hook.len=HOME;s.hook.cargo=o;m.tick(1/60)}
 const [a,b,c]=s.items.filter(o=>o.type==='gem');a.x=b.x-15;c.x=b.x+18;a.y=c.y=b.y
 dock(a);dock(b);assert.ok(s.resonance>=1);const parcel=s.items.find(o=>o.type==='parcel');dock(parcel)
 assert.equal(s.reveal.value,parcel.price);assert.equal(events.filter(([t])=>t==='reveal').length,1)
 const r=resultOf({...s,level:24,reason:'won'});assert.equal(r.maxLevel,24);assert.equal(r.endedReason,'won')
 assert.deepEqual(Object.keys(r.extra).sort(),['bombsUsed','levelName','targetScore'])
})
