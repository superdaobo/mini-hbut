export const DIR=[[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]],R=3
export const cells=[];const index=new Map()
for(let r=-R;r<=R;r++)for(let q=-R;q<=R;q++)if(Math.max(Math.abs(q),Math.abs(r),Math.abs(q+r))<=R){index.set(q+','+r,cells.length);cells.push([q,r])}
export const size=cells.length,center=index.get('0,0'),get=(q,r)=>index.get(q+','+r),edge=i=>{const [q,r]=cells[i];return Math.max(Math.abs(q),Math.abs(r),Math.abs(q+r))===R},rim=cells.map((_,i)=>i).filter(edge)
export const neigh=cells.map(([q,r])=>DIR.map(([a,b])=>get(q+a,r+b)).filter(v=>v!==undefined))
export const xy=([q,r])=>({x:(q+r/2+3.5)/7,y:(r*.8660254038+3*.8660254038+.5773502692)/(6*.8660254038+1.1547005384)})
export function orient(i,code){let [q,r]=cells[i];if(code>=6)[q,r]=[r,q];for(let k=0;k<code%6;k++)[q,r]=[-r,q+r];return get(q,r)}
export function distFrom(source,wall){const d=new Int16Array(size).fill(-1),queue=[...source];for(const i of source)d[i]=0
 for(let k=0;k<queue.length;k++){const i=queue[k];for(const j of neigh[i])if(d[j]<0&&!wall[j]){d[j]=d[i]+1;queue.push(j)}}return d}
export function exits(fox,wall){const fd=distFrom([fox],wall),available=rim.filter(i=>!wall[i]&&fd[i]>=0)
 const exitD=distFrom(available,wall),di=exitD[fox],routes=neigh[fox].filter(i=>!wall[i]&&exitD[i]>=0&&exitD[i]===di-1)
 return {available,distance:di,routes,exitD,fd}}
export function mix(v){v=(Math.imul(v^(v>>>16),0x85ebca6b))>>>0;return (v^(v>>>13))>>>0}
export function seeded(seed){let state=seed>>>0;return ()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296}}
export function dayKey(d=new Date()){return new Date(d.getTime()+8*3600000).toISOString().slice(0,10)}
export function daySeed(key){let h=38819;for(const c of key)h=(Math.imul(h,33)^c.charCodeAt(0))>>>0;return h}
