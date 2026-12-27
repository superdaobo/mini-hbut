// Physics are independent of rendering, the SDK and the wall clock.
export const W=360,H=430,PX=82,R=9
export const defaults=Object.freeze({gravity:592,lift:198,speed:108,gap:156,minGap:99,spacing:173,firstX:315,charge:0.38,cooldown:3.1,ringRadius:29,grace:0.42})
export const limits={gravity:[350,850],lift:[135,270],speed:[65,170],gap:[115,220],minGap:[70,155],spacing:[130,220],firstX:[245,349],charge:[.22,.85],cooldown:[1.5,7],ringRadius:[16,40],grace:[0,1]}
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
export function dailySeed(ms=Date.now()){return Number(new Date(ms+8*3600_000).toISOString().slice(0,10).replaceAll('-',''))}
export function makeFlight(seed,tuning={...defaults},emit=()=>{}) {
  let n=seed>>>0,last=H*.52,index=0
  const rand=()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}
  const state={phase:'intro',seed,mode:'daily',t:0,player:{x:PX,y:H*.52,vy:0},score:0,level:1,combo:0,moves:0,distance:0,rings:0,gatesPassed:0,dashes:0,shield:false,charge:0,holding:false,dashLeft:0,coolLeft:0,graceLeft:0,reason:'',gates:[],safeTop:22}
  function gate(x){
    const i=++index,tier=Math.floor((i-1)/6),half=Math.max(tuning.minGap,tuning.gap-tier*8)/2
    const y=clamp(last+(i===1?0:(rand()-.5)*(i<=3?55:Math.min(115,78+tier*8))),half+32,H-half-35)
    last=y
    return {id:i,x,y,w:26,gap:half,ringY:clamp(y+(rand()-.5)*48,y-half+20,y+half-20),type:['shelf','willow','clock'][(i-1)%3],
      shield:i%5===2,fragile:i%4===3,broken:false,passed:false,ring:false,absorbed:false}
  }
  state.gates=[gate(tuning.firstX),gate(tuning.firstX+tuning.spacing),gate(tuning.firstX+2*tuning.spacing)]
  function start(){if(state.phase!=='intro')return;state.phase='playing';state.player.vy=-tuning.lift*.44;emit('phase',{phase:'playing'})}
  function down(){if(state.phase!=='playing'||state.holding)return;state.holding=true;state.charge=0;state.moves++;state.player.vy=-tuning.lift;emit('input',{kind:'lift'})}
  function up(){if(state.phase!=='playing'||!state.holding)return;state.holding=false
    if(state.charge>=tuning.charge && state.coolLeft<=0){state.dashLeft=.29;state.coolLeft=tuning.cooldown;state.dashes++;state.player.vy*=.2;emit('dash',{count:state.dashes})}
    state.charge=0
  }
  function hit(reason,g) {
    if(state.graceLeft>0 || g?.absorbed)return
    state.combo=0
    if(state.shield){state.shield=false;state.graceLeft=.78;if(g)g.absorbed=true;state.player.vy=reason==='lake'?-tuning.lift*.8:0;emit('shield-break',{reason});return}
    if(!g&&state.t<tuning.grace){state.player.vy=reason==='lake'?-tuning.lift*.65:35;return}
    state.reason=reason;state.phase='result';state.holding=false;emit('collision',{reason,gate:g?.id||0});emit('phase',{phase:'result'})
  }
  function tick(dt){
    if(state.phase!=='playing')return
    const p=state.player;state.t+=dt;state.coolLeft=Math.max(0,state.coolLeft-dt);state.graceLeft=Math.max(0,state.graceLeft-dt)
    if(state.holding)state.charge=Math.min(1.1,state.charge+dt)
    const dash=state.dashLeft>0;state.dashLeft=Math.max(0,state.dashLeft-dt)
    const speed=(tuning.speed+Math.min(58,Math.floor(state.gatesPassed/6)*6))*(dash?1.85:1)
    p.vy=clamp(p.vy+(dash?55:tuning.gravity)*dt,-tuning.lift*1.12,305);p.y+=p.vy*dt
    if(p.y<=15||p.y>=H-15){const reason=p.y<=15?'roof':'lake';p.y=clamp(p.y,15,H-15);hit(reason);if(state.phase==='result')return}
    state.distance+=speed*dt*.28
    for(const g of state.gates){
      g.x-=speed*dt
      const close=Math.abs(g.x-PX)<g.w/2+R
      if(close&&!g.ring&&Math.abs(p.y-g.ringY)<=tuning.ringRadius){g.ring=true;state.rings++;g.airmail=dash&&Math.abs(p.y-g.ringY)<=tuning.ringRadius*.72;if(g.airmail)emit('airmail',{gate:g.id});if(g.shield){state.shield=true;emit('shield',{gate:g.id})}emit('ring',{gate:g.id,dash})}
      if(close&&(p.y-R<g.y-g.gap || p.y+R>g.y+g.gap) && !g.broken){
        if(dash&&g.fragile){g.broken=true;emit('break',{gate:g.id})}
        else {hit(g.type,g);if(state.phase==='result')return}
      }
      if(!g.passed&&g.x+g.w/2<PX-R){
        g.passed=true;state.gatesPassed++;state.combo=g.ring?state.combo+1:0
        const delta=8+(g.ring?4+Math.min(8,state.combo):0)+(g.broken?6:0)+(g.airmail?8:0)
        state.score+=delta;state.level=1+Math.floor(state.gatesPassed/6)
        emit('score',{delta,gate:g.id,combo:state.combo});if(state.combo>=2)emit('combo',{combo:state.combo})
        if(state.gatesPassed%6===0)emit('level',{level:state.level})
      }
    }
    if(state.gates[0].x<-42){state.gates.shift();state.gates.push(gate(state.gates.at(-1).x+tuning.spacing))}
  }
  return {state,start,down,up,tick}
}
const int=(n,cap)=>Math.min(cap,Math.max(0,Math.floor(Number(n)||0)))
export function resultOf(s,previousBest=0){return {score:int(s.score,1e9),maxLevel:int(Math.max(previousBest,s.score),100000),
  moveCount:int(s.moves,1e6),durationMs:int(s.t*1000,86400000),endedReason:'collision',
  extra:{distanceM:int(s.distance,1e6),ringsPassed:int(s.rings,100000),dashCount:int(s.dashes,100000)}}}
