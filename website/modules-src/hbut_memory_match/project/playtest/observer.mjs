// Publicly visible artwork only. Hidden faces have no DOM label, symbol or data value.
// This memory is the bot's own notebook; it never reads the deck or calls debug.command().
export async function observe(p){return p.evaluate(()=>{
 const slots=[...document.querySelectorAll('.stamp')].map((b,i)=>{const r=b.getBoundingClientRect();return {i,x:r.x+r.width/2,y:r.y+r.height/2,face:b.classList.contains('up')?b.dataset.shown:null,done:b.classList.contains('done'),exchange:b.classList.contains('exchange')}})
 return {slots,phase:document.querySelector('[data-pg-hud]').dataset.pgPhase,swap:slots.filter(x=>x.exchange).map(x=>x.i),open:slots.filter(x=>x.face&&!x.done),locked:slots.some(x=>x.exchange)||slots.filter(x=>x.face&&!x.done).length>=2}
})}
export class Notebook{
 constructor(mode,rng){this.mode=mode;this.rand=rng;this.known=new Map();this.seenSwap=false;this.n=0}
 update(o){
   if(o.slots.length!==this.n){this.known.clear();this.n=o.slots.length}
   if(o.swap.length===2&&!this.seenSwap){this.seenSwap=true;const [a,b]=o.swap
    if(this.mode==='expert'||this.rand()<(this.mode==='impaired'?.45:.32)){const ka=this.known.get(a),kb=this.known.get(b);this.known.delete(a);this.known.delete(b);if(ka)this.known.set(b,ka);if(kb)this.known.set(a,kb)}}
   if(!o.swap.length)this.seenSwap=false
   for(const s of o.slots){if(s.done){this.known.delete(s.i);continue}if(s.face)this.known.set(s.i,s.face)}
   const cap=this.mode==='expert'?24:this.mode==='impaired'?5:3
   while(this.known.size>cap)this.known.delete(this.known.keys().next().value)
 }
 choose(o){this.update(o);const free=o.slots.filter(x=>!x.done&&!x.face);if(!free.length)return null
   const any=a=>a[Math.floor(this.rand()*a.length)],known=i=>this.known.get(i),first=o.open[0]
   if(first){let candidates=free.filter(c=>known(c.i)===first.face);if(candidates.length&&(this.mode==='expert'||this.rand()<.80))return any(candidates)}
   else if(this.mode==='expert'||this.rand()<.62){for(const a of free)if(known(a.i)&&free.some(b=>b.i!==a.i&&known(b.i)===known(a.i)))return a}
   const unseen=free.filter(x=>!known(x.i));return any(unseen.length&&(this.mode==='expert'||this.rand()<.76)?unseen:free)
 }}
