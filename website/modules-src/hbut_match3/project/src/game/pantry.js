import {SIZE,TUNING,order} from './recipes.js'
export const N=SIZE, cells=N*N
const row=i=>Math.floor(i/N),col=i=>i%N
export const near=(a,b)=>Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b>=0&&a<cells&&b<cells&&Math.abs(row(a)-row(b))+Math.abs(col(a)-col(b))===1
const piece=(type,special='')=>({type,special})
export function random(s){s.rng=(Math.imul(1664525,s.rng)+1013904223)>>>0;return s.rng/4294967296}
const draw=s=>Math.floor(random(s)*s.recipe.colors)
export function groups(b){
 let lines=[];for(let axis=0;axis<2;axis++)for(let strip=0;strip<N;strip++){
  let line=[];const flush=()=>{if(line.length>=3)lines.push({idx:line,axis});line=[]}
  for(let k=0;k<N;k++){const i=axis?k*N+strip:strip*N+k;if(!b[i]||b[i].special==='rainbow'){flush();continue}
   if(line.length&&b[line[0]].type!==b[i].type)flush();line.push(i)}flush()
 }
 const components=[];for(const l of lines){
  const hits=components.filter(g=>l.idx.some(k=>g.ids.has(k))),g={ids:new Set(l.idx),lines:[l]}
  for(const old of hits){for(const i of old.ids)g.ids.add(i);g.lines.push(...old.lines);components.splice(components.indexOf(old),1)}components.push(g)
 }
 return components
}
const swapped=(b,a,d)=>{const t=b.slice();[t[a],t[d]]=[t[d],t[a]];return t}
function matchesAt(b,i){const t=b[i].type;if(b[i].special==='rainbow')return false;const x=col(i),y=row(i)
 for(const [dx,dy] of [[1,0],[0,1]]){let n=1;for(const dir of [-1,1]){let xx=x+dx*dir,yy=y+dy*dir;while(xx>=0&&xx<N&&yy>=0&&yy<N&&b[yy*N+xx]?.type===t&&b[yy*N+xx].special!=='rainbow'){n++;xx+=dx*dir;yy+=dy*dir}}if(n>=3)return true}return false}
export function legal(b){let out=[];for(let a=0;a<cells;a++)for(const d of [a+1,a+N])if(near(a,d)){
 const x=b[a],y=b[d];if(x.special==='rainbow'||y.special==='rainbow'||x.special&&y.special){out.push([a,d]);continue}
 if(x.type===y.type)continue;const sw=swapped(b,a,d);if(matchesAt(sw,a)||matchesAt(sw,d))out.push([a,d])
 }return out}
export function fresh(s){for(let att=0;att<100;att++){const b=[];for(let i=0;i<cells;i++){
 const blocked=new Set();if(col(i)>=2&&b[i-1].type===b[i-2].type)blocked.add(b[i-1].type);if(row(i)>=2&&b[i-N].type===b[i-2*N].type)blocked.add(b[i-N].type)
 let v=draw(s);while(blocked.has(v))v=(v+1)%s.recipe.colors;b.push(piece(v))}
 if(legal(b).length>=2)return b}
 // Construct a stable checkerboard with many opening moves, even after extremely unlucky draws.
 return Array.from({length:cells},(_,i)=>piece((row(i)+col(i))%2))}
