import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {afterEach,describe,expect,it,vi} from 'vitest'
const mock=vi.hoisted(()=>({invoke:vi.fn(),runtime:vi.fn(()=> 'tauri'),demo:vi.fn(()=>false)}))
vi.mock('../../platform/native',()=>({invokeNative:mock.invoke}))
vi.mock('../../platform/runtime',()=>({detectRuntime:mock.runtime}))
vi.mock('../test_account.js',()=>({isTestAccountSession:mock.demo}))
import {redactDiagnostic, redactText, safePath} from './redaction'
import {newEventId,normalizeEvent} from './schema'
import {describeFetch} from './http'
import {filterEvents,formatRows,nearBottom} from './panel'
import {assembleBundle,identityFrom,packBundle,readNativeSnapshot} from './bundle'
import {uploadReport} from './uploadClient'
import type {DebugLogItem} from '../debug_logger'
const id=newEventId(),trace='a'.repeat(32)
const front=():DebugLogItem=>({...normalizeEvent({event_id:id,ts:100,trace_id:trace,level:'warn',message:'成绩 result',module:'academic.grades',data:{cookie:'sample secret'}}),id,scope:'Grades',details:''})
afterEach(()=>{mock.invoke.mockReset();mock.runtime.mockReturnValue('tauri');mock.demo.mockReturnValue(false)})
describe('redaction at ingress',()=>{
  it('masks nested keys, error stack, headers, tokens, URL and embedded mixed-format student numbers',()=>{
    const e=new Error('hbut_2510-3456-7890');e.stack='Bearer sample-secret\nhttps://user:pass@example.test/path?code=PRIVATE\nCookie: sid=PRIVATE; uid=PRIVATE'
    const data={a:[{clientPassword:'PRIVATE',AUTHORIZATION:'PRIVATE',feeSignature:'PRIVATE',uid:'PRIVATE',mAppIdEnc:'PRIVATE',code:'PRIVATE',error_code:'PARSE_FAILED',form:'a hbut_2510 3456-7890 b'}],err:e}
    const json=JSON.stringify(redactDiagnostic(data))
    expect(json).not.toMatch(/PRIVATE|3456|sample-secret|user:pass/);expect(json).toContain('2510***');expect(json).toContain('PARSE_FAILED')
    expect(safePath('https://user:pass@example.test/p?code=x#token')).toBe('https://example.test/p')
    expect(redactText('reply {"authToken": "PRIVATE value"}')).not.toContain('PRIVATE')
    expect(redactText('/route?ticket=PRIVATE')).not.toContain('PRIVATE')
    expect(redactText('response: {"body":{"apiKey":"PRIVATE value"}}')).not.toMatch(/PRIVATE|value/)
    expect(redactText('error_code=PARSE_FAILED;password=multiple PRIVATE words')).toBe('error_code=PARSE_FAILED;password=***')
    expect(redactText('GET /list?arbitrary=PRIVATE')).not.toContain('PRIVATE')
  })
  it('identifies genuine business route templates without reading or logging request bodies or query values',()=>{
    expect(describeFetch('https://localhost/api/cloud-sync/download?student_id=PRIVATE','get')).toEqual({module:'cloud_sync',action:'download',label:'云同步下载',data:{method:'GET'}})
    expect(describeFetch('https://localhost/api/game-platform/v1/leaderboards?token=PRIVATE','GET').module).toBe('game')
    expect(describeFetch('https://localhost/other?secret=PRIVATE','GET')).toMatchObject({module:'network.http',data:{url:'https://localhost/other'}})
  })
  it('does not execute arbitrary getters or recurse through circular data',()=>{
    const input:Record<string,unknown>={};input.self=input
    Object.defineProperty(input,'password',{enumerable:true,get(){throw new Error('no')}})
    expect(redactDiagnostic(input)).toEqual({self:'[…]',password:'***'})
  })
})
describe('panel and manifest',()=>{
  it('hides network by default, combines filters, includes formatted data and honors the strict 60px threshold',()=>{
    const row=front(), rows=[row,{...row,module:'network.http' as const},{...row,scope:'HTTP',message:'[HTTP]'}]
    const filters={level:'all',module:'',origin:'web',keyword:'GRADES',trace,warnings:true,network:false}
    expect(filterEvents(rows,filters)).toEqual([row])
    expect(filterEvents(rows,{...filters,network:true,keyword:'',trace:'f'.repeat(16)})).toEqual([])
    expect(formatRows([row])).toContain('"cookie": "***"')
    expect(nearBottom({scrollTop:41,clientHeight:100,scrollHeight:200})).toBe(true)
    expect(nearBottom({scrollTop:40,clientHeight:100,scrollHeight:200})).toBe(false)
  })
  it('merges by ID and serializes exact chronological gzip JSONL + SHA over bytes; no extra environment fields',async()=>{
    const rid=newEventId(), bid=newEventId()
    const snapshot={ok:true,diag:{is_logged_in:true,student_id_masked:'2510***',platform:'windows',app_version:'1.5.1',cookie:'PRIVATE'},logs:[
      {event_id:id,origin:'web',ts:100,message:'echo'},{event_id:rid,ts:300,message:'rust',data:{password:'PRIVATE'}},{event_id:rid,ts:300,message:'duplicate'}]}
    const bundle=assembleBundle([front()],snapshot)
    expect(bundle.logs).toHaveLength(2);expect(JSON.stringify(bundle)).not.toContain('PRIVATE')
    const packed=await packBundle(bundle,{userMessage:'issue',occurredAt:'2026-01-01T10:00:00Z',reportId:bid,traceId:trace})
    const meta=JSON.parse(packed.metaJson), lines=gunzipSync(packed.bytes).toString().trim().split('\n').map(s=>JSON.parse(s))
    expect(lines.map(r=>r.event_id)).toEqual([id,rid])
    expect(meta).toMatchObject({client_report_id:bid,user_message:'issue',entry_count:2,time_range:{start_ts:100,end_ts:300},trace_id:trace,bundle_sha256:createHash('sha256').update(packed.bytes).digest('hex')})
    expect(meta.schema_version).toBe(1)
    await expect(packBundle(bundle,{userMessage:'a'.repeat(2001)})).rejects.toThrow('MESSAGE_TOO_LONG')
  })
  it('preserves trace_id from native runtime logs and backfills missing web trace_id by event_id',async()=>{
    const nativeTrace='b'.repeat(32), rustOnlyId=newEventId(), sharedId=newEventId(), missingTraceId=newEventId()
    const snapshot={ok:true,logs:[
      {event_id:rustOnlyId,origin:'rust',ts:50,trace_id:nativeTrace,message:'rust trace'},
      {event_id:rustOnlyId,origin:'rust',ts:50,trace_id:'not-a-valid-trace',message:'duplicate'},
      {event_id:sharedId,traceId:nativeTrace,ts:150,message:'legacy camelCase trace'},
      {event_id:missingTraceId,origin:'rust',ts:200,trace_id:'short',message:'invalid trace dropped'}
    ]}
    const web=[
      {...front(),event_id:sharedId,id:sharedId,ts:150,trace_id:undefined},
      front()
    ]
    const bundle=assembleBundle(web,snapshot)
    expect(bundle.schema_version).toBe(1)
    expect(Object.keys(bundle).sort()).toEqual(['logs','manifest','schema_version'])
    const packed=await packBundle(bundle,{userMessage:'trace 保留'})
    const meta=JSON.parse(packed.metaJson)
    const lines=gunzipSync(packed.bytes).toString().trim().split('\n').map(s=>JSON.parse(s))
    expect(lines.map(r=>r.ts)).toEqual([50,100,150,200])
    expect(lines[0]).toMatchObject({event_id:rustOnlyId,trace_id:nativeTrace,origin:'rust'})
    expect(lines[1].trace_id).toBe(trace)
    expect(lines[2]).toMatchObject({event_id:sharedId,trace_id:nativeTrace})
    expect(lines[3]).not.toHaveProperty('trace_id')
    expect(meta.manifest).not.toHaveProperty('trace_summary')
    expect(meta.manifest).toEqual({...bundle.manifest,omitted_count:0})
  })
  it('accepts an empty message without occurredAt and preserves dates/epoch in optional notes',async()=>{
    const bundle=assembleBundle([],null), t=Date.now()
    const empty=JSON.parse((await packBundle(bundle,{reportId:newEventId(),userMessage:''})).metaJson)
    expect(Date.parse(empty.occurred_at)).toBeGreaterThanOrEqual(t)
    expect(Date.parse(empty.occurred_at)).toBeLessThanOrEqual(Date.now())
    const note='2026-12-26 14:30 成绩页刷新失败，时间戳 1766777400'
    const report=JSON.parse((await packBundle(bundle,{userMessage:note+' 学号 2510999999'})).metaJson)
    expect(report.user_message).toBe(note+' 学号 2510***')
    expect(redactText('时间戳 1766777400；学号 1766777400')).toBe('时间戳 1766777400；学号 1766***')
    expect(redactDiagnostic({studentId:'1766777400'})).toEqual({studentId:'1766***'})
    expect(safePath('https://example.test/user/1766777400')).toBe('https://example.test/user/1766***')
  })
  it('uses native truth for login (Casdoor state irrelevant); refuses forged/raw IDs for display',()=>{
    expect(identityFrom({ok:true,diag:{is_logged_in:true,student_id_masked:'2510123456'}})).toEqual({status:'logged-in',masked:'***'})
    expect(identityFrom({diag:{is_logged_in:false}}).status).toBe('needs-login')
    expect(identityFrom(null).status).toBe('unavailable')
  })
})
describe('user-triggered signing bridge',()=>{
  const report={metaJson:'{}',bytes:new Uint8Array([1,2])}
  it('requests exactly the frozen commands and returns only a validated receipt',async()=>{
    mock.invoke.mockResolvedValueOnce({ok:true,logs:[],diag:{is_logged_in:true}}).mockResolvedValueOnce({ok:true,report_no:'R20261226-ABCD1234',duplicate:true})
    expect(await readNativeSnapshot()).toBeTruthy()
    expect(mock.invoke).toHaveBeenNthCalledWith(1,'diag_get_runtime_snapshot',{limit:1000})
    expect(await uploadReport(report)).toEqual({ok:true,report_no:'R20261226-ABCD1234',duplicate:true})
    expect(mock.invoke).toHaveBeenNthCalledWith(2,'diag_upload_diagnostic_report',{metaJson:'{}',bundleGzBytes:[1,2],autoVerify:true})
  })
  it('browser/demo cannot upload; old hosts can export; failures expose no arbitrary native error',async()=>{
    mock.runtime.mockReturnValue('web')
    expect(await readNativeSnapshot()).toBeNull(); expect(await uploadReport(report)).toEqual({ok:false,code:'DIAG_UNAVAILABLE'})
    mock.runtime.mockReturnValue('tauri');mock.demo.mockReturnValue(true)
    expect(await uploadReport(report)).toEqual({ok:false,code:'DIAG_NO_LOCAL_LOGIN'});expect(mock.invoke).not.toHaveBeenCalled()
    mock.demo.mockReturnValue(false);mock.invoke.mockRejectedValueOnce(new Error('secret'))
    expect(await readNativeSnapshot()).toBeNull()
    mock.invoke.mockResolvedValueOnce({ok:false,code:'DIAG_BINDING_REQUIRED',message:'sensitive'})
    expect(await uploadReport(report)).toEqual({ok:false,code:'DIAG_BINDING_REQUIRED'})
  })
})
