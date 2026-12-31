// The full rope and cargo share one inset rectangle, including the two sides.
export const W=360,H=440,AX=180,AY=50,PAD=22,HOME=22,LAST=24
export const defaults=Object.freeze({swing:1.00,extend:290,reel:190,aimHelp:.035,firstQuota:58,seconds:16,comboBonus:9})
export const limits={swing:[.65,1.55],extend:[200,460],reel:[125,350],aimHelp:[0,.13],firstQuota:[34,90],seconds:[10,35],comboBonus:[0,15]}
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const styles=['青瓷浅湾','琥珀沉船','钟乳回廊','月白晶窟','沉箱档案','茶金深渊']
export function maxLength(a) {
  const sx=Math.sin(a),cy=Math.cos(a)
  return Math.max(HOME,Math.min((H-PAD-AY)/Math.max(.001,cy),Math.abs(sx)<.000001?Infinity:(sx<0?AX-PAD:W-PAD-AX)/Math.abs(sx)))
}
export function tip(a,len){const l=clamp(len,HOME,maxLength(a));return {x:clamp(AX+Math.sin(a)*l,PAD,W-PAD),y:clamp(AY+Math.cos(a)*l,PAD,H-PAD)}}
const random=seed=>{let s=seed>>>0;return ()=>((s=(Math.imul(1664525,s)+1013904223)>>>0)/4294967296)}
function item(id,type,x,y,r,value,hue,price){return {id,type,x,y,r,value,hue,price,taken:false}}
export function site(seed,level,tune=defaults){
  const rng=random((seed+level*9973)>>>0),items=[],lanes=[-.78,-.49,-.23,.03,.29,.55,.83]
  const pick=(angle,dist)=>tip(angle,Math.min(dist,maxLength(angle)-9))
  const gems=['jade','amber','lilac'],base=[22,34,26,11,29,23,38]
  for(let i=0;i<lanes.length;i++){
    const a=lanes[i]+(rng()-.5)*.10,p=pick(a,140+(i%3)*32+rng()*15),type=i===3||(level>=17&&i===1)?'stone':(i===6||(level>=13&&level%3===0&&i===5)?'parcel':'gem')
    items.push(item('s'+level+'-'+i,type,p.x,p.y,type==='stone'?16:12,base[i],gems[(i+level)%3],14+Math.floor(rng()*45)))
  }
  for(let i=0;i<5;i++){
    const a=[-.4,-.20,.05,.24,.40][i]+(rng()-.5)*.05,p=pick(a,274+rng()*40),type=i===2?'parcel':i===4&&level>=6?'stone':'gem'
    items.push(item('d'+level+'-'+i,type,p.x,p.y,type==='stone'?17:13,30+i*3,gems[(i+level+1)%3],22+Math.floor(rng()*49)))
  }
  return {level,name:styles[Math.floor((level-1)/4)]+' · '+String((level-1)%4+1).padStart(2,'0'),
    target:Math.floor(tune.firstQuota+(level-1)*2.9),seconds:tune.seconds+Math.min(9,(level-1)*.34),
    bombs:level%4===0||level>=21?2:1,items}
}
export function makeDive(seed,tune={...defaults},emit=()=>{}){
  const s={phase:'intro',seed,level:1,score:0,stageScore:0,timeLeft:0,t:0,stageT:0,mode:'voyage',moves:0,combo:0,
    distance:0,turn:0,bombsUsed:0,misses:0,lastHue:'',lastCatch:'',reason:'',player:{x:AX,y:AY+HOME},safeTop:AY,
    hook:{a:0,len:HOME,mode:'swing',cargo:null},items:[],bestCombo:0,resonance:0,reveal:null,fx:null}
  let waveT=0,offset=0
  function arrive(level){
    const d=site(seed,level,tune);Object.assign(s,{level,levelName:d.name,target:d.target,timeLeft:d.seconds,bombs:d.bombs,items:d.items,stageScore:0,
      stageT:0,combo:0,lastHue:'',reveal:null,fx:null,hook:{a:0,len:HOME,mode:'swing',cargo:null}});waveT=0;offset=0
    s.player=tip(0,HOME);if(level>1)emit('level',{level,target:d.target})
  }
  arrive(1)
  function start(){if(s.phase!=='intro')return;s.phase='playing';emit('phase',{phase:'playing'})}
  function end(reason){s.phase='result';s.reason=reason;emit('phase',{phase:'result',reason})}
  function drop(){if(s.phase!=='playing'||s.hook.mode!=='swing'||s.timeLeft<=0)return false
    if(tune.aimHelp>0&&s.level<=4){let best={err:tune.aimHelp,gap:Infinity,a:s.hook.a}
      for(const o of s.items.filter(o=>!o.taken)){
        const a=Math.atan2(o.x-AX,o.y-AY),gap=Math.abs(a-s.hook.a),width=Math.asin((o.r+3)/Math.hypot(o.x-AX,o.y-AY)),err=Math.max(0,gap-width)
        if(err<=tune.aimHelp&&(err<best.err||(err===best.err&&gap<best.gap)))best={err,gap,a}
      }
      s.hook.a+=clamp(best.a-s.hook.a,-tune.aimHelp,tune.aimHelp)
    }
    s.hook.mode='out';s.moves++;s.turn++;emit('input',{kind:'drop',angle:s.hook.a});return true
  }
  function nudge(dir){if(s.phase==='playing'&&s.hook.mode==='swing'){offset=clamp(offset+Math.sign(dir)*.095,-.23,.23);s.hook.a=clamp(s.hook.a+Math.sign(dir)*.095,-1.06,1.06);emit('input',{kind:'trim',dir})}}
  function bomb(){const h=s.hook;if(s.phase!=='playing'||h.mode!=='home'||h.cargo?.type!=='stone'||s.bombs<=0)return false
    s.bombs--;s.bombsUsed++;h.cargo.taken=true;s.fx={kind:'dust',...s.player,at:s.t};h.cargo=null;emit('blast',{remaining:s.bombs});return true
  }
  function delivered(o){
    const p=o.type==='parcel'?o.price:o.value;let extra=0
    if(o.type==='gem'){
      s.combo++;s.bestCombo=Math.max(s.bestCombo,s.combo)
      const nearby=s.items.filter(v=>v!==o&&!v.taken&&v.type==='gem'&&Math.hypot(v.x-o.x,v.y-o.y)<112)
      if(s.combo>=2&&nearby.length){extra=Math.min(20,tune.comboBonus+Math.min(s.combo,5)+(s.lastHue===o.hue?2:0));s.resonance++
        s.fx={kind:'resonance',x:o.x,y:o.y,at:s.t,nearby:nearby.map(v=>v.id)};emit('resonance',{bonus:extra,combo:s.combo})}
      s.lastHue=o.hue
    }else{s.combo=0;s.lastHue=''}
    if(o.type==='parcel'){s.reveal={value:p,at:s.t};emit('reveal',{value:p})}
    s.score+=p+extra;s.stageScore+=p+extra;s.lastCatch=o.type;s.turn++;emit('score',{kind:o.type,points:p+extra,combo:s.combo})
  }
  function tick(dt){
    if(s.phase!=='playing')return;s.t+=dt;s.stageT+=dt;s.timeLeft=Math.max(0,s.timeLeft-dt)
    const h=s.hook
    if(h.mode==='swing'){waveT+=dt*(tune.swing+Math.min(.38,(s.level-1)*.017));offset*=Math.exp(-dt*1.8);h.a=clamp(Math.sin(waveT)*1.035+offset,-1.075,1.075);h.len=HOME}
    else if(h.mode==='out'){const old=h.len,endLen=Math.min(h.len+tune.extend*dt,maxLength(h.a));h.len=endLen
      let first=null,min=Infinity;const dx=Math.sin(h.a),dy=Math.cos(h.a)
      for(const o of s.items){if(o.taken)continue;const mx=o.x-AX,my=o.y-AY,t=mx*dx+my*dy,k=Math.abs(mx*dy-my*dx)
        if(k>o.r+5)continue;const near=t-Math.sqrt(Math.max(0,(o.r+5)**2-k*k))
        if(near<=endLen&&t+o.r+5>=old&&near<min){min=near;first=o}}
      if(first){h.len=clamp(min,HOME,endLen);h.cargo=first;h.mode='home';emit('caught',{id:first.id,kind:first.type})}
      else if(h.len>=maxLength(h.a)-.001){h.mode='home';s.combo=0;s.misses++;emit('miss',{angle:h.a})}
    }else{const factor=h.cargo?.type==='stone'?.57:h.cargo?.type==='parcel'?.75:h.cargo?.type==='gem'?.87:1.28
      h.len=Math.max(HOME,h.len-tune.reel*factor*dt)
      if(h.len<=HOME+.001){const o=h.cargo;h.cargo=null;h.mode='swing';if(o){o.taken=true;delivered(o)}
        if(s.stageScore>=s.target){if(s.level===LAST){end('won');return}arrive(s.level+1);return}}}
    s.player=tip(h.a,h.len);s.distance=h.len
    if(s.timeLeft<=0&&(h.mode==='swing'||(!h.cargo && h.mode==='home')))end('lost')
  }
  return {state:s,start,drop,bomb,nudge,tick}
}
export function resultOf(s){return {score:Math.min(1e9,Math.max(0,Math.floor(s.score))),maxLevel:clamp(s.level,1,LAST),
  durationMs:Math.round(s.t*1000),moveCount:s.moves,endedReason:s.reason==='won'?'won':'lost',
  extra:{levelName:s.levelName,targetScore:s.target,bombsUsed:Math.min(1000,s.bombsUsed)}}}
