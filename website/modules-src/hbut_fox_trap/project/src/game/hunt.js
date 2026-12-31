import {size,center,edge,rim,neigh,exits,mix} from './hex.js'
export const TITLES=['茶亭初见','斜阳石阶','南湖浅湾','银杏小径','书院晚风','赵熊门前','月牙池畔','东亭纸灯','桥下小憩','仲夏浮萍','香樟绕路','图书馆前','琴声花径','钟楼回廊','雨后青瓦','莲池问影','茶坊灯火','晚钟未歇','日落六角亭','狐影归巢']
export const TUNING=Object.freeze({thinkMs:310,hopMs:260,hintMs:2000,clearBase:430,stepBonus:62,cueMs:920})
const ranges={thinkMs:[120,400],hopMs:[125,380],hintMs:[1800,8000],clearBase:[200,900],stepBonus:[15,100],cueMs:[250,1200]}
export function tune(t,k,v){if(!ranges[k]||!Number.isFinite(v)||v<ranges[k][0]||v>ranges[k][1])throw RangeError('范围错误');t[k]=Math.round(v)}
export function fromLayout(layout,stage=0){const land=new Uint8Array(size);for(const i of layout.pond)land[i]=1;for(const i of layout.tables)land[i]=2
 return {wall:Array.from(land),fox:center,turn:0,traps:0,status:'playing',path:[],previous:center,stage,limit:layout.limit,tie:layout.tie,smokes:stage>=8?1:0,smokeOn:stage>=8?2+(layout.tie%2):0,reason:'',waited:false}}
export const canPlace=(s,i)=>Number.isInteger(i)&&i>=0&&i<size&&s.status==='playing'&&i!==s.fox&&!s.wall[i]
export const warned=s=>s.smokes>0&&s.turn+1===s.smokeOn
export function pickStep(s){
 const e=exits(s.fox,s.wall);if(!e.available.length)return null
 let choices=e.routes
 if(s.stage<5&&s.turn%3===1){const sideways=neigh[s.fox].filter(j=>!s.wall[j]&&j!==s.previous&&e.exitD[j]===e.distance)
  if(sideways.length&&mix(s.tie+s.turn)%3===0)choices=sideways}
 return choices.slice().sort((a,b)=>mix(s.tie^Math.imul(a+11,2654435761)^s.turn)-mix(s.tie^Math.imul(b+11,2654435761)^s.turn))[0]??null
}
export function place(s,i){
 if(!canPlace(s,i))return false
 const smoke=warned(s);s.wall[i]=3;s.traps++;s.turn++;s.path=[];s.wasSmoke=false;s.wasRest=false
 const noRoute=()=>!exits(s.fox,s.wall).available.length
 if(noRoute()){s.status='won';s.reason='enclosed';return true}
 // Early chapters telegraph one turn of tea break after a placement. Only legal BFS steps can escape.
 const rest=s.stage<4&&s.turn===2&&!s.waited
 if(rest){s.waited=true;s.wasRest=true}
 else {const hops=smoke?2:1;if(smoke){s.smokes--;s.wasSmoke=true}
  for(let k=0;k<hops;k++){const j=pickStep(s);if(j===null){s.status='won';s.reason='enclosed';break}
   s.previous=s.fox;s.fox=j;s.path.push(j);if(edge(j)){s.status='lost';s.reason='escaped';break}}}
 if(s.status==='playing'&&s.turn>=s.limit){s.status='lost';s.reason='out_of_turns'}return true
}
// Visible beginner clue: grade a single fence by the current public routes, never load a puzzle witness.
export function teaClue(s){let choice=-1,best=-Infinity
 for(let i=0;i<size;i++)if(canPlace(s,i)){const nw=s.wall.slice();nw[i]=3;const e=exits(s.fox,nw)
  if(!e.available.length)return i
  let replies=(s.stage<4&&s.turn===1)?[s.fox]:e.routes
  if(warned(s))replies=replies.flatMap(j=>edge(j)?[j]:exits(j,nw).routes)
  let worst=Infinity
  for(const j of replies){if(edge(j)){worst=-1e5;break}
   const after=exits(j,nw);let seal=false
   for(let k=0;k<size&&!seal;k++)if(k!==j&&!nw[k]){nw[k]=1;seal=!exits(j,nw).available.length;nw[k]=0}
   worst=Math.min(worst,(seal?220:0)+after.distance*31-after.available.length*18-after.routes.length*6)
  }
  const worth=worst+e.distance*2-e.available.length
  if(worth>best){best=worth;choice=i}}return choice}
export function copy(s){return {...s,wall:s.wall.slice(),path:s.path.slice()}}
export function grade(s,t=TUNING){return s.status==='won'?t.clearBase+Math.max(0,s.limit-s.turn)*t.stepBonus+s.stage*19:0}
// Authoring-only witness checker. Uses legal placements and actual fox rules; no outcome override.
export function solve(start,maxNodes=130){let nodes=0;const seen=new Set()
 function visit(s,depth){if(s.status==='won')return [];if(s.status!=='playing'||depth<=0||++nodes>maxNodes)return null
  const key=s.fox+':'+s.turn+':'+s.wall.join('');if(seen.has(key))return null;seen.add(key)
  const cand=[];for(let i=0;i<size;i++)if(canPlace(s,i)){const v=copy(s);place(v,i);if(v.status==='won')return[i];if(v.status==='lost')continue
   const e=exits(v.fox,v.wall),f=exits(s.fox,s.wall);cand.push({i,v,quality:e.distance*20-e.available.length*12-e.routes.length*6+(f.routes.includes(i)?3:0)})}
  cand.sort((a,b)=>b.quality-a.quality);for(const {i,v} of cand.slice(0,9)){const path=visit(v,depth-1);if(path)return[i,...path]}return null}
 return visit(start,start.limit)
}
