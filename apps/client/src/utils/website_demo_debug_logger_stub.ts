/**
 * 官网离线演示包专用轻量调试日志（内存环形缓冲，无原生轮询与 fetch/console 拦截）。
 * 真实客户端仍使用 debug_logger.ts；演示环境用它保留设置页日志查看与订阅能力。
 */
import type { DiagnosticEvent, Level } from './diagnostics/schema'
import { newEventId } from './diagnostics/id'

const MAX_MEMORY_LOGS = 1200
const LOG_EVENT = 'hbu-debug-log-updated'
export type DebugLevel = Level | 'log' | 'warning'
export type DebugLogItem = DiagnosticEvent & { id: string; scope: string; details: string }
type Listener = (logs: DebugLogItem[]) => void

let initialized = false
let records: DebugLogItem[] = []
const ids = new Set<string>()
const listeners = new Set<Listener>()

const notify = () => {
  const snapshot = records.slice()
  for (const fn of listeners) {
    try { fn(snapshot) } catch { /* observers cannot affect the app */ }
  }
  if (typeof window !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent(LOG_EVENT)) } catch { /* no event support */ }
  }
}

const levelOf = (value: unknown): Level =>
  value === 'error' || value === 'warn' || value === 'debug' ? value : value === 'warning' ? 'warn' : 'info'

const safeDetails = (value: unknown): { text: string; data?: unknown } => {
  if (value === undefined) return { text: '' }
  try {
    const seen = new WeakSet<object>()
    const text = JSON.stringify(value, (key, v) => {
      if (/password|passwd|cookie|authorization|token|secret|credential/i.test(key)) return '***'
      if (v && typeof v === 'object') {
        if (seen.has(v)) return '[…]'
        seen.add(v)
      }
      return v
    }) ?? ''
    return { text: text.slice(0, 2000), data: JSON.parse(text.slice(0, 2000) || 'null') }
  } catch {
    return { text: '' }
  }
}

export function recordDiagnostic(event: Partial<DiagnosticEvent> & { message: string }) {
  append({
    v: 1,
    event_id: event.event_id || newEventId(),
    ts: event.ts || Date.now(),
    level: levelOf(event.level),
    origin: event.origin || 'web',
    module: event.module || 'diagnostics',
    action: event.action || 'log',
    phase: event.phase || 'success',
    ...(event.trace_id ? { trace_id: event.trace_id } : {}),
    ...(event.error_code ? { error_code: event.error_code } : {}),
    message: String(event.message || '').slice(0, 1400),
    ...(event.data !== undefined ? { data: safeDetails(event.data).data } : {}),
  })
}

function append(row: DiagnosticEvent, scope = String(row.module)) {
  if (ids.has(row.event_id)) return
  ids.add(row.event_id)
  records.push({
    ...row,
    id: row.event_id,
    scope,
    details: row.data === undefined ? '' : JSON.stringify(row.data, null, 2),
  })
  if (records.length > MAX_MEMORY_LOGS) ids.delete(records.shift()!.event_id)
  notify()
}

export function pushDebugLog(scope: string, message: string, level: DebugLevel = 'info', details?: unknown) {
  const label = scope || 'APP'
  recordDiagnostic({
    module: 'diagnostics',
    level: levelOf(level),
    message: `[${label}] ${message}`.slice(0, 1400),
    ...(details !== undefined ? { data: safeDetails(details).data } : {}),
  })
}

export function initDebugLogger() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  try { localStorage.removeItem('hbu_debug_logs_v1') } catch { /* ignore */ }
}

export const getDebugLogs = (limit = MAX_MEMORY_LOGS) => records.slice(-Math.max(1, Number(limit) || MAX_MEMORY_LOGS))
export function clearDebugLogs() {
  records = []
  ids.clear()
  notify()
}
export function subscribeDebugLogs(fn: Listener) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function runtimeEvent(item: Record<string, unknown>): DiagnosticEvent | null {
  if (typeof item.message !== 'string') return null
  return {
    v: 1, event_id: typeof item.event_id === 'string' ? item.event_id : newEventId(),
    ts: Number(item.ts) || Date.now(), level: levelOf(item.level), origin: 'web',
    module: 'diagnostics', action: 'log', phase: 'success', message: item.message.slice(0, 1400),
  }
}
export const getDebugLogEventName = () => LOG_EVENT
export const formatDebugTime = (ts: number) => {
  const d = new Date(Number(ts) || Date.now())
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':') +
    '.' + String(d.getMilliseconds()).padStart(3, '0')
}
