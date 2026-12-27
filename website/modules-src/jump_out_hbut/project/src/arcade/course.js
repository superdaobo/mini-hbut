import { defaults,limits } from './tuning.ts'
import {BUILDING_TYPES} from '../utils/constants.js'
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
export function createCourse(notify=()=>{}){
 const tuning={...defaults};let s,rand,stateBefore,landedBefore
 const rng=()=>{rand=(Math.imul(rand,1664525)+1013904223)>>>0;return rand/4294967296}
 function roof(i){return {type:BUILDING_TYPES[(Math.floor(rng()*BUILDING_TYPES.length)+i)%BUILDING_TYPES.length],
  feature:i===0?'roof':i%4===2?'spring':i%4===3?'glide':'roof',rise:Math.round(rng()*26-13)}}
 function newTarget(){
  s.from=s.to??roof(0);s.to=roof(s.jumps+1)
  s.target=.35+rng()*(s.jumps<2?.35:.5)
  if(s.to.type===s.from.type)s.to.type=BUILDING_TYPES[(BUILDING_TYPES.indexOf(s.to.type)+3)%BUILDING_TYPES.length]
  s.window=tuning.window+(s.jumps<2?tuning.noviceBonus:0)
  s.charge=0;s.error=0;s.flight=0;s.motion='ready';s.turnTime=0;s.glided=false;s.targetX=152+s.target*95
 }
 function start(seed=Date.now()>>>0){
  rand=seed>>>0
  s={phase:'playing',motion:'ready',edgeSaved:false,score:0,level:1,combo:0,jumps:0,moves:0,seed:rand,time:0,turnTime:0,
   charge:0,target:0,window:0,flight:0,player:{x:67,y:248},safeTop:0,reason:'',targetX:0,from:null,to:null}
  newTarget();stateBefore=null;landedBefore=false;notify('phase',{phase:s.phase,seed:s.seed});return s
 }
 function finish(reason){s.phase='result';s.reason=reason;s.motion='done';s.charge=0;notify('phase',{phase:'result',reason,score:s.score})}
 function press(){
  if(s.phase!=='playing')return
  if(s.motion==='air'&&s.from.feature==='glide'&&!s.glided){s.glided=true;s.error+=tuning.glideBonus*.32;notify('glide',{});return}
  if(s.motion!=='ready')return
  s.motion='charge';s.charge=0;notify('input',{kind:'press'})
 }
 function release(){
  if(s.phase!=='playing'||s.motion!=='charge')return
  s.moves++;s.motion='air';s.flight=0;s.error=s.charge-s.target;s.effort=s.charge
  notify('jump',{charge:s.charge,target:s.target,error:s.error,feature:s.from.feature})
 }
 function pause(){if(s.phase!=='playing')return;stateBefore=s.motion==='charge'?'ready':s.motion;s.phase='paused';s.motion='pause';s.charge=0;notify('pause',{})}
 function resume(){if(s.phase!=='paused')return;s.phase='playing';s.motion=stateBefore||'ready';notify('phase',{phase:'playing'})}
 function tick(dt){
  if(s.phase!=='playing')return
  const ms=dt*1000;s.time+=ms;s.turnTime+=ms
  if((s.motion==='ready'||s.motion==='charge')&&s.turnTime>tuning.gateMs){finish('timeout');return}
  if(s.motion==='charge')s.charge=Math.min(tuning.maxHold,s.charge+ms/tuning.chargeMs*(s.from.feature==='spring'?tuning.springRate:1))
  if(s.motion==='air'){
   s.flight=clamp(s.flight+ms/(tuning.airMs*(s.from.feature==='glide'?tuning.glideTime:1)),0,1)
   if(s.flight>=1){
    const ok=Math.abs(s.error)<=s.window+.00001
    const saved=!ok&&!s.edgeSaved&&Math.abs(s.error)<=s.window+tuning.graceEdge
    if(saved){s.edgeSaved=true;notify('edge-save',{offset:s.error,level:s.level})}
    if(!ok&&!saved){s.lastOffset=s.error;finish(s.error<0?'short':'long');return}
    const perfect=Math.abs(s.error)<=tuning.perfect
    s.combo=perfect?s.combo+1:0;s.jumps++;s.level=1+s.jumps
    s.score+=10+(perfect?5*Math.min(s.combo,5):0)+(s.from.feature==='glide'&&s.glided?3:0)
    s.motion='land';s.landTime=0;landedBefore=true
    notify('land',{perfect,saved,combo:s.combo,score:s.score,jumps:s.jumps,feature:s.to.feature})
   }
  }else if(s.motion==='land'){
   s.landTime+=ms
   if(s.landTime>=tuning.landingMs){if(s.jumps>=tuning.runway){finish('cleared');return}
     newTarget();landedBefore=false;notify('level',{level:s.level})}
  }
 }
 function intro(seed){start(seed);s.phase='intro';s.motion='intro'}
 return {start,intro,press,release,pause,resume,tick,get state(){return s},get tuning(){return {...tuning}},
  setTuning(k,v){if(!Object.hasOwn(limits,k)||!Number.isFinite(v))throw Error('未知参数');const [a,b]=limits[k];if(v<a||v>b)throw RangeError(k);tuning[k]=v},
  snapshot(){return {...JSON.parse(JSON.stringify(s)),timeLeft:Math.max(0,tuning.gateMs-s.turnTime),lastLanding:landedBefore}}}
}