export function start(seed,level=0,endless=false,t=TUNING){const spec=order(level,t),s={seed:seed>>>0,rng:seed>>>0,level:spec.level,recipe:spec,endless,board:[],score:0,movesLeft:spec.moves,moveLimit:spec.moves,moves:0,chain:0,chainPeak:0,ordersCleared:0,orderMade:false,collected:[0,0,0,0,0,0],specials:{line:0,rainbow:0,cross:0},status:'playing',shuffles:0};s.board=fresh(s);return s}
const inRow=i=>Array.from({length:N},(_,k)=>row(i)*N+k),inCol=i=>Array.from({length:N},(_,k)=>k*N+col(i))
export function resolve(s,initial,preferred,t=TUNING){
 let initialSet=initial,frames=[];for(let wave=1;wave<=22;wave++){
  const b=s.board,gs=groups(b);if(!gs.length&&!initialSet?.size)break
  const removed=new Set(initialSet||[]),preserve=new Map();initialSet=null
  for(const g of gs){for(const i of g.ids)removed.add(i)
   const longest=Math.max(...g.lines.map(l=>l.idx.length)),mixed=new Set(g.lines.map(l=>l.axis)).size>1
   const sp=longest>=5?'rainbow':mixed?'cross':longest===4?(g.lines[0].axis?'column':'row'):''
   if(sp){const mid=g.lines[0].idx[Math.floor(g.lines[0].idx.length/2)],i=[...preferred,mid,...g.ids].find(v=>g.ids.has(v)&&!b[v].special)
    if(i!==undefined){preserve.set(i,piece(b[i].type,sp));s.specials[sp==='row'||sp==='column'?'line':sp]++}}
  }
  const queue=[...removed];for(let at=0;at<queue.length;at++){const i=queue[at],v=b[i];if(!v?.special)continue
   let blast=v.special==='row'?inRow(i):v.special==='column'?inCol(i):v.special==='cross'?[...inRow(i),...inCol(i)]:b.flatMap((v2,j)=>v2.type===v.type?[j]:[])
   for(const j of blast)if(!removed.has(j)){removed.add(j);queue.push(j)}
  }
  const counted=[...removed].filter(i=>!preserve.has(i));if(!counted.length)break
  for(const i of counted)s.collected[b[i].type]++
  const crafted=[...preserve.values()].reduce((n,v)=>n+(v.special==='rainbow'?3:v.special==='cross'?2:1),0)
  const score=counted.length*10+(Math.min(wave,4)-1)*t.comboBonus*counted.length+t.craftBonus*crafted;s.score=Math.min(1e9,s.score+score)
  frames.push({before:b.slice(),clear:counted,created:[...preserve.entries()].map(([i,p])=>[i,p.special]),score,wave})
  let next=b.map((v,i)=>preserve.get(i)||(removed.has(i)?null:v))
  for(let x=0;x<N;x++){const line=inCol(x),kept=line.map(k=>next[k]).filter(Boolean),missing=N-kept.length,items=[...Array.from({length:missing},()=>piece(draw(s))),...kept];line.forEach((k,j)=>{next[k]=items[j]})}
  s.board=next;preferred=[];if(wave===22){s.board=fresh(s);s.shuffles++}
 }
 s.chain=frames.length;s.chainPeak=Math.max(s.chainPeak,s.chain)
 if(!legal(s.board).length){s.board=fresh(s);s.shuffles++;if(frames.length)frames.at(-1).shuffle=true}
 return frames
}
export function move(s,a,d,t=TUNING){if(s.status!=='playing'||!near(a,d))return {ok:false,frames:[]}
 const x=s.board[a],y=s.board[d],sw=swapped(s.board,a,d);let initial=null
 if(x.special==='rainbow'||y.special==='rainbow'){const both=x.special===y.special,other=x.special==='rainbow'?y:x;if(!both){const ri=x.special==='rainbow'?d:a;sw[ri]={...sw[ri],type:other.type}}initial=new Set(sw.flatMap((v,i)=>both||v.type===other.type||i===a||i===d?[i]:[]))}
 else if(x.special&&y.special)initial=new Set([a,d])
 else if(!matchesAt(sw,a)&&!matchesAt(sw,d))return {ok:false,frames:[]}
 s.board=sw;s.moves++;s.movesLeft--;const frames=resolve(s,initial,[d,a],t)
 const made=Object.entries(s.recipe.targets).every(([k,v])=>s.collected[k]>=v)
 if(made&&!s.orderMade){s.orderMade=true;s.ordersCleared++}
 if(s.endless&&made){
   // Delivery restores a few turns, never points by itself. Quotas and plate names rotate.
   const earned=Math.min(7,3+Math.floor(s.ordersCleared/t.bonusEvery));s.moveLimit+=earned;s.movesLeft+=earned
   s.recipe={...order((s.level+s.ordersCleared)%24,t),colors:s.recipe.colors};s.recipe.targets=Object.fromEntries(Object.entries(s.recipe.targets).map(([k,v])=>[Number(k)%s.recipe.colors,v]));s.collected.fill(0);s.orderMade=false
 }
 if(s.movesLeft<=0)s.status='lost';return {ok:true,frames,made}
}
