import {specOf,poseOf,solve,legalMoves,solved} from './solver.js'
import {DEFAULTS,LIMITS} from './tuning.ts'
export const starsFor=(moves,opt,hints,undos)=>moves<=opt&&!hints&&!undos?3:moves<=opt+2&&hints<=1?2:1
export function createShift(levels,emit=()=>{}){
 const config={...DEFAULTS};let s,hist=[],prev
 function puzzle(index){
  const l=levels[index];Object.assign(s,{level:index+1,levelIndex:index,name:l.name,optimal:l.optimal,spec:specOf(l),pose:poseOf(l),selected:0,steps:0,hints:0,undos:0,hint:null,nextHintAt:0,stars:0,phase:'playing',reason:''})
  hist=[];return s
 }
 function start({seed=1,mode='campaign',level}={}){
  const isPractice=mode==='practice';s={seed:seed>>>0,mode:isPractice?'practice':'campaign',time:0,cleared:0,moves:0,totalCells:0,hintsUsed:0,undosUsed:0,bumps:0,score:0,combo:0}
  puzzle(isPractice?Math.max(0,Math.min(levels.length-1,level??((s.seed>>>0)%levels.length))):0);emit('phase',{phase:s.phase,level:s.level});return s
 }
 function pause(){if(s.phase==='playing'){prev=s.phase;s.phase='paused';emit('pause',{})}}
 function resume(){if(s.phase==='paused'){s.phase=prev||'playing';emit('phase',{phase:s.phase})}}
 function tick(dt){if(s.phase!=='playing')return;s.time+=dt*1000;if(s.hint&&s.time>s.hint.until)s.hint=null}
 function bump(detail){s.bumps++;emit('collision',detail);return false}
 function move(i,d){
  if(s.phase!=='playing'||!Number.isInteger(i)||!s.spec[i]||!Number.isSafeInteger(d)||!d)return false
  if(!legalMoves(s.spec,s.pose).some(m=>m.i===i&&m.d===d))return bump({i,d})
  hist.push(s.pose.slice());if(hist.length>100)hist.shift();s.pose=s.pose.slice();s.pose[i]+=d;s.moves++;s.steps++;s.totalCells+=Math.abs(d);s.selected=i;s.hint=null
  emit('slide',{i,d,steps:s.steps});if(solved(s.spec,s.pose)){
   s.cleared++;s.stars=starsFor(s.steps,s.optimal,s.hints,s.undos);s.combo=s.stars===3?s.combo+1:0
   s.score=Math.max(0,10000*s.cleared-s.totalCells*10-Math.floor(s.time/1000)-config.hintPenalty*s.hintsUsed-config.undoPenalty*s.undosUsed)
   s.phase='result';s.reason=s.mode==='practice'?'practice-cleared':s.level===levels.length?'won':'level-cleared';emit('settled',{stars:s.stars,score:s.score,reason:s.reason})
  }return true
 }
 function next(){if(s.phase==='result'&&s.reason==='level-cleared'){puzzle(s.levelIndex+1);emit('level',{level:s.level});return true}return false}
 function undo(){
  if(s.phase!=='playing'||!hist.length||s.undos>=config.undoLimit)return false
  s.pose=hist.pop();s.undos++;s.undosUsed++;s.hint=null;emit('undo',{used:s.undos});return true
 }
 function hint(){
  if(s.phase!=='playing'||s.hints>=config.hintLimit||s.time<s.nextHintAt)return false
  const r=solve(s.spec,s.pose);if(!r.ok||!r.moves.length)return false
  s.hints++;s.hintsUsed++;s.nextHintAt=s.time+config.hintCooldownMs;s.hint={...r.moves[0],until:s.time+config.hintVisibleMs}
  emit('hint',{i:s.hint.i,d:s.hint.d,used:s.hints});return true
 }
 return {get state(){return s},get tuning(){return {...config}},start,next,move,undo,hint,pause,resume,tick,bump,
  intro(){s.phase='intro'},select(i){if(s.phase==='playing'&&s.spec[i])s.selected=i},
  setTuning(k,v){if(!Object.hasOwn(LIMITS,k)||!Number.isFinite(v)||v<LIMITS[k][0]||v>LIMITS[k][1])throw RangeError(k);config[k]=v},
  snapshot:()=>({...JSON.parse(JSON.stringify(s)),timeLeft:Math.max(0,s.nextHintAt-s.time),remainingUndo:Math.max(0,config.undoLimit-s.undos)})}
}
