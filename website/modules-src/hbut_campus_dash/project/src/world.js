import {DEFAULTS,RANGES} from './tuning.ts'
export const W=540,H=340,FLOOR=254,PX=129,GOAL=304
const hard={rail:{w:31,h:31,y:0},bike:{w:45,h:41,y:0},awning:{w:59,h:51,y:29}}
const rng=seed=>{let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}}
const cl=(v,l,h)=>Math.max(l,Math.min(h,v))
export function createWorld(emit=()=>{}){
 const t={...DEFAULTS};let s,R,seq,spawnAt,trail
 const av=()=>({x:PX-12,y:s.player.y,w:24,h:s.slide>0?21:42})
 const add=(kind,id,box)=>{const o={kind,id,...box,passed:false};s.objects.push(o);return o}
 const spawn=()=>{
  const i=++seq,kind=i===1?'rail':i%3===0?'awning':R()<.48?'bike':'rail',b=hard[kind]
  add(kind,'gate'+i,{x:W-b.w-1.5,...b});s.cue=kind
  if(i>1){const k=i%6===0?'board':i%4===0?'strip':i%5===0?'magnet':'ticket',b={ticket:[13,15,58],board:[27,14,5],strip:[39,9,0],magnet:[17,19,46]}[k]
   add(k,'prize'+i,{x:W-hard[kind].w-39,y:b[2],w:b[0],h:b[1]})}
  spawnAt=s.travel+Math.max(140,s.speed*(t.obstacleGap+.44*R()-.25*Math.min(1,s.distance/GOAL)));emit('spawn',{id:i,kind})
 }
 function start(seed=1){R=rng(seed);seq=0;spawnAt=0;trail=0;s={seed:seed>>>0,phase:'playing',time:0,travel:0,distance:0,score:0,level:1,combo:0,comboPeak:0,dodges:0,shieldsUsed:0,shield:false,tickets:0,rhythm:0,styleBonus:0,actions:0,player:{x:PX,y:0,vy:0,jumps:0},slide:0,magnet:0,boost:0,dashCd:0,buffer:0,hitFlash:0,speed:t.startSpeed,objects:[],cue:'rail',reason:'',collisionKind:'',last:'路线开放',night:false,timeLeft:10000};spawn();emit('phase',{phase:'playing'});return s}
 function finish(why,k=''){if(s.phase!=='playing')return;s.phase='result';s.reason=why;s.collisionKind=k;if(why==='cleared')s.score+=350;emit('settled',{reason:why,kind:k,score:s.score,distance:Math.floor(s.distance)})}
 function jumpNow(){const p=s.player;p.vy=p.jumps?t.doubleJump:t.jump;p.jumps++;s.slide=0;s.buffer=0;s.last=p.jumps===2?'二段踏云':'起跳';emit('jump',{count:p.jumps});return true}
 function act(a){if(s.phase!=='playing')return false;const p=s.player
  if(a==='jump'&&p.jumps<2){s.actions++;return jumpNow()}
  if(a==='jump'&&p.vy<0&&p.y<16){s.buffer=t.jumpBufferMs/1000;return true}
  if(a==='slide'){s.actions++;s.slide=t.slideMs/1000;if(p.y>0)p.vy=Math.min(p.vy,-265);s.last='滑铲';emit('slide',{});return true}
  if(a==='dash'&&s.dashCd<=0){s.actions++;s.magnet=t.magnetMs/1000;s.boost=t.boostMs/1000;s.dashCd=2.8;s.last='冲刺磁场';emit('dash',{});return true}
  return false
 }
 const touches=(a,b,margin=0)=>a.x+a.w-margin>b.x+margin&&a.x+margin<b.x+b.w-margin&&a.y+a.h-margin>b.y+margin&&a.y+margin<b.y+b.h-margin
 function tick(dt){if(s.phase!=='playing')return;dt=cl(dt,0,.04);s.time+=dt*1000
  for(const k of ['slide','magnet','boost','dashCd','buffer','hitFlash'])s[k]=Math.max(0,s[k]-dt)
  const p=s.player,goal=Math.min(t.maxSpeed,t.startSpeed+s.time*.001*t.accel+(s.boost>0?16:0));s.speed+=cl(goal-s.speed,-31*dt,31*dt)
  p.vy-=t.gravity*dt;p.y+=p.vy*dt;if(p.y<=0){p.y=0;p.vy=0;p.jumps=0;if(s.buffer>0)jumpNow()}p.y=cl(p.y,0,176)
  const dx=s.speed*dt;s.travel+=dx;s.distance=s.travel/10;s.level=1+Math.floor(s.distance/80);s.timeLeft=Math.max(0,10000-s.time);if(s.travel>=spawnAt)spawn()
  if(s.distance>177&&!s.night){s.night=true;s.last='夜巡灯亮起';emit('night',{})}
  for(const o of s.objects){o.x-=dx;if(o.passed)continue
   const a=av()
   if(hard[o.kind]){
    if(s.magnet>0&&Math.abs(o.x+o.w/2-PX)<22)o.lit=true
    const forgivingToe=o.kind!=='awning'&&s.dodges<3&&p.jumps>0&&p.vy>0&&p.y>1&&a.x+a.w-o.x<13
    if(!forgivingToe&&touches(a,o,3+t.grace*10)){if(s.shield){s.shield=false;s.shieldsUsed++;s.hitFlash=.5;s.combo=0;o.passed=true;s.last='滑板护盾挡下一次碰撞';emit('shield-used',{kind:o.kind})}else{finish('collision',o.kind);return}}
    if(!o.passed&&o.x+o.w<PX-12){o.passed=true;s.dodges++;s.combo++;if(o.lit){s.rhythm++;s.styleBonus+=80;emit('rhythm',{kind:o.kind,bonus:80})}s.comboPeak=Math.max(s.comboPeak,s.combo);s.last='掠过 '+s.combo+' 连击';emit('dodge',{kind:o.kind,combo:s.combo})}
   }else{const magnet=s.magnet>0&&o.kind==='ticket'&&Math.hypot(o.x-PX,o.y-p.y-20)<t.magnetRange
    if(magnet||touches(a,o,-3)){o.passed=true;if(o.kind==='ticket'){s.tickets++;if(magnet)s.styleBonus+=25}if(o.kind==='board')s.shield=true;if(o.kind==='magnet')s.magnet=t.magnetMs/1000;if(o.kind==='strip'){s.boost=1.3;s.tickets++;if(s.slide>0)s.styleBonus+=45}s.last={ticket:'茶点券 +1',board:'滑板护盾就绪',magnet:'磁场开启',strip:'踏中节奏带'}[o.kind];emit('pickup',{kind:o.kind})}}
  }
  s.objects=s.objects.filter(o=>o.x>=1&&(!o.passed||hard[o.kind]));s.score=s.dodges?Math.floor(s.distance*4+s.dodges*17+s.comboPeak*5+s.tickets*12+s.styleBonus):0
  if(s.distance>=GOAL)finish('cleared');if(s.time-trail>300){trail=s.time;emit('pulse',{})}
 }
 function pause(){if(s.phase==='playing'){s.phase='paused';emit('pause',{})}}function resume(){if(s.phase==='paused'){s.phase='playing';emit('phase',{phase:'playing'})}}
 function snapshot(){return {...s,distance:Math.floor(s.distance),time:Math.round(s.time),player:{...s.player},objects:s.objects.map(x=>({...x}))}}
 function result(){return {score:s.score,metricValue:Math.floor(s.distance),durationMs:Math.round(s.time),moveCount:s.actions,endedReason:s.reason,extra:{comboPeak:s.comboPeak,shieldsUsed:s.shieldsUsed,dodges:s.dodges}}}
 return {get state(){return s},get tuning(){return {...t}},start,intro(){s.phase='intro'},act,tick,pause,resume,avatar:av,snapshot,result,setTuning(k,v){const range=RANGES[k];if(!range||!Number.isFinite(v)||v<range[0]||v>range[1])throw RangeError(k);t[k]=v}}
}
