import { invokeNativeSilent } from '../platform/raw_invoke'
import { newEventId, newTrace, normalizeEvent, validTrace } from './diagnostics/schema'
import type { DiagnosticEvent, Level } from './diagnostics/schema'
import { redactDiagnostic, redactText } from './diagnostics/redaction'
import { describeFetch, isInternalIpcRequest, readHeaderValue } from './diagnostics/http'

const STORAGE_KEY = 'hbu_debug_logs_v1'
const MAX_MEMORY_LOGS = 1200
const LOG_EVENT = 'hbu-debug-log-updated'
const POLL_SUPPRESS_WINDOW_MS = 30_000
const POLL_READ_COMMANDS = new Set(['list_schedule_events_range'])
export type DebugLevel = Level | 'log' | 'warning'
export type DebugLogItem = DiagnosticEvent & { id: string; scope: string; details: string }
type Listener = (logs: DebugLogItem[]) => void
let initialized = false, polling = false, generation = 0, cursor = 0, clearedAt = 0
let pendingClear: Promise<unknown> | undefined
let records: DebugLogItem[] = []
const ids = new Set<string>(), listeners = new Set<Listener>()
const legacyIds = new Map<string,string>()
interface PollFold {
  lastTs: number; suppressedStarts: number; suppressedSuccesses: number; startAnchorId: string; successAnchorId: string
  lastStartSig: string; lastSuccessSig: string
  keptTraces: Set<string>; suppressedTraces: Set<string>
}
const pollFolds = new Map<string, PollFold>()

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
const safeData = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const writeSuppressedCount = (anchorId: string, count: number) => {
  if (!anchorId || count <= 0) return
  const anchor = records.find(item => item.event_id === anchorId)
  if (anchor) {
    anchor.data = { ...safeData(anchor.data), suppressed_count: count }
    anchor.details = JSON.stringify(anchor.data, null, 2)
  }
}

const pollSignature = (row: DiagnosticEvent) =>
  [row.phase, row.level, row.message, JSON.stringify(safeData(row.data)), row.status_code ?? '', row.error_code ?? ''].join('\u0000')

// 仅折叠确定的纯读取轮询成功/start：首对保留原 trace_id，后续窗口内重复项累加 suppressed_count。
// 失败、warn、error、fallback 与结果内容变化一律不抑制，并重置该命令的折叠窗口。
function foldPolling(row: DiagnosticEvent): boolean {
  const dataCommand = typeof safeData(row.data).command === 'string' ? safeData(row.data).command as string : ''
  const commandKey = POLL_READ_COMMANDS.has(row.action) ? row.action : POLL_READ_COMMANDS.has(dataCommand) ? dataCommand : ''
  const isKnownRead = !!commandKey
  if (!isKnownRead || row.level === 'warn' || row.level === 'error' || row.phase === 'failure' || row.phase === 'fallback') {
    if (isKnownRead) pollFolds.delete(commandKey)
    return false
  }
  if (row.phase !== 'start' && row.phase !== 'success' && row.phase !== 'cache_hit') {
    pollFolds.delete(commandKey)
    return false
  }
  const now = Date.now()
  let fold = pollFolds.get(commandKey)
  if (fold && now - fold.lastTs > POLL_SUPPRESS_WINDOW_MS) { pollFolds.delete(commandKey); fold = undefined }
  if (pollFolds.size > 64) for (const [key, value] of pollFolds) if (now - value.lastTs > POLL_SUPPRESS_WINDOW_MS) pollFolds.delete(key)
  if (!fold) {
    fold = { lastTs: now, suppressedStarts: 0, suppressedSuccesses: 0, startAnchorId: '', successAnchorId: '', lastStartSig: '', lastSuccessSig: '', keptTraces: new Set(), suppressedTraces: new Set() }
    pollFolds.set(commandKey, fold)
  }
  fold.lastTs = now
  const trace = row.trace_id || ''
  const sig = pollSignature(row)
  if (row.phase === 'start') {
    if (!fold.startAnchorId || sig !== fold.lastStartSig) {
      fold.startAnchorId = row.event_id; fold.lastStartSig = sig
      if (trace) fold.keptTraces.add(trace)
      return false
    }
    fold.suppressedStarts += 1
    writeSuppressedCount(fold.startAnchorId, fold.suppressedStarts)
    if (trace) {
      fold.keptTraces.delete(trace)
      fold.suppressedTraces.add(trace)
      if (fold.suppressedTraces.size > 1024) fold.suppressedTraces.delete(fold.suppressedTraces.values().next().value!)
    }
    return true
  }
  // start 被折叠的 trace 若结果未变化，其 success 同样折叠；结果变化时优先露出状态变化。
  const suppressedTrace = !!trace && fold.suppressedTraces.delete(trace)
  if (!suppressedTrace && (!fold.successAnchorId || sig !== fold.lastSuccessSig || fold.keptTraces.has(trace))) {
    fold.successAnchorId = row.event_id; fold.lastSuccessSig = sig
    if (trace) fold.keptTraces.delete(trace)
    return false
  }
  fold.suppressedSuccesses += 1
  writeSuppressedCount(fold.successAnchorId, fold.suppressedSuccesses)
  return true
}
export function recordDiagnostic(event: Partial<DiagnosticEvent> & {message: string}) {
  const row = normalizeEvent({ ...event })
  if (foldPolling(row)) { notify(); return }
  if (append(row)) notify()
}
export function pushDebugLog(scope: string, message: string, level: DebugLevel = 'info', details?: unknown) {
  const label = scope || 'APP'
  const row = normalizeEvent({scope: label, message: '[' + label + '] ' + message, level, data: details})
  if (foldPolling(row)) { notify(); return }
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
    const rawUrl = typeof input === 'string' ? input : request?.url || String(input)
    const initHeaders = init?.headers, requestHeaders = request ? (request as Request).headers : undefined
    const hasIpcHeaders = [initHeaders, requestHeaders].some(h => isInternalIpcRequest('', h))
    if (isInternalIpcRequest(rawUrl) || hasIpcHeaders) return original(input, init)
    const {module, action, label, data} = describeFetch(rawUrl, String(init?.method || request?.method || 'GET'))
    const incomingTrace = readHeaderValue(initHeaders, 'x-trace-id') || readHeaderValue(requestHeaders, 'x-trace-id')
    const trace_id = validTrace(incomingTrace) ? incomingTrace.toLowerCase() : newTrace(), started = Date.now()
    const base = {trace_id, module, action, data}
    const msgPrefix = label.includes('://') ? label + ' — ' : label + '：'
    recordDiagnostic({...base, level:'debug', phase:'start', message:msgPrefix+'请求开始'})
    try {
      const res = await original(input, init)
      recordDiagnostic({...base, level:res.ok ? (module === 'network.http' ? 'debug' : 'info') : 'warn', phase:res.ok ? 'success' : 'failure', status_code:res.status,
        duration_ms:Date.now()-started, error_code:res.ok ? undefined : 'HTTP_STATUS', message:msgPrefix+'HTTP '+res.status})
      return res
    } catch (err) {
      recordDiagnostic({...base, level:'error', phase:'failure', duration_ms:Date.now()-started, error_code:'NETWORK_ERROR', message:msgPrefix+'网络请求失败'})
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
  records = []; ids.clear(); legacyIds.clear(); pollFolds.clear(); persistLogs(); notify()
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
