const rect=(x,y,w,h)=>({x,y,w:Math.max(0,w),h:Math.max(0,h)})
const copy=o=>JSON.parse(JSON.stringify(o))
const overlap=(a,b)=>rect(Math.max(a.x,b.x),Math.max(a.y,b.y),
  Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x),Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y))
/** Logical game stage. CSS-pixel metrics are deliberately independent of backing-store DPR. */
export function createSafeStage(root,{width=360,height=520,container,gameId=''}={}) {
  if (!root?.ownerDocument || !(Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0)) throw new TypeError('Invalid stage')
  const doc=root.ownerDocument, win=doc.defaultView, query=new URLSearchParams(win.location.search)
  const embedded=container ?? query.get('container')==='miniapp'
  // Only public geometry is reported. Games with legacy reporters keep their own message.
  const rid=/^[a-z0-9_]{1,64}$/.test(gameId)?gameId:''
  let target='';try{const v=query.get('host_origin')||doc.referrer;if(v){const u=new URL(v);if(['http:','https:','tauri:'].includes(u.protocol)&&u.origin!=='null')target=u.origin}}catch{}
  let sentHeight=-1
  const oldTheme=doc.documentElement.dataset.pgTheme
  doc.documentElement.dataset.pgTheme=query.get('theme')==='light'?'light':query.get('theme')==='dark'?'dark':oldTheme||'dark'
  const el=doc.createElement('div'),probe=doc.createElement('i')
  root.dataset.pgRoot='';el.dataset.pgStage='';probe.dataset.pgInsetProbe=''
  Object.assign(probe.style,{position:'absolute',visibility:'hidden',pointerEvents:'none',width:'0',height:'0',
    padding:'env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px)'})
  root.append(probe,el)
  let metrics,dead=false,refresh=null
  const listeners=new Set(),vv=win.visualViewport
  const measure=()=>{
    if(dead) return
    const bb=root.getBoundingClientRect(), viewport=rect(vv?.offsetLeft||0,vv?.offsetTop||0,vv?.width||win.innerWidth,vv?.height||win.innerHeight)
    const available=overlap(viewport,rect(bb.x,bb.y,bb.width,bb.height)), inset=win.getComputedStyle(probe)
    const n=x=>Number.parseFloat(x)||0
    const t=Math.max(0,viewport.y+n(inset.paddingTop)-available.y),l=Math.max(0,viewport.x+n(inset.paddingLeft)-available.x)
    const r=Math.max(0,available.x+available.w-(viewport.x+viewport.w-n(inset.paddingRight)))
    const b=Math.max(0,available.y+available.h-(viewport.y+viewport.h-Math.max(12,n(inset.paddingBottom))))
    const safe=rect(available.x+l,available.y+t,available.w-l-r,available.h-t-b)
    const reserved=embedded?[rect(safe.x,safe.y,52,48),rect(Math.max(safe.x,safe.x+safe.w-96),safe.y,96,48)]:[]
    root.style.setProperty('--pg-hud-top',Math.max(0,safe.y-bb.y)+(embedded?48:0)+'px')
    root.style.setProperty('--pg-edge-left',Math.max(0,safe.x-bb.x)+'px')
    root.style.setProperty('--pg-edge-right',Math.max(0,bb.right-safe.x-safe.w)+'px')
    root.style.setProperty('--pg-edge-bottom',Math.max(0,bb.bottom-safe.y-safe.h)+'px')
    const hud=root.querySelector('[data-pg-hud]')?.getBoundingClientRect()
    const controls=root.querySelector('[data-pg-controls]')?.getBoundingClientRect()
    const y0=Math.max(safe.y+(embedded?48:0),(hud?.height?hud.bottom:safe.y))+4
    const bottom=Math.min(safe.y+safe.h,controls?.height?controls.top:safe.y+safe.h)-4
    const scale=Math.max(0,Math.min(Math.max(0,safe.w-8)/width,Math.max(0,bottom-y0)/height))
    const content=rect(safe.x+(safe.w-width*scale)/2,y0+(Math.max(0,bottom-y0)-height*scale)/2,width*scale,height*scale)
    if(rid&&win.parent!==win){const h=Math.round(viewport.h)
      if(h>0&&h!==sentHeight){sentHeight=h;win.parent.postMessage({type:'mini-hbut:module-size',moduleId:rid,module_id:rid,height:h},target||'*')}}
    const next={viewport,safe,content,scale,dpr:win.devicePixelRatio||1,reserved}
    const serialized=JSON.stringify(next)
    if(el.dataset.pgMetrics===serialized) return
    metrics=next;el.dataset.pgMetrics=serialized
    Object.assign(el.style,{left:content.x-bb.x+'px',top:content.y-bb.y+'px',width:content.w+'px',height:content.h+'px'})
    for(const cb of listeners)cb(copy(next))
  }
  const queue=()=>{if(!dead&&refresh===null)refresh=win.requestAnimationFrame(()=>{refresh=null;measure()})}
  const ro=new win.ResizeObserver(queue);ro.observe(root)
  const watch=()=>{for(const e of root.querySelectorAll('[data-pg-hud],[data-pg-controls]'))ro.observe(e);queue()}
  const mo=new win.MutationObserver(watch);mo.observe(root,{childList:true,subtree:true});watch()
  vv?.addEventListener('resize',queue);vv?.addEventListener('scroll',queue);win.addEventListener('resize',queue);win.addEventListener('orientationchange',queue)
  measure()
  return {element:el,getMetrics:()=>copy(metrics),toClient:(x,y)=>({x:metrics.content.x+x*metrics.scale,y:metrics.content.y+y*metrics.scale}),
    onResize(cb){listeners.add(cb);cb(copy(metrics));return ()=>listeners.delete(cb)},
    destroy(){if(dead)return;dead=true;if(refresh!==null)win.cancelAnimationFrame(refresh)
      listeners.clear();ro.disconnect();mo.disconnect();vv?.removeEventListener('resize',queue);vv?.removeEventListener('scroll',queue)
      win.removeEventListener('resize',queue);win.removeEventListener('orientationchange',queue);el.remove();probe.remove()
    }}
}
