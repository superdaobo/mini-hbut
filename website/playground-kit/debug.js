const clone=v=> v===undefined ? undefined : JSON.parse(JSON.stringify(v))
const has=(o,k)=>o!==null&&typeof o==='object'&&Object.hasOwn(o,k)
const names=new Set(['score','level','combo','safeTop','player.x','player.y','timeLeft','moves','distance','turn'])
const pathValue=(o,k)=>k.split('.').reduce((p,x)=>has(p,x)?p[x]:undefined,o)
const rx=/^([A-Za-z][A-Za-z0-9.]*)(>=|<=|>|<|==)(-?\d+(?:\.\d+)?|[A-Za-z][A-Za-z0-9.]*)$/
function predicate(s) {
  const m=rx.exec(s)
  if(!m || !names.has(m[1]) || (!Number.isFinite(Number(m[3]))&&!names.has(m[3])))throw new Error('Unknown debug predicate: '+s)
  return a=>{const x=pathValue(a,m[1]), y=names.has(m[3])?pathValue(a,m[3]):Number(m[3])
    if(!Number.isFinite(x)||!Number.isFinite(y))return false
    return ({'>=':x>=y,'<=':x<=y,'>':x>y,'<':x<y,'==':x===y})[m[2]]}
}
export function installDebug(hooks,{loop,enabled}={}) {
  if(!hooks?.gameId || !hooks?.version || !loop)throw new TypeError('Invalid game hooks')
  const win=globalThis.window, events=[], subs=new Set()
  if(!win)throw new Error('installDebug requires a window')
  const isLocal=['localhost','127.0.0.1','[::1]'].includes(win.location.hostname)
  const allow=enabled??(new URLSearchParams(win.location.search).get('debug')==='1'&&(isLocal||import.meta.env?.DEV===true))
  let test=null,id='',dead=false
  const validateSeed=s=>{if(!Number.isSafeInteger(s))throw new RangeError('Invalid seed');return s}
  const state=()=>clone(hooks.getState()), hitboxes=()=>clone(hooks.getHitboxes()), tuning=()=>clone(hooks.getTuning())
  const readonly={gameId:hooks.gameId,version:hooks.version,getState:state,getHitboxes:hitboxes,
    getEventLog:()=>clone(events),getTuning:tuning}
  const api=Object.freeze(!allow?readonly:{...readonly,
    restart(opts={}){if(opts.seed!==undefined)validateSeed(opts.seed);hooks.restart(clone(opts))},
    setSeed(s){hooks.restart({seed:validateSeed(s)})},setTimeScale(s){loop.setTimeScale(s)},step(ms){loop.step(ms)},
    command(action,payload={}){if(typeof action!=='string'||action.length>80)throw new RangeError('Invalid command');hooks.command(action,clone(payload))},
    setBreakpoint(v){if(typeof v!=='string'||v.length>100)throw new Error('Invalid predicate');test=v?predicate(v):null;id=v},
    onBreakpoint(cb){if(typeof cb!=='function')throw new TypeError('Expected callback');subs.add(cb);return ()=>subs.delete(cb)},
    setTuning(k,v){const t=hooks.getTuning();if(!has(t,k)||!Number.isFinite(v))throw new RangeError('Unknown or invalid tuning');hooks.setTuning(k,v)}
  })
  win.__PLAYGROUND_DEBUG__=api
  function emit(type,data={}) {
    if(dead)return
    const e={t:win.performance.now(),type:String(type),data:clone(data)};events.push(e);if(events.length>200)events.shift()
    if(test&&test(hooks.getState())){const pred=id;test=null;id='';for(const cb of subs)cb({predicateId:pred,event:clone(e)})}
    if(['phase','pause','settled','level','restart'].includes(type))win.dispatchEvent(new win.CustomEvent('pg:checkpoint',{detail:{type}}))
  }
  return {emit,destroy(){if(dead)return;dead=true;events.length=0;subs.clear();if(win.__PLAYGROUND_DEBUG__===api)delete win.__PLAYGROUND_DEBUG__}}
}
