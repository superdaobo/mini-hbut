// Only search local, legal Gomoku positions. Higher levels deepen on a dedicated Worker.
export const N=15, BLACK=1, WHITE=2
const dirs=[[1,0],[0,1],[1,1],[1,-1]],inside=(x,y)=>x>=0&&y>=0&&x<N&&y<N
const xy=i=>[i%N,Math.floor(i/N)], at=(a,x,y)=>inside(x,y)?a[y*N+x]:-1
export const defaults=Object.freeze({easyChoices:6,midWidth:8,hardWidth:10,pulseMs:260,clockSeconds:150,snapRadius:.63})
export const ranges={easyChoices:[1,8],midWidth:[3,12],hardWidth:[4,16],pulseMs:[100,400],clockSeconds:[30,600],snapRadius:[.4,.72]}
export const numeric=board=>new Uint8Array(board.flat().map(c=>c==='black'?1:c==='white'?2:0))
export const coord=i=>'ABCDEFGHJKLMNOP'[i%N]+(N-Math.floor(i/N))
export function linesAt(a,i,p){
 const [x,y]=xy(i);return dirs.map(([dx,dy])=>{let lo=0,hi=0
   while(at(a,x-dx*(lo+1),y-dy*(lo+1))===p)lo++
   while(at(a,x+dx*(hi+1),y+dy*(hi+1))===p)hi++
   const open=Number(at(a,x-dx*(lo+1),y-dy*(lo+1))===0)+Number(at(a,x+dx*(hi+1),y+dy*(hi+1))===0)
   return {n:1+lo+hi,open,from:(y-dy*lo)*N+x-dx*lo,to:(y+dy*hi)*N+x+dx*hi}
 })
}
function value(a,i,p){let v=0,three=0
 for(const l of linesAt(a,i,p)){
   if(l.n>=5)return 1000000
   if(!l.open)continue
   if(l.n===4)v+=l.open===2?16000:1600
   else if(l.n===3){v+=l.open===2?500:45;if(l.open===2)three++}
   else if(l.n===2)v+=l.open===2?28:5
   else v+=l.open
 }
 return v+(three>1?1550:0)
}
const mix=n=>{let x=n>>>0;x=Math.imul(x^(x>>>15),0x2c1b3c6d);x=Math.imul(x^(x>>>12),0x297a2d39);return (x^(x>>>15))>>>0}
export function choices(a,p,seed=0){
 const occupied=[];for(let i=0;i<a.length;i++)if(a[i])occupied.push(i)
 if(!occupied.length)return [{i:112,key:1,own:0,opp:0}]
 const set=new Set();for(const j of occupied){const [x,y]=xy(j)
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=x+dx,ny=y+dy;if(at(a,nx,ny)===0)set.add(ny*N+nx)}}
 if(!set.size)return []
 return [...set].map(i=>{const own=value(a,i,p),opp=value(a,i,3-p),[x,y]=xy(i)
  const key=own>=1e6?4e6:opp>=1e6?3e6:own+opp*.96
  return {i,own,opp,key:key+(.14*(14-Math.abs(x-7)-Math.abs(y-7)))+(mix(seed+i*97)%100)/1000}
 }).sort((a,b)=>b.key-a.key)
}
// Local clock budget and a node cap; always return the last fully searched root layer.
export function think(board,p,{level='mid',seed=0,tune=defaults,budgetMs}={}){
 const a=Uint8Array.from(board),hash=mix(a.reduce((n,x,i)=>(n+(x+2)*i*(x?13:1))>>>0,seed>>>0))
 const list=choices(a,p,hash);if(!list.length)return {i:-1,depth:0,nodes:0}
 const immediate=list.filter(e=>e.own>=1e6),block=list.filter(e=>e.opp>=1e6)
 if(immediate.length||block.length)return {i:(immediate[0]||block[0]).i,depth:1,nodes:list.length}
 if(list.length===1)return {i:list[0].i,depth:1,nodes:1}
 if(level==='easy'){const top=list.slice(0,Math.max(1,tune.easyChoices));return {i:top[(hash>>>4)%top.length].i,depth:1,nodes:list.length}}
 const width=level==='hard'?tune.hardWidth:tune.midWidth,maxDepth=level==='hard'?3:2,deadline=performance.now()+(budgetMs??(level==='hard'?130:70))
 let nodes=0,best=list[0].i,depth=1,cut=false
 const search=(who,d,alpha,beta)=>{
   if(++nodes>1100||performance.now()>=deadline){cut=true;return 0}
   const arr=choices(a,who,hash);if(!arr.length)return 0
   if(arr[0].own>=1e6)return 1e6+d*10
   if(d===0)return arr[0].own-arr[0].opp*.72
   let v=-Infinity;const forced=arr.filter(e=>e.opp>=1e6)
   for(const m of (forced.length?forced:arr.slice(0,width))){a[m.i]=who;const s=-search(3-who,d-1,-beta,-alpha);a[m.i]=0
     if(cut)return 0;v=Math.max(v,s);alpha=Math.max(alpha,v);if(alpha>=beta)break}
   return v
 }
 for(let depthNow=2;depthNow<=maxDepth;depthNow++){
  let candidate=best,highest=-Infinity
  for(const item of list.slice(0,width)){a[item.i]=p;const s=-search(3-p,depthNow-1,-Infinity,-highest)+item.key*.09;a[item.i]=0
   if(cut)break;if(s>highest){candidate=item.i;highest=s}}
  if(cut)break;best=candidate;depth=depthNow
 }
 return {i:best,depth,nodes}
}
// Keep both players' live threats visible until the line is actually blocked.
export function activeThreats(board){const a=numeric(board),best={};for(let i=0;i<a.length;i++){const p=a[i];if(!p)continue
 for(const l of linesAt(a,i,p)){if(l.from!==i||l.n<3||(!l.open&&l.n<5))continue;const prior=best[p];if(!prior||l.n>prior.n||l.n===prior.n&&l.open>prior.open)best[p]={...l,player:p}}}return Object.values(best).sort((u,v)=>v.n-u.n||v.open-u.open)}
export const observedLine=(board,move)=>{if(!move)return null
 const i=move.row*N+move.col,p=move.player==='black'?1:2
 return linesAt(numeric(board),i,p).filter(l=>l.n>=3&&(l.open||l.n>=5)).sort((a,b)=>b.n-a.n||b.open-a.open)[0]||null}
