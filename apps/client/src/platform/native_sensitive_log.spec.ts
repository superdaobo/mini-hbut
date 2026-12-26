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
  it('passes traceId for fetch_ranking and non-sensitive academic commands but never for silent or auth-token commands',async()=>{
    const raw = vi.fn().mockResolvedValue({ ok: true, data: [] })
    vi.stubGlobal('window',{location:{protocol:'tauri:',host:'tauri.localhost'},__TAURI_INTERNALS__:{invoke:raw},dispatchEvent:vi.fn()})
    const { invokeNative } = await import('./native')
    const { clearDebugLogs } = await import('../utils/debug_logger')
    clearDebugLogs()
    raw.mockClear()

    await invokeNative('fetch_ranking',{ studentId:'2021001', semester:'2026-2027-1' })
    await invokeNative('electricity_query_account',{ payload:{ room:'101' } })
    await invokeNative('fetch_weather')
    await invokeNative('login',{ password:'PRIVATE-PASSWORD' })
    await invokeNative('bridge_session_token')
    await invokeNative('diag_get_runtime_snapshot',{ limit:1000 })

    const logs = getDebugLogs().filter(l => l.module !== 'diagnostics' || l.action !== 'log')
    const rankingLogs = logs.filter(l => l.module === 'academic.ranking')
    expect(rankingLogs.map(l => l.phase)).toEqual(['start','success'])
    expect(rankingLogs[0].trace_id).toMatch(/^[0-9a-f]{32}$/)
    const callFor = (name: string) => raw.mock.calls.find(c => c[0] === name)
    expect(callFor('fetch_ranking')).toEqual(['fetch_ranking',{ studentId:'2021001', semester:'2026-2027-1', traceId:rankingLogs[0].trace_id }, undefined])

    const electricityTrace = logs.filter(l => l.module === 'electricity')[0].trace_id
    expect(callFor('electricity_query_account')?.[1]).toMatchObject({ payload:{ room:'101' }, traceId:electricityTrace })
    const weatherTrace = logs.filter(l => l.module === 'weather')[0].trace_id
    expect(callFor('fetch_weather')?.[1]).toEqual({ traceId:weatherTrace })

    // 登录与敏感/凭据命令不盲传 traceId
    expect(callFor('login')).toEqual(['login',{ password:'PRIVATE-PASSWORD' }, undefined])
    expect(callFor('bridge_session_token')).toBeTruthy()
    expect(callFor('bridge_session_token')?.[1]).toEqual({})
    expect(callFor('diag_get_runtime_snapshot')?.[1]).toEqual({ limit:1000 })
  })
})
