import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startCommand } from '../utils/diagnostics/commands'
import { clearDebugLogs, getDebugLogs } from '../utils/debug_logger'

afterEach(()=>vi.unstubAllGlobals())

describe('原生调用只允许白名单摘要', () => {
  it('both bridges use one boundary; no direct logging of arguments or exceptions', () => {
    const source=readFileSync(new URL('./native.ts',import.meta.url),'utf8')
    const adapter=readFileSync(new URL('./adapters/tauri.ts',import.meta.url),'utf8')
    expect(source).toContain('observeNativeCall(command, args, transport)')
    expect(source).not.toContain('pushDebugLog(')
    expect(source).toContain("'diag_upload_diagnostic_report'")
    expect(adapter).toContain('return observeNativeCall(command, args, async () => {')
    expect(adapter).not.toContain('pushDebugLog(')
  })
  it('correlates safe counts and never passes through grades, arbitrary arguments or thrown text', () => {
    clearDebugLogs()
    const t=startCommand('sync_grades',{password:'sample-private',semester:'2026-2027-1'})
    t.done({data:[{score:99,name:'sample-private'}],cache_source:'network'})
    startCommand('fetch_exams',{token:'sample-private'}).fail(new Error('timeout sample-private'))
    startCommand('unknown-private-command',{name:'sample-private'}).done({data:['sample-private']})
    const logs=getDebugLogs()
    expect(logs.map(l=>l.phase)).toEqual(['start','success','start','failure','start','success'])
    expect(logs[0].trace_id).toMatch(/^[0-9a-f]{32}$/)
    expect(logs[1]).toMatchObject({module:'academic.grades',trace_id:logs[0].trace_id,data:{course_count:1, semester:'2026-2027-1', cache_source:'network'}})
    expect(logs[3].error_code).toBe('TIMEOUT')
    expect(logs[5].action).toBe('invoke_other')
    expect(JSON.stringify(logs)).not.toMatch(/sample-private|unknown-private-command|"score"/)
  })
  it('passes the generated trace to the real invoke adapter but never records secret args or rejected error text',async()=>{
    // Mock the very bottom of @tauri-apps/api/core, not the diagnostic observer.
    const failure = new Error('timeout SYNTHETIC-ERROR-SECRET')
    const raw = vi.fn().mockRejectedValue(failure)
    vi.stubGlobal('window',{location:{protocol:'tauri:',host:'tauri.localhost'},__TAURI_INTERNALS__:{invoke:raw},dispatchEvent:vi.fn()})
    const {invokeNative}=await import('./native')
    const args={password:'SYNTHETIC-PASSWORD',token:'SYNTHETIC-TOKEN'}
    await expect(invokeNative('fetch_exams',args)).rejects.toBe(failure)
    const logs=getDebugLogs().slice(-2)
    expect(raw).toHaveBeenCalledWith('fetch_exams',{...args,traceId:logs[0].trace_id},undefined)
    expect(logs.map(l=>l.phase)).toEqual(['start','failure'])
    expect(logs[1]).toMatchObject({trace_id:logs[0].trace_id,error_code:'TIMEOUT'})
    expect(JSON.stringify(logs)).not.toMatch(/SYNTHETIC|password|token/i)
  })
})
