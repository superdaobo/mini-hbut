import { newTrace } from './id'
import type { DiagnosticEvent, Module } from './schema'
import { redactText } from './redaction'
import { recordDiagnostic } from '../debug_logger'

type Descriptor = readonly [Module, string, string?]
export const COMMAND_DEBUG_MAP: Readonly<Partial<Record<string,Descriptor>>> = Object.freeze({
  login:['auth.portal','统一身份登录'], auto_relogin_from_stored:['auth.portal','恢复登录'],
  portal_qr_confirm_login:['auth.portal','确认扫码登录'], identity_school_verify:['auth.school_verify','学号核验'],
  identity_oidc_begin:['auth.casdoor','启动身份登录'], identity_oidc_complete:['auth.casdoor','完成身份登录'],
  sync_grades:['academic.grades','成绩查询','course_count'], sync_schedule:['academic.schedule','课表同步','course_count'],
  fetch_exams:['academic.exams','考试查询','exam_count'], fetch_ranking:['academic.ranking','排名查询'],
  electricity_query_account:['electricity','电费账户查询'], electricity_usage_stats:['electricity','用电统计'],
  school_inbox_fetch:['notify','收件箱同步','item_count'], school_inbox_mark_read:['notify','标记已读'],
  fetch_weather:['weather','天气查询'], search_library_books:['library','图书搜索','item_count'],
  library_reserve_my_reservations:['library','预约查询','item_count'], chaoxing_fetch_courses:['chaoxing','学习通课程查询','course_count'],
  list_schedule_events_range:['academic.schedule','日程查询','item_count'], chaoxing_password_login:['chaoxing','学习通登录']

})
const object = (v: unknown): Record<string,unknown> => v && typeof v === 'object' ? v as Record<string,unknown> : {}
// 与 schema.ts 的 key() 保持一致，避免非合规错误码被顶层字段静默丢弃。
const validErrorCode = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9_.:-]{0,80}$/i.test(value) && !/\d{8}/.test(value)
const errorTextOf = (r: Record<string,unknown>): string | undefined => {
  for (const value of [r.error, r.message, r.msg]) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}
// 先脱敏再截断，避免截断后的残余片段绕过脱敏；只取首行以排除堆栈。
const summarizeReason = (value: string | undefined): string | undefined => {
  if (!value) return undefined
  const firstLine = value.slice(0, 4096).split(/\r?\n/, 1)[0].replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!firstLine) return undefined
  return redactText(firstLine).slice(0, 160)
}
const syncTimeOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !value.trim() || value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  return value.trim()
}
export function classifyFailure(err: unknown) {
  // Only return fixed categories. Never keep error messages, stacks, or upstream codes.
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
  const value = raw.slice(0, 400).toLowerCase()
  if (/timeout|timed out|超时/.test(value)) return 'TIMEOUT'
  if (/401|403|unauthori|unauthent|forbidden|登录|认证/.test(value)) return 'AUTH_REQUIRED'
  if (/network|connect|offline|网络/.test(value)) return 'NETWORK_ERROR'
  if (/abort|cancel|取消/.test(value)) return 'CANCELLED'
  return 'NATIVE_FAILED'
}
export function startCommand(command: string, args?: Record<string,unknown>) {
  const descriptor = Object.prototype.hasOwnProperty.call(COMMAND_DEBUG_MAP,command) ? COMMAND_DEBUG_MAP[command] : undefined
  const [module,label,countKey] = descriptor || ['ipc.native','原生调用']
  const action = descriptor ? command : 'invoke_other', trace_id = newTrace(), start = Date.now()
  const sem = descriptor && typeof args?.semester === 'string' && /^\d{4}(?:-\d{4})?[-/][1-3]$/.test(args.semester) ? args.semester : undefined
  const safeCommand = /^[a-z][a-z0-9_]{1,60}$/i.test(command) ? command : undefined
  const data: Record<string,unknown> = {...(sem ? {semester:sem} : {}),...(safeCommand ? {command:safeCommand} : {})}
  const emit = (phase: DiagnosticEvent['phase'], message: string, extra: Partial<DiagnosticEvent> = {}) =>
    recordDiagnostic({module,action,trace_id,phase,message,data,level:'debug',...extra})
  emit('start',label+'开始')
  return {
    trace_id,
    done(result: unknown) {
      const r = object(result), inner = object(r.data)
      const failed = r.ok === false || r.success === false
      const fallback = !failed && r.offline === true
      const list = descriptor && countKey ? [result,r.data,r.grades,r.courses,r.exams,r.items,inner.items,inner.courses,inner.grades,inner.exams].find(Array.isArray) : undefined
      const hit = r.offline === true || r.cached === true || r.from_cache === true || r.cache_source === 'cache'
      const count = Array.isArray(list) ? list.length : undefined
      const source = ['cache','network','local','memory','disk'].includes(String(r.cache_source)) ? r.cache_source : hit ? 'cache' : undefined
      const upstreamCode = validErrorCode(r.error_code) ? r.error_code : undefined
      const errorText = errorTextOf(r)
      const reason = summarizeReason(errorText)
      const errorCode = failed ? upstreamCode || classifyFailure(errorText)
        : fallback ? upstreamCode || (errorText ? classifyFailure(errorText) : 'OFFLINE_FALLBACK') : undefined
      const syncTime = syncTimeOf(r.sync_time)
      emit(failed ? 'failure' : r.offline === true ? 'fallback' : hit ? 'cache_hit' : 'success', label+(failed?'失败':r.offline===true?'离线回退至缓存':hit?'命中缓存':'成功')+(count === undefined ? '' : '：'+count+' 条'), {
        level:failed||fallback?'warn':descriptor?'info':'debug', duration_ms:Date.now()-start, ...(errorCode ? {error_code:errorCode} : {}),
        data:{...data,...(countKey && count !== undefined ? {[countKey]:count} : {}),...(source ? {cache_source:source} : {}),...((failed||fallback) && reason ? {failure_reason:reason} : {}),...(syncTime ? {sync_time:syncTime} : {})}})
    },
    fail(error: unknown) { emit('failure',label+'失败',{level:'error',duration_ms:Date.now()-start,error_code:classifyFailure(error)}) },
    skip(demo: boolean) { emit('skip',demo?'演示模式：'+label:'运行时不支持：'+label,{level:demo?'debug':'warn',error_code:demo?undefined:'UNSUPPORTED_RUNTIME'}) }
  }
}

// 观察器失败（例如来自插件的异常对象）不能改变原生调用的结果或重复执行业务。
export async function observeNativeCall<T>(command:string, args:Record<string,unknown>|undefined, transport:(traceId?:string)=>Promise<T>):Promise<T> {
  let observer:ReturnType<typeof startCommand>|undefined
  try { observer=startCommand(command,args) } catch { /* diagnostics unavailable */ }
  let value:T
  try { value=await transport(observer?.trace_id) }
  catch (error) { try { observer?.fail(error) } catch { /* preserve the original rejection */ }; throw error }
  try { observer?.done(value) } catch { /* preserve the original response */ }
  return value
}

export function recordSkippedCommand(command:string, args:Record<string,unknown>|undefined, demo:boolean) {
  try { startCommand(command,args).skip(demo) } catch { /* diagnostics must not affect host selection */ }
}
