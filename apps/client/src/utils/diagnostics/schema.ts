import { redactDiagnostic, redactText } from './redaction'

export const modules = ['bootstrap','auth.portal','auth.school_verify','auth.casdoor','academic.schedule','academic.grades','academic.exams','academic.ranking','electricity','notify','weather','library','chaoxing','cloud_sync','game','settings','network.http','ipc.native','ui.error','diagnostics','backend.http','backend.school_verify','backend.auth','backend.remote_config','backend.cloud_sync','backend.ocr','backend.forum','backend.game','backend.db','backend.admin','backend.other'] as const
export type Module = typeof modules[number]
export type Level = 'info'|'debug'|'warn'|'error'
export type Origin = 'web'|'rust'|'harmony'|'server'
export type Phase = 'start'|'success'|'failure'|'cache_hit'|'fallback'|'skip'
export interface DiagnosticEvent {
  v: 1; event_id: string; ts: number; level: Level; origin: Origin; module: Module; action: string; phase: Phase
  trace_id?: string; duration_ms?: number; status_code?: number; error_code?: string; message: string; data?: unknown
}
const origins = new Set(['web','rust','harmony','server'])
const phases = new Set(['start','success','failure','cache_hit','fallback','skip'])
const allowedModules = new Set<string>(modules)
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const validTrace = (id: unknown): id is string => typeof id === 'string' && /^(?:[a-f\d]{16}|[a-f\d]{32})$/i.test(id)
export const newEventId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID() as string
  // For old insecure-context WebViews: correlation only, never an authentication credential.
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
export const newTrace = () => newEventId().replace(/-/g,'')
export const levelOf = (s: unknown): Level => s === 'error' || s === 'debug' || s === 'warn' ? s : s === 'warning' ? 'warn' : 'info'
const scopeModules: Record<string,Module> = { app:'bootstrap', boot:'bootstrap', bootstrap:'bootstrap', http:'network.http', probe:'network.http', native:'ipc.native', rust:'ipc.native', settings:'settings', font:'settings', weather:'weather', game:'game', cloudsync:'cloud_sync', notify:'notify', login:'auth.portal', ui:'ui.error' }
export const scopeModule = (scope: string, level: Level): Module => Object.prototype.hasOwnProperty.call(scopeModules,scope.toLowerCase()) ? scopeModules[scope.toLowerCase()] : (level === 'error' ? 'ui.error' : 'diagnostics')
const key = (s: unknown) => typeof s === 'string' && /^[a-z][a-z0-9_.:-]{0,80}$/i.test(s) && !/\d{8}/.test(s) ? s : ''
export function normalizeEvent(raw: Record<string, unknown>, from: Origin = 'web'): DiagnosticEvent {
  const level = levelOf(String(raw.level || '').toLowerCase()), scope = typeof raw.scope === 'string' ? raw.scope : ''
  const ts = typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0 && raw.ts < 8.64e15 ? Math.trunc(raw.ts) : Date.now()
  const data = raw.data ?? raw.details
  return { v: 1, event_id: typeof raw.event_id === 'string' && uuid4.test(raw.event_id) ? raw.event_id : newEventId(), ts, level,
    origin: origins.has(String(raw.origin)) ? raw.origin as Origin : from,
    module: allowedModules.has(String(raw.module)) ? raw.module as Module : scopeModule(scope,level),
    action: key(raw.action) || 'log', phase: phases.has(String(raw.phase)) ? raw.phase as Phase : level === 'error' ? 'failure' : 'success',
    ...(validTrace(raw.trace_id) ? { trace_id: raw.trace_id } : {}),
    ...(typeof raw.duration_ms === 'number' && raw.duration_ms >= 0 && Number.isFinite(raw.duration_ms) ? { duration_ms: Math.round(raw.duration_ms) } : {}),
    ...(Number.isInteger(raw.status_code) && Number(raw.status_code) >= 100 && Number(raw.status_code) <= 599 ? { status_code: Number(raw.status_code) } : {}),
    ...(key(raw.error_code) ? { error_code: key(raw.error_code) } : {}),
    message: redactText(typeof raw.message === 'string' ? raw.message : '').slice(0, 1400),
    ...(data !== undefined ? { data: redactDiagnostic(data) } : {}) }
}
