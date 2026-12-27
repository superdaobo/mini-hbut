import {cutBlockAgainstBase,scoreForSuccessfulDrop} from './stack.js'
import {TUNING} from './tuning.js'
export const W=360,H=410, START=16, END=328
export const faces=['阅览廊','银杏窗','钟楼檐','茶书阁','南湖灯','星阶台']
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b))
function rand(s){s.rng=(Math.imul(s.rng,1664525)+1013904223)>>>0;return s.rng/4294967296}
function spawn(s,t){
  const b=s.blocks.at(-1), span=END-START-b.width
  const fromLeft=s.layers? s.layers%2===0:rand(s)>.5
  s.moving={left:fromLeft?START:START+span,width:b.width,v:fromLeft?1:-1,
    speed:Math.min(t.speedCap,t.baseSpeed+s.layers*t.speedStep+Math.max(0,s.layers-15)*t.lateBoost),windPhase:rand(s)*Math.PI*2}
  s.shotMs=0
}
export function newGame(seed,t=TUNING){
  const b={left:(START+END-t.initialWidth)/2,width:t.initialWidth,layer:0,perfect:true}
  const s={seed:seed>>>0,phase:'playing',rng:seed>>>0,score:0,layers:0,perfectCount:0,perfectCombo:0,peakCombo:0,elapsedMs:0,shotMs:0,
    slow:0,cooldown:0,repairs:1,repairsUsed:0,awarded:false,moves:0,reason:'',last:'ready',wind:0,blocks:[b],moving:null}
  spawn(s,t);return s
}
export function advance(s,dt,t=TUNING){
  if(s.phase!=='playing')return
  s.elapsedMs+=dt*1000;s.shotMs+=dt*1000;s.cooldown=Math.max(0,s.cooldown-dt*1000)
  if(s.shotMs>=t.shotMs){s.phase='result';s.reason='timeout';s.last='timeout';return}
  let m=s.moving
  s.wind=s.layers>=5?Math.sin(s.elapsedMs*.0016+m.windPhase)*t.wind*Math.min(1,(s.layers-4)/8):0
  const slow=s.slow>0?.42:1;s.slow=Math.max(0,s.slow-dt*1000)
  const l=START, r=END-m.width
  m.left+=(m.v*m.speed+s.wind)*dt*slow
  if(m.left<l){m.left=l+(l-m.left);m.v=1}
  if(m.left>r){m.left=r-(m.left-r);m.v=-1}
  m.left=clamp(m.left,l,r)
}
export function drop(s,t=TUNING){
  if(s.phase!=='playing'||s.cooldown>0)return null
  const m=s.moving,b=s.blocks.at(-1)
  const c=cutBlockAgainstBase(m,b,Math.max(t.perfectMin,m.width*t.perfectRatio))
  s.moves++
  if(c.missed){s.phase='result';s.last='miss';s.reason='miss';return {type:'collision',offset:m.left-b.left}}
  s.perfectCombo=c.perfect?s.perfectCombo+1:0;s.perfectCount+=Number(c.perfect);s.peakCombo=Math.max(s.peakCombo,s.perfectCombo)
  const gain=scoreForSuccessfulDrop({perfect:c.perfect,perfectCombo:s.perfectCombo});s.score+=gain;s.layers++
  const placed={left:c.overlapLeft,width:c.overlapWidth,layer:s.layers,perfect:c.perfect}
  s.blocks.push(placed); if(s.blocks.length>14)s.blocks.shift()
  if(s.layers>=10&&!s.awarded){s.awarded=true;s.repairs++}
  s.last=c.perfect?'perfect':'cut';s.slow=c.perfect?t.slowMs:0;s.cooldown=105;spawn(s,t)
  return {type:s.last,gain,layer:s.layers,width:placed.width,combo:s.perfectCombo}
}
export function repair(s,t=TUNING){
  if(s.phase!=='playing'||s.repairs<1||s.layers<1||s.cooldown>0)return false
  const b=s.blocks.at(-1);if(b.width>=t.initialWidth-1)return false
  const w=Math.min(t.initialWidth,b.width+t.repairWidth)
  b.left=clamp(b.left-(w-b.width)/2,START,END-w);b.width=w
  s.moving.width=w;s.moving.left=clamp(s.moving.left,START,END-w);s.repairs--;s.repairsUsed++;s.last='repair';s.cooldown=115;return true
}
export function shapes(s) {
  // Camera slides upward after eight floors; only on-screen blocks are rendered and reported.
  const tilt=13,d=7,gap=21
  const levelY=n=>Math.min(355,355-Math.min(s.layers,8)*gap)+(s.layers-n)*gap
  const bxs=s.blocks.map(b=>({...b,x:b.left,y:levelY(b.layer),dx:tilt,dy:d})).filter(b=>b.y>=44&&b.y+18<=H-16)
  const m=s.moving, base=bxs.at(-1)
  const active=m?{...m,x:m.left,y:base.y-gap-11,dx:tilt,dy:d,layer:s.layers+1}:null
  return {blocks:bxs,moving:active,base}
}
