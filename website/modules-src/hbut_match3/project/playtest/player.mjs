// Observes only the rendered 6x6 pastry board, its public labels and the order card.
// Each exchange uses physical browser pointer input; no mutation commands enter this bot.
import {legal,groups,N,near} from '../src/game/pantry.js'
import {KINDS} from '../src/game/recipes.js'
export async function read(page){return page.evaluate(()=>{
 const boxes=[...document.querySelectorAll('.tile')].map(b=>{const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,type:Number(b.dataset.kind),special:b.dataset.special,hinted:b.classList.contains('hinted'),selected:b.classList.contains('sel')}})
 return {boxes,text:document.querySelector('.order-meter').textContent,phase:document.querySelector('[data-pg-hud]').dataset.pgPhase,busy:document.querySelector('.tile.clearing,.tile.invalid')!==null}
})}
export function choose(obs,mode,rng){
 const b=obs.boxes,legalList=legal(b);if(!legalList.length)return null
 if(mode!=='expert'&&rng()<(mode==='impaired'?.16:.09)){const i=Math.floor(rng()*36),j=[i-1,i+1,i-N,i+N].filter(k=>near(i,k));return [i,j[Math.floor(rng()*j.length)]]}
 if(mode!=='expert')return legalList[Math.floor(rng()*legalList.length)]
 const wanted=new Set([...obs.text.matchAll(/(瓷杯|银杏|书本|月饼|咖啡|纸鸢) (\d+)\/(\d+)/g)].filter(m=>+m[2]<+m[3]).map(m=>KINDS.indexOf(m[1])))
 const value=([a,d])=>{const sw=b.slice();[sw[a],sw[d]]=[sw[d],sw[a]];let val=(b[a].special==='rainbow'||b[d].special==='rainbow'?14:0)+(b[a].special&&b[d].special?9:0)
  for(const g of groups(sw)){val+=g.ids.size*2;for(const i of g.ids){if(wanted.has(sw[i].type))val+=1.8;if(sw[i].special)val+=7}
   val+=g.lines.length>1?8:g.lines[0].idx.length>=5?12:g.lines[0].idx.length===4?5:0}return val+rng()*.5}
 return legalList.map(m=>[m,value(m)]).sort((a,b)=>b[1]-a[1])[0][0]
}
