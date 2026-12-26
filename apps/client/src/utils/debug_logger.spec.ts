import { afterEach, describe, expect, it, vi } from 'vitest'
const silent=vi.hoisted(()=>vi.fn())
vi.mock('../platform/raw_invoke',()=>({invokeNativeSilent:silent}))
import {clearDebugLogs,getDebugLogs,pullRuntimeLogsFromRust,pushDebugLog,recordDiagnostic} from './debug_logger'
import {newEventId} from './diagnostics/schema'
afterEach(()=>{vi.unstubAllGlobals();silent.mockReset()})
describe('diagnostic ring',()=>{
  it('normalizes legacy levels/structured details and stays bounded without mirroring web events',()=>{
    clearDebugLogs()
    for(let i=0;i<1520;i++) pushDebugLog('App','test','log',{token:'private'})
    pushDebugLog('Settings','warn','warning')
    const logs=getDebugLogs();expect(logs.length).toBeLessThanOrEqual(1500);expect(logs[logs.length-1]?.level).toBe('warn')
    expect(logs[0]).toMatchObject({v:1,origin:'web',level:'info',data:{token:'***'}})
    expect(silent).not.toHaveBeenCalled()
  })
  it('uses sanitized console output and observes HTTP without consuming a response or exposing query/body',async()=>{
    const sys=Object.fromEntries(['debug','info','warn','error','log'].map(level=>[level,vi.fn()]))
    const response=new Response('original',{status:200}), hostFetch=vi.fn().mockResolvedValue(response)
    const systemWarn=sys.warn
    vi.stubGlobal('console',sys)
    vi.stubGlobal('window',{fetch:hostFetch,setInterval:vi.fn(),dispatchEvent:vi.fn()})
    vi.stubGlobal('localStorage',{removeItem:vi.fn()})
    silent.mockResolvedValue(null)
    const {initDebugLogger}=await import('./debug_logger')
    initDebugLogger()
    console.warn('request',{token:'SYNTHETIC-CANARY'})
    expect(systemWarn).toHaveBeenCalledWith('request',{token:'***'})
    const req=await window.fetch('https://example.test/api/cloud-sync/upload?sid=SYNTHETIC-CANARY',{method:'POST',body:'SYNTHETIC-CANARY'})
    expect(await req.text()).toBe('original')
    const events=getDebugLogs().filter(r=>r.action==='upload')
    expect(events.map(r=>r.phase)).toEqual(['start','success']);expect(events[0].trace_id).toBe(events[1].trace_id)
    expect(JSON.stringify(getDebugLogs())).not.toContain('SYNTHETIC-CANARY')
  })
  it('deduplicates origin-web and repeated native events, invalidates an in-flight poll on clear',async()=>{
    clearDebugLogs()
    vi.stubGlobal('window',{dispatchEvent:vi.fn()})
    const ts=Date.now()+500, a=newEventId(), b=newEventId()
    recordDiagnostic({message:'front',event_id:a})
    const result={logs:[{id:1,eventId:a,origin:'web',ts,message:'front'},
      {id:2,eventId:b,origin:'rust',ts,message:'native',details:{secret:'sample'}}]}
    silent.mockResolvedValue(result); await pullRuntimeLogsFromRust();await pullRuntimeLogsFromRust()
    expect(getDebugLogs().map(l=>l.message)).toEqual(['front','native'])
    let finish!:(v:unknown)=>void
    silent.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    const pending=pullRuntimeLogsFromRust(); await clearDebugLogs();finish(result);await pending
    expect(silent).toHaveBeenCalledWith('clear_runtime_logs')
    expect(getDebugLogs()).toEqual([])
  })
  it('drains 500 native IDs in exact ascending pages from zero; caps bursts at five pages per poll',async()=>{
    vi.resetModules()
    const ring=await import('./debug_logger')
    vi.stubGlobal('window',{dispatchEvent:vi.fn()})
    let total=500
    const cursors:number[]=[]
    silent.mockImplementation(async (_:string, {sinceId,limit}:{sinceId:number;limit:number})=>{
      cursors.push(sinceId)
      return {logs:Array.from({length:Math.min(limit,total-sinceId)},(_,i)=>({id:sinceId+i+1,
        event_id:newEventId(),origin:'rust',ts:Date.now()+1,message:String(sinceId+i+1)}))}
    })
    await ring.pullRuntimeLogsFromRust()
    expect(cursors).toEqual([0,200,400])
    expect(silent).toHaveBeenNthCalledWith(1,'get_runtime_logs',{limit:200,sinceId:0})
    expect(ring.getDebugLogs().map(r=>Number(r.message))).toEqual(Array.from({length:500},(_,i)=>i+1))
    total=1701;cursors.length=0
    await ring.pullRuntimeLogsFromRust()
    expect(cursors).toEqual([500,700,900,1100,1300])
    await ring.pullRuntimeLogsFromRust()
    expect(cursors.slice(5)).toEqual([1500,1700])
  })
})
