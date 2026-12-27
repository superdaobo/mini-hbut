import { describe,it,expect } from 'vitest'
import { createCourse } from './course.js'
import { BUILDING_TYPES } from '../utils/constants.js'
const advance=(g,ms)=>{for(let i=0;i<Math.ceil(ms/(1000/60));i++)g.tick(1/60)}
const hop=(g,margin=0)=>{g.press();const s=g.state,dt=(s.target+margin)*g.tuning.chargeMs/(s.from.feature==='spring'?g.tuning.springRate:1)
 advance(g,dt);g.release();advance(g,g.tuning.airMs*1.5+g.tuning.landingMs+50)}
describe('arcade course rules',()=>{
 it('seeded route and rematch match across fresh instances, with 14 models',()=>{const a=createCourse(),b=createCourse();a.start(933);b.start(933);expect(a.snapshot()).toEqual(b.snapshot());expect(BUILDING_TYPES.length).toBeGreaterThanOrEqual(14)})
 it('no input cannot earn points; missed landings distinguish short and long',()=>{for(const [dt,reason] of [[0,'short'],[2800,'long']]){const g=createCourse();g.start(1);g.press();advance(g,dt);g.release();advance(g,700);expect(g.state.reason).toBe(reason);expect(g.state.score).toBe(0)}
 const g=createCourse();g.start(9);advance(g,g.tuning.gateMs+30);expect(g.state.reason).toBe('timeout');expect(g.state.score).toBe(0)})
 it('charges, pauses, and resumes without replaying hidden time',()=>{const g=createCourse();g.start(19);g.press();advance(g,230);g.pause();const then=g.state.time;advance(g,11000);expect(g.state.time).toBe(then);g.resume();expect(g.state.motion).toBe('ready');expect(g.state.charge).toBe(0)})
 it('six genuine land decisions generate spring/wing slots and a larger precision score',()=>{const e=[],g=createCourse((type,x)=>e.push([type,x]));g.start(777)
 const seen=new Set();for(let i=0;i<6;i++){seen.add(g.state.from.feature);hop(g)}
 expect(g.state.reason).toBe('cleared');expect(g.state.jumps).toBe(6);expect(g.state.score).toBeGreaterThan(60)
 expect([...seen]).toEqual(expect.arrayContaining(['spring','glide']));expect(e.filter(([t])=>t==='land')).toHaveLength(6)})
 it('coupled charged inputs only once, unregistered tuning cannot be written',()=>{const g=createCourse();g.start(2);g.press();g.press();g.release();g.release();expect(g.state.moves).toBe(1);expect(()=>g.setTuning('score',99)).toThrow();expect(()=>g.setTuning('chargeMs',-2)).toThrow()})
})
