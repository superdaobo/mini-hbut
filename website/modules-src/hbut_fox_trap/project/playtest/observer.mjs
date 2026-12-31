// Observe public hex art/labels and legal route geometry only. Never load board witnesses,
// internal AI tie seeds, game state or hidden future moves when selecting physical inputs.
import {cells,neigh,edge,exits,get,size} from '../src/game/hex.js'
export async function look(p){return p.evaluate(()=>{
 const visible=[...document.querySelectorAll('.hex')].map(b=>{const r=b.getBoundingClientRect();return {q:+b.dataset.q,r:+b.dataset.r,kind:b.dataset.kind,marked:b.classList.contains('hinted'),x:r.x+r.width/2,y:r.y+r.height/2}})
 return {visible,phase:document.querySelector('[data-pg-hud]').dataset.pgPhase,locked:document.querySelector('#hint').disabled,smoke:document.querySelector('.weather').classList.contains('warn'),rest:document.querySelector('.note').textContent.includes('下一手会停')}
})}
export function choose(o,profile,rng){
 const wall=Array(size).fill(0);let fox,spots=[];for(const a of o.visible){const k=get(a.q,a.r);if(a.kind==='fox')fox=k;if(['open','gate'].includes(a.kind))spots.push([k,a]);if(['pond','tea','fence'].includes(a.kind))wall[k]=1}
 if(fox===undefined||!spots.length)return null;const graph=exits(fox,wall),random=a=>a[Math.floor(rng()*a.length)]
 const scored=spots.map(([k,v])=>{const nw=wall.slice();nw[k]=1;const e=exits(fox,nw);if(!e.available.length)return {v,k,score:1e7,normal:1e5}
  const direct=graph.routes.includes(k),closing=edge(k)&&graph.fd[k]===graph.distance
  let normal=(v.marked?14:0)+(direct?4:0)+(closing?3:0)+(e.available.length<graph.available.length?1.8:0)+rng()*5
  if(profile!=='expert')return {v,k,normal,score:0}
  let replies=o.rest?[fox]:e.routes;if(o.smoke&&!o.rest)replies=replies.flatMap(j=>edge(j)?[j]:exits(j,nw).routes)
  let worst=Infinity
  for(const j of replies){if(edge(j)){worst=-1e5;break}
   const z=exits(j,nw);let canClose=false
   for(const [block] of spots){if(block===j||nw[block])continue;nw[block]=1;const cut=exits(j,nw).available.length===0;nw[block]=0;if(cut){canClose=true;break}}
   worst=Math.min(worst,(canClose?330:0)+z.distance*34-z.available.length*23-z.routes.length*6)
  }
  return {v,k,normal,score:worst+e.distance*2-e.available.length*2+rng()*.75}
 })
 if(profile==='expert')return scored.sort((a,b)=>b.score-a.score)[0].v
 if(rng()<(profile==='impaired'?.24:.16))return random(spots)[1]
 return scored.sort((a,b)=>b.normal-a.normal)[0].v
}
