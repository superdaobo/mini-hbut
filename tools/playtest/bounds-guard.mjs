const rect = b => b && ['x','y','w','h'].every(k => Number.isFinite(b[k])) && b.w >= 0 && b.h >= 0
const inside=(b,r,t)=>b.x>=r.x-t&&b.y>=r.y-t&&b.x+b.w<=r.x+r.w+t&&b.y+b.h<=r.y+r.h+t
const intersect=(a,b,t)=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>t&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>t
/** All dimensions are CSS pixels. A cell isn't a freestanding button. */
export function assertBounds(boxes,metrics,{now=0,tolerance=.5,expectedCells,transitionStarts}={}) {
  if(!Array.isArray(boxes)||!rect(metrics?.viewport)||!rect(metrics?.safe)||!Array.isArray(metrics.reserved)||
     metrics.reserved.some(r=>!rect(r)))throw new Error('Missing or invalid viewport/safe/reserved metrics')
  let cells=0,count=0;const ids=new Set()
  const bad=(why,b)=>{throw new Error(why+'; id='+String(b?.id)+'; box='+JSON.stringify(b)+'; viewport='+JSON.stringify(metrics.viewport))}
  for(const b of boxes){
    if(!b||typeof b.id!=='string'||!b.id||ids.has(b.id))bad('Missing or duplicate hitbox id',b)
    ids.add(b.id);if(b.visible===false)continue
    if(!rect(b)||!['action','cell','entity','hud'].includes(b.kind)||b.w===0||b.h===0)bad('Invalid visible hitbox',b)
    count++;if(b.kind==='cell')cells++
    if(b.kind==='action'&&(b.w+tolerance<44||b.h+tolerance<44))bad('Action smaller than 44px',b)
    const fits=b.inViewport!==false&&inside(b,metrics.viewport,tolerance)&&inside(b,metrics.safe,tolerance)&&!metrics.reserved.some(r=>intersect(b,r,tolerance))
    if(fits){transitionStarts?.delete(b.id);continue}
    if(b.kind==='entity'&&Number.isFinite(b.transitionUntil)&&b.transitionUntil>now&&b.transitionUntil-now<=300){
      const first=transitionStarts?.get(b.id)??now;transitionStarts?.set(b.id,first);if(now-first<300)continue
    }
    bad('Outside viewport, safe area, or intersects reserved host UI',b)
  }
  if(!count)bad('No visible hitboxes',null)
  if(Number.isInteger(expectedCells)&&cells!==expectedCells)bad('Expected '+expectedCells+' visible cells, got '+cells,null)
  return {count,cells}
}
/** Browser captures geometry immediately at checkpoints, even between Node polls. */
export async function attachBoundsGuard(page,{expectedCells,intervalMs=180}={}) {
  intervalMs=Math.max(40,Math.min(200,intervalMs))
  const token='pg'+Math.random().toString(36).slice(2),starts=new Map()
  await page.evaluate(({token,intervalMs})=>{
    const state={queue:[],overflow:false};const key=Symbol.for(token);window[key]=state
    const capture=()=>{
      try {
        const dbg=window.__PLAYGROUND_DEBUG__,node=document.querySelector('[data-pg-stage][data-pg-metrics]')
        if(!dbg||!node)throw new Error('Mount debug and stage before bounds guard')
        const m=JSON.parse(node.dataset.pgMetrics);const boxes=dbg.getHitboxes()
        const btns=[...document.querySelectorAll('[data-pg-action]')]
        for(const [i,el] of btns.entries()){
          if(!el.getClientRects().length||el.checkVisibility?.({visibilityProperty:true,opacityProperty:true})===false)continue
          const r=el.getBoundingClientRect();boxes.push({id:'guard.dom.'+i,label:el.getAttribute('data-pg-action'),kind:'action',
            x:r.x,y:r.y,w:r.width,h:r.height,inViewport:true})
        }
        const s=dbg.getState();state.queue.push({m,boxes,phase:s.phase,now:performance.now()})
      }catch(e){state.queue.push({error:e.message})}
      if(state.queue.length>100){state.overflow=true;state.queue.shift()}
    }
    state.capture=capture;state.timer=setInterval(capture,intervalMs);state.notify=()=>capture()
    addEventListener('pg:checkpoint',state.notify);capture()
  },{token,intervalMs})
  let fault,stopped=false,chain=Promise.resolve(),samples=0
  const drain=async(force,finish)=>{
    const data=await page.evaluate(({token,force,finish})=>{const k=Symbol.for(token),s=window[k];if(!s)throw new Error('Guard document changed')
      if(force)s.capture();const data={rows:s.queue.splice(0),overflow:s.overflow};s.overflow=false
      if(finish){clearInterval(s.timer);removeEventListener('pg:checkpoint',s.notify);delete window[k]}return data
    },{token,force,finish})
    if(data.overflow)throw new Error('Guard snapshot queue overflow')
    for(const r of data.rows){if(r.error)throw new Error(r.error)
      assertBounds(r.boxes,r.m,{now:r.now,transitionStarts:starts,expectedCells:r.phase==='playing'?expectedCells:undefined});samples++}
  }
  const enqueue=(force,finish)=>{chain=chain.then(()=>drain(force,finish)).catch(e=>{fault??=e});return chain}
  const interval=setInterval(()=>{if(!stopped)void enqueue(false,false)},intervalMs);interval.unref?.()
  async function check(){if(!stopped)await enqueue(true,false);if(fault)throw fault;return samples}
  async function stop(){if(!stopped){stopped=true;clearInterval(interval);await enqueue(true,true)}if(fault)throw fault;return samples}
  return {check,stop}
}
