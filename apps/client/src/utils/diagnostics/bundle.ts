import { getDebugLogs, runtimeEvent } from '../debug_logger'
import { normalizeEvent, newEventId, validTrace, type DiagnosticEvent } from './schema'
import { redactText } from './redaction'
import { detectRuntime } from '../../platform/runtime'
import { invokeNative } from '../../platform/native'
import { isTestAccountSession } from '../test_account.js'

export interface NativeSnapshot {
  ok?:boolean; logs?:Record<string,unknown>[]
  diag?:{student_id_masked?:unknown; is_logged_in?:unknown; app_version?:unknown; platform?:unknown; os_version?:unknown}
}
export type ReportIdentity = { status:'logged-in'|'needs-login'|'unavailable'; masked:string }
export type Bundle = ReturnType<typeof assembleBundle>
export type PackedReport = {metaJson:string; bytes:Uint8Array}
export async function readNativeSnapshot(): Promise<NativeSnapshot|null> {
  if (!['tauri','harmony'].includes(detectRuntime()) || isTestAccountSession()) return null
  try {
    const result = await invokeNative<NativeSnapshot>('diag_get_runtime_snapshot', {limit:1000})
    return result?.ok === true ? result : null
  } catch { return null }
}
export function identityFrom(snapshot:NativeSnapshot|null, demo = isTestAccountSession()): ReportIdentity {
  const diag = snapshot?.diag
  // Only a live native session may authorize this flow; never trust a remembered username.
  if (demo) return {status:'needs-login', masked:''}
  if (!diag) return {status:'unavailable', masked:''}
  if (diag.is_logged_in !== true) return {status:'needs-login', masked:''}
  return {status:'logged-in', masked: typeof diag.student_id_masked === 'string' && /^\d{4}\*{3}$/.test(diag.student_id_masked) ? diag.student_id_masked : '***'}
}
// 只判断两次操作之间是否切换了本机会话；用户名不写进诊断对象，也不作为认证凭据。
export function sessionFence() {
  const marker = () => { try { return localStorage.getItem('hbu_username') } catch { return null } }
  const initial = marker()
  return () => initial === marker() && !isTestAccountSession()
}
const version = (v:unknown) => typeof v === 'string' && /^[0-9a-z._+-]{1,48}$/i.test(v) ? redactText(v) : ''
const platforms = ['windows','macos','linux','android','ios','harmony','harmonyos','web','darwin','win32']
export function assembleBundle(web:ReturnType<typeof getDebugLogs>, snapshot:NativeSnapshot|null, runtime:string = detectRuntime()) {
  const rows = new Map<string,DiagnosticEvent>()
  for (const row of web) rows.set(row.event_id, normalizeEvent({...row}))
  if (Array.isArray(snapshot?.logs)) for (const row of snapshot.logs.slice(-1000)) {
    if (!row || typeof row !== 'object') continue
    const clean = runtimeEvent(row)
    if (clean && !rows.has(clean.event_id)) {
      rows.set(clean.event_id, clean)
    } else if (clean) {
      // 同一 event_id 若 Web 端缺少 trace_id 而原生快照带有合法 trace_id，则补齐关联字段。
      const existing = rows.get(clean.event_id)
      if (existing && !existing.trace_id && clean.trace_id) rows.set(clean.event_id, {...existing, trace_id:clean.trace_id})
    }
  }
  const logs = [...rows.values()].sort((a,b)=>a.ts-b.ts)
  const d = snapshot?.diag, platform = String(d?.platform || '').toLowerCase()
  const manifest = {
    client_version:version(d?.app_version) || version(import.meta.env.VITE_APP_VERSION), build_sha:/^[0-9a-f]{7,40}$/i.test(import.meta.env.VITE_BUILD_SHA || '') ? String(import.meta.env.VITE_BUILD_SHA) : '',
    platform:platforms.includes(platform)?platform:(runtime==='web'?'web':'unknown'), runtime,
    os_version:version(d?.os_version), diag:{native_available:!!snapshot, is_logged_in:d?.is_logged_in === true, student_id_masked:identityFrom(snapshot).masked}
  }
  return {schema_version:1, manifest, logs}
}
export async function collectBundle() {
  return assembleBundle(getDebugLogs(), await readNativeSnapshot())
}
export interface ReportInput { userMessage:string; occurredAt?:string; traceId?:string; reportId?:string }
export async function packBundle(bundle:Bundle,input:ReportInput):Promise<PackedReport> {
  if (input.userMessage.length > 2000) throw new Error('MESSAGE_TOO_LONG')
  const { gzipSync } = await import('fflate')
  const encoder = new TextEncoder()
  const lines: string[] = []
  let rawSize = 0
  // Keep the newest records that fit the server's decompression limits, then restore chronological order.
  for (let i=bundle.logs.length-1; i>=0 && lines.length<8000; i--) {
    const line = JSON.stringify(bundle.logs[i])+'\n', size = encoder.encode(line).length
    if (rawSize+size > 5*1024*1024) break
    rawSize+=size; lines.push(line)
  }
  lines.reverse()
  let entries = lines
  let bytes = gzipSync(encoder.encode(entries.join('')))
  while (bytes.byteLength>1024*1024 && entries.length>0) {
    entries=entries.slice(Math.max(1,Math.ceil(entries.length/4)))
    bytes=gzipSync(encoder.encode(entries.join('')))
  }
  if (!globalThis.crypto?.subtle) throw new Error('DIAG_PACK_UNAVAILABLE')
  const digest = await crypto.subtle.digest('SHA-256',new Uint8Array(bytes).buffer)
  const count=entries.length, from=bundle.logs.length-count, {manifest}=bundle
  const occurred = input.occurredAt && Number.isFinite(Date.parse(input.occurredAt)) ? new Date(input.occurredAt).toISOString() : new Date().toISOString()
  const meta = {schema_version:1,user_message:redactText(input.userMessage),occurred_at:occurred,
    client_report_id:input.reportId || newEventId(),trace_id:validTrace(input.traceId)?input.traceId:'',
    client_version:manifest.client_version,build_sha:manifest.build_sha,platform:manifest.platform,runtime:manifest.runtime,os_version:manifest.os_version,
    entry_count:count,time_range:{start_ts:count?bundle.logs[from].ts:0,end_ts:count?bundle.logs[bundle.logs.length-1].ts:0},
    bundle_sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join(''),manifest:{...manifest,omitted_count:from}}
  return {metaJson:JSON.stringify(meta),bytes}
}
export async function exportBundle() {
  const bundle = await collectBundle()
  const url=URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:'application/json'}))
  const a=document.createElement('a')
  try {
    a.href=url; a.download='mini-hbut-diagnostics-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'
    document.body.append(a); a.click()
  } finally { a.remove(); setTimeout(()=>URL.revokeObjectURL(url),2000) }
}
