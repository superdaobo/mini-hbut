import { newTrace } from './id'
import type { DiagnosticEvent, Module } from './schema'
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
// 原生命令名只接受小写蛇形标识；非法或可疑字符串直接丢弃，避免把任意输入写入日志。
const nativeName = (v: unknown) => typeof v === 'string' && /^[a-z][a-z0-9_]{1,60}$/.test(v) ? v : undefined
// 与 schema.ts 的 error_code 白名单保持一致：上游结构化错误码需通过同样的格式校验。
const upstreamCode = (v: unknown) => typeof v === 'string' && /^[a-z][a-z0-9_.:-]{0,80}$/i.test(v) && !/\d{8}/.test(v) ? v : undefined
// 失败与离线回退共用的类别：上游结构化错误码优先，其次按错误文本分类，最后用兜底类别。
// 只返回固定类别码，不保留原始错误文本。
export function failureCategory(r: Record<string,unknown>, failed: boolean): string {
  const upstream = upstreamCode(r.error_code)
  if (upstream) return upstream
  const text = r.error || r.msg || r.message
  if (text) return classifyFailure(text)
  return failed ? 'NATIVE_FAILED' : 'OFFLINE_FALLBACK'
}
export function startCommand(command: string, args?: Record<string,unknown>) {
  const descriptor = Object.prototype.hasOwnProperty.call(COMMAND_DEBUG_MAP,command) ? COMMAND_DEBUG_MAP[command] : undefined
  const [module,label,countKey] = descriptor || ['ipc.native','原生调用']
  const action = descriptor ? command : 'invoke_other', trace_id = newTrace(), start = Date.now()
  const sem = descriptor && typeof args?.semester === 'string' && /^\d{4}(?:-\d{4})?[-/][1-3]$/.test(args.semester) ? args.semester : undefined
  // 未映射命令的真实名称放入 data.command，action 保持 invoke_other 以兼容既有调用方。
  const native = descriptor ? undefined : nativeName(command)
  const data: Record<string,unknown> = {...(sem ? {semester:sem} : {}), ...(native ? {command:native} : {})}
  const emit = (phase: DiagnosticEvent['phase'], message: string, extra: Partial<DiagnosticEvent> = {}) =>
    recordDiagnostic({module,action,trace_id,phase,message,data,level:'debug',...extra})
  emit('start',label+'开始')
  return {
    trace_id,
    done(result: unknown) {
      const r = object(result), inner = object(r.data)
      const failed = r.ok === false || r.success === false
      const list = descriptor && countKey ? [result,r.data,r.grades,r.courses,r.exams,r.items,inner.items,inner.courses,inner.grades,inner.exams].find(Array.isArray) : undefined
      const hit = r.offline === true || r.cached === true || r.from_cache === true || r.cache_source === 'cache'
      const count = Array.isArray(list) ? list.length : undefined
      const source = ['cache','network','local','memory','disk'].includes(String(r.cache_source)) ? r.cache_source : hit ? 'cache' : undefined
      const offline = r.offline === true
      // 业务失败或离线回退都记录类别码；成功与缓存命中不写 error_code。
      const reason = failed || offline ? failureCategory(r, failed) : undefined
      emit(failed ? 'failure' : offline ? 'fallback' : hit ? 'cache_hit' : 'success', label+(failed?'失败':offline?'离线回退至缓存':hit?'命中缓存':'成功')+(count === undefined ? '' : '：'+count+' 条'), {
        level:failed?'warn':descriptor?'info':'debug', duration_ms:Date.now()-start, error_code:reason,
        data:{...data,...(countKey && count !== undefined ? {[countKey]:count} : {}),...(source ? {cache_source:source} : {}),...(reason ? {failure_reason:reason} : {})}})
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
