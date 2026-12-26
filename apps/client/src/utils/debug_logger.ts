import { invokeNativeSilent } from '../platform/raw_invoke'
import { newEventId, newTrace, normalizeEvent } from './diagnostics/schema'
import type { DiagnosticEvent, Level } from './diagnostics/schema'
import { redactDiagnostic, redactText } from './diagnostics/redaction'
import { describeFetch } from './diagnostics/http'

const STORAGE_KEY = 'hbu_debug_logs_v1'
const MAX_MEMORY_LOGS = 1200
const LOG_EVENT = 'hbu-debug-log-updated'
export type DebugLevel = Level | 'log' | 'warning'
export type DebugLogItem = DiagnosticEvent & { id: string; scope: string; details: string }
type Listener = (logs: DebugLogItem[]) => void
let initialized = false, polling = false, generation = 0, cursor = 0, clearedAt = 0
let pendingClear: Promise<unknown> | undefined
let records: DebugLogItem[] = []
const ids = new Set<string>(), listeners = new Set<Listener>()
const legacyIds = new Map<string,string>()

// Legacy storage is only removed. Never persist aggregated diagnostic data.
const persistLogs = () => {}
const notify = () => {
  const snapshot = records.slice()
  for (const fn of listeners) { try { fn(snapshot) } catch { /* observers cannot affect the app */ } }
  if (typeof window !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent(LOG_EVENT)) } catch { /* no event support */ }
  }
}
const append = (row: DiagnosticEvent, scope = row.module as string) => {
  if (ids.has(row.event_id)) return false
  const details = row.data === undefined ? '' : JSON.stringify(row.data, null, 2)
  records.push({ ...row, id: row.event_id, scope: redactText(scope), details })
  ids.add(row.event_id)
  if (records.length > MAX_MEMORY_LOGS) ids.delete(records.shift()!.event_id)
  return true
}
export function recordDiagnostic(event: Partial<DiagnosticEvent> & {message: string}) {
  if (append(normalizeEvent({ ...event }))) notify()
}
export function pushDebugLog(scope: string, message: string, level: DebugLevel = 'info', details?: unknown) {
  const label = scope || 'APP'
  const row = normalizeEvent({scope: label, message: '[' + label + '] ' + message, level, data: details})
  if (append(row, label)) notify()
  // One owner per event: Web events stay in the Web ring, never echo through the Rust buffer.
}

function patchConsole() {
  for (const level of ['debug','info','warn','error','log'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      try {
        // 系统控制台和内存环采用同一份脱敏参数，不从原始 console 分流泄露。
        const safe = args.slice(0,32).map(a => redactDiagnostic(a))
        original(...safe)
        const first = typeof safe[0] === 'string' ? safe[0] : ''
        const scope = first.match(/^\[([^\]]{1,40})\]/)?.[1] || 'APP'
        const message = safe.map(v => typeof v === 'string' ? v : JSON.stringify(v)).join(' ')
        if (message && append(normalizeEvent({level, scope, message, data: safe.slice(1)}), scope)) notify()
      } catch { /* a console probe must never interrupt the caller */ }
    }
  }
}
function patchFetch() {
  if (typeof window.fetch !== 'function') return
  const original = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const request = typeof input === 'object' && 'url' in input ? input : null
    const {module, action, label, data} = describeFetch(request?.url || String(input), String(init?.method || request?.method || 'GET'))
    const trace_id = newTrace(), started = Date.now()
    const base = {trace_id, module, action, data}
    recordDiagnostic({...base, level:'debug', phase:'start', message:label+'：请求开始'})
    try {
      const res = await original(input, init)
      recordDiagnostic({...base, level:res.ok ? (module === 'network.http' ? 'debug' : 'info') : 'warn', phase:res.ok ? 'success' : 'failure', status_code:res.status,
        duration_ms:Date.now()-started, error_code:res.ok ? undefined : 'HTTP_STATUS', message:label+'：HTTP '+res.status})
      return res
    } catch (err) {
      recordDiagnostic({...base, level:'error', phase:'failure', duration_ms:Date.now()-started, error_code:'NETWORK_ERROR', message:label+'：网络请求失败'})
      throw err
    }
  }
}

/** Same conversion for polling and exports, including old Rust builds with numeric IDs. */
export function runtimeEvent(item: Record<string,unknown>): DiagnosticEvent | null {
  if (item.origin === 'web' || typeof item.message !== 'string' || !item.message || (clearedAt && Number(item.ts || 0) <= clearedAt)) return null
  let event_id = item.event_id ?? item.eventId
  if (!event_id && Number.isInteger(item.id)) {
    const ref = String(item.id) + ':' + String(item.ts)
    event_id = legacyIds.get(ref) || newEventId()
    legacyIds.set(ref, String(event_id))
    if (legacyIds.size > 4000) legacyIds.delete(legacyIds.keys().next().value!)
  }
  return normalizeEvent({...item, event_id, trace_id:item.trace_id ?? item.traceId, error_code:item.error_code ?? item.errorCode,
    duration_ms:item.duration_ms ?? item.durationMs, status_code:item.status_code ?? item.statusCode}, 'rust')
}

export async function pullRuntimeLogsFromRust() {
  if (typeof window === 'undefined' || polling || pendingClear) return
  polling = true
  const current = generation
  try {
    const limit = 200
    let changed = false
    for (let page = 0; page < 5; page++) {
      const before = cursor
      const res = await invokeNativeSilent<{logs?: Record<string,unknown>[]}>('get_runtime_logs', {limit, sinceId:cursor})
      if (current !== generation || !Array.isArray(res?.logs)) break
      for (const item of res.logs) {
        if (!item || typeof item !== 'object') continue
        const id = Number(item.id)
        if (Number.isSafeInteger(id) && id > cursor) cursor = id
        const row = runtimeEvent(item)
        if (row && append(row, typeof item.scope === 'string' ? item.scope : row.module)) changed = true
      }
      if (res.logs.length < limit || cursor <= before) break
    }
    if (changed && current === generation) notify()
  } finally { polling = false }
}

export function initDebugLogger() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* storage may be unavailable */ }
  patchConsole(); patchFetch()
  pushDebugLog('Bootstrap','调试日志模块已初始化')
  void pullRuntimeLogsFromRust()
  window.setInterval(() => { void pullRuntimeLogsFromRust() }, 2000)
}
export const getDebugLogs = (limit = MAX_MEMORY_LOGS) => records.slice(-Math.max(1, Number(limit) || MAX_MEMORY_LOGS))
export function clearDebugLogs() {
  const current = ++generation
  clearedAt = Date.now()
  records = []; ids.clear(); legacyIds.clear(); persistLogs(); notify()
  if (typeof window === 'undefined') return
  pendingClear = invokeNativeSilent('clear_runtime_logs').finally(() => { if (generation === current) pendingClear = undefined })
  return pendingClear
}
export function subscribeDebugLogs(fn: Listener) { listeners.add(fn); return () => { listeners.delete(fn) } }
export const getDebugLogEventName = () => LOG_EVENT
export const formatDebugTime = (ts: number) => {
  const d = new Date(Number(ts) || Date.now())
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2,'0')).join(':') + '.' + String(d.getMilliseconds()).padStart(3,'0')
}
