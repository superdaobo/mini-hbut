// Fixed 6×6 sliding puzzle. One legal slide (any positive distance) costs one move.
export function specOf(level){return level.vehicles.map((v,i)=>({id:v.id,axis:v.orientation==='h'?'h':'v',lane:v.orientation==='h'?v.row:v.col,n:v.length,goal:!!v.target,key:i}))}
export function poseOf(level){return level.vehicles.map(v=>v.orientation==='h'?v.col:v.row)}
const key=p=>p.join('')
export const coord=(a,pos)=>a.axis==='h'?{row:a.lane,col:pos}:{row:pos,col:a.lane}
const cell=(a,x)=>a.axis==='h'?a.lane*6+x:x*6+a.lane
export function valid(spec,p){if(spec.length!==p.length||spec.filter(a=>a.goal).length!==1)return false
 const used=new Set();for(let i=0;i<p.length;i++){const a=spec[i],s=p[i]
  if(!['h','v'].includes(a.axis)||!Number.isInteger(s)||s<0||![2,3].includes(a.n)||s+a.n>6||!Number.isInteger(a.lane)||a.lane<0||a.lane>5||a.goal&&(a.axis!=='h'||a.lane!==2))return false
  for(let j=0;j<a.n;j++){const k=cell(a,s+j);if(used.has(k))return false;used.add(k)}}return true}
export function solved(spec,p){const i=spec.findIndex(a=>a.goal);return i>=0&&p[i]+spec[i].n===6}
export function legalMoves(spec,p){
 const grid=new Uint8Array(36);for(let i=0;i<spec.length;i++)for(let j=0;j<spec[i].n;j++)grid[cell(spec[i],p[i]+j)]=i+1
 const out=[];for(let i=0;i<spec.length;i++){const a=spec[i],s=p[i]
  for(let d=1;s+d+a.n<=6&&!grid[cell(a,s+a.n+d-1)];d++)out.push({i,d})
  for(let d=-1;s+d>=0&&!grid[cell(a,s+d)];d--)out.push({i,d})}return out}
export function solve(spec,p,cap=80000){
 if(!valid(spec,p))return {ok:false,reason:'invalid',visited:0}
 if(solved(spec,p))return {ok:true,moves:[],visited:1}
 const poses=[p.slice()],parents=[-1],edge=[null],seen=new Set([key(p)])
 for(let head=0;head<poses.length;head++){
  for(const m of legalMoves(spec,poses[head])){const n=poses[head].slice();n[m.i]+=m.d;const k=key(n);if(seen.has(k))continue
   const ix=poses.length;seen.add(k);poses.push(n);parents.push(head);edge.push(m)
   if(solved(spec,n)){const path=[];for(let j=ix;parents[j]>=0;j=parents[j])path.push(edge[j]);return {ok:true,moves:path.reverse(),visited:seen.size}}
   if(seen.size>=cap)return {ok:false,reason:'budget',visited:seen.size}
  }}return {ok:false,reason:'unsolvable',visited:seen.size}
}
