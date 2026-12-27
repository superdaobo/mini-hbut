export const STAMPS=['钟楼','钢笔','茶壶','相机','电车','灯笼','书册','莲花','纸鸢','校门','自行车','收音机']
export const PAGES=['新生邮戳','湖边茶笺','图书借条','返校车票','南湖灯影','银杏剪影','错页标本','晴窗底片','夜行手记','风里钟声','未寄明信片','学院藏印册']
export const TUNING=Object.freeze({mismatchMs:600,foundMs:340,previewMs:910,comboMs:3500,comboAward:30,baseSec:16,growthSec:3,inkGrantMs:700,missPenalty:4,dailyMs:60000})
const ranges={mismatchMs:[320,1000],foundMs:[210,620],previewMs:[400,1450],comboMs:[1600,6500],comboAward:[5,60],baseSec:[8,25],growthSec:[1,5],inkGrantMs:[0,1250],missPenalty:[0,15],dailyMs:[60000,60000]}
export function tune(t,k,v){const r=ranges[k];if(!r||!Number.isFinite(v)||v<r[0]||v>r[1])throw RangeError('参数越界');t[k]=Math.round(v)}
export function dailyKey(date=new Date()){const d=new Date(date.getTime()+8*3600000);return d.toISOString().slice(0,10)}
export function seedFromDate(key){let h=2166136261;for(const ch of 'HBUT-postcard-'+key){h=Math.imul(h^ch.charCodeAt(0),16777619)>>>0}return h}
export const pairsFor=l=>[3,3,4,4,5,5,6,6,7,8,9,10][l]
function random(s){s.rng=(Math.imul(s.rng,1664525)+1013904223)>>>0;return s.rng/4294967296}
function shuffle(a,s){const b=a.slice();for(let i=b.length-1;i>0;i--){const j=Math.floor(random(s)*(i+1));[b[i],b[j]]=[b[j],b[i]]}return b}
function deck(s){const n=pairsFor(s.levelIndex),kinds=shuffle(STAMPS.map((_,i)=>i),s).slice(0,n);s.cards=shuffle([...kinds,...kinds],s);s.matched=Array(n*2).fill(false);s.open=[];s.lock='';s.wait=0;s.swap=null;s.pairs=0}
export function newPage(seed,l=0,daily=false,t=TUNING){const level=Math.max(0,Math.min(PAGES.length-1,Math.trunc(l)))
 const s={seed:seed>>>0,rng:seed>>>0,t,levelIndex:level,levelNumber:level+1,daily,status:'playing',score:0,totalMoves:0,totalMistakes:0,combo:0,peak:0,swapCount:0,elapsed:0,leftMs:daily?60000:(t.baseSec+t.growthSec*level)*1000,pagesCleared:0,inkUsed:0,lastGrant:0,lastPair:-1e6,events:[]};deck(s);return s}
const emit=(s,type,data={})=>{s.events.push({type,data})}
export function flip(s,i){if(s.status!=='playing'||s.lock||!Number.isInteger(i)||i<0||i>=s.cards.length||s.matched[i]||s.open.includes(i))return false
 s.lastGrant=0;s.open.push(i);emit(s,'flip',{slot:i,face:s.cards[i]});if(s.open.length===1)return true
 const [a,b]=s.open;s.totalMoves++
 if(s.cards[a]===s.cards[b]){s.combo=s.elapsed-s.lastPair<=s.t.comboMs?s.combo+1:1;s.lastPair=s.elapsed;s.peak=Math.max(s.peak,s.combo);s.pairs++
  if(!s.daily&&s.inkUsed<2){s.lastGrant=s.t.inkGrantMs;s.leftMs+=s.lastGrant;s.inkUsed++}
  const gain=90+s.levelIndex*6+Math.min(6,Math.max(0,s.combo-1))*s.t.comboAward;s.score=Math.min(1e9,s.score+gain);s.lock='found';s.wait=s.t.foundMs;emit(s,'pair',{a,b,combo:s.combo,gain})
 }else{s.totalMistakes++;s.score=Math.max(0,s.score-s.t.missPenalty);s.combo=0;s.lastPair=-1e6;s.lock='miss';s.wait=s.t.mismatchMs;emit(s,'miss',{a,b})}
 return true
}
function startSwap(s){const options=s.cards.map((_,i)=>i).filter(i=>!s.matched[i]);if(options.length<4)return false
 const shuffled=shuffle(options,s),a=shuffled[0],b=shuffled.find(i=>s.cards[i]!==s.cards[a]);if(b===undefined)return false
 s.swap=[a,b];s.lock='preview';s.wait=s.t.previewMs;emit(s,'swap-preview',{a,b});return true}
function finishPage(s){s.pagesCleared++;emit(s,'page',{level:s.levelIndex,cleared:s.pagesCleared})
 if(s.daily){s.levelIndex=Math.min(11,s.levelIndex+1);s.levelNumber=s.levelIndex+1;deck(s);return}
 s.status='won';emit(s,'terminal',{status:'won'})}
export function tickMemoryGame(s,delta){if(s.status!=='playing'||!Number.isFinite(delta)||delta<=0)return s
 const dt=Math.min(delta,s.leftMs);s.elapsed+=dt;s.leftMs=Math.max(0,s.leftMs-dt)
 if(s.lock){s.wait-=dt;if(s.wait<=0){
  if(s.lock==='found'){s.open.forEach(i=>{s.matched[i]=true});s.open=[];s.lock=''
   if(s.pairs===s.cards.length/2)finishPage(s)
   else if(s.levelIndex>=6&&(s.pairs-1)%3===0)startSwap(s)
  }else if(s.lock==='miss'){s.open=[];s.lock='';emit(s,'closed')}
  else if(s.lock==='preview'){const [a,b]=s.swap;[s.cards[a],s.cards[b]]=[s.cards[b],s.cards[a]];s.swap=null;s.swapCount++;s.lock='';emit(s,'swap-applied',{a,b})}
  s.wait=Math.max(0,s.wait)
 }}
 if(s.status==='playing'&&s.leftMs<=1e-6){s.leftMs=0
  if(!s.daily&&s.lock==='found'&&s.pairs===s.cards.length/2){s.open.forEach(i=>{s.matched[i]=true});s.open=[];s.lock='';finishPage(s)}
  else{s.status='lost';emit(s,'terminal',{status:'lost'})}}
 return s
}
export function visible(s,i){return s.open.includes(i)||s.matched[i]?s.cards[i]:null}
