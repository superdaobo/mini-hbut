// src/features/school_login/schoolLoginStore.ts
//
// goal-20：「用 Mini-HBUT 登录」（新认证测试应用）的前端状态机。
// 协议见 student-auth docs/school-login-contract.md；签名、学号核验、cookie 全在 Rust 命令里完成：
//   identity_school_login_detail  → 读来源 / 要共享的字段
//   旧版用 identity_school_login_approve / deny，保留学号核验和设备签名。
//   新版只在主窗口使用本人接口 consent/inspect 和 consent/decide。
//
// 安全约定：
//   - requestId / code 只放在本模块内存里，关闭即清空；不写存储、不打印、不进 URL；
//   - 前端只展示 Rust 返回的公开字段（掩码学号、核验状态、原因码），原因码一律转成固定文案。

import { reactive, readonly } from 'vue'

import { invokeNative, isTauriRuntime } from '../../platform/native'
import { parseMiniHbutDeepLink } from '../../platform/deep_link'
import { showToast } from '../../utils/toast'
import { isAppLoginRemembered, rememberAppLogin } from '../appCenter/rememberedApps'
import { consumeCatalogLaunch, mobileLaunchId } from '../appCenter/launchContext'
import { useAuthStore } from '../../stores/auth'
import { ConsentError, displayNickname, inspectConsent, type ConsentCard, type SdkMarker } from './consent'

export type SchoolLoginPhase = 'idle' | 'loading' | 'confirm' | 'approving' | 'denying' | 'done' | 'denied' | 'error'

/** 登录触发来源：只有 app-center 来源允许「记住此应用」及自动授权；external 永远必须手动确认 */
export type SchoolLoginSource = 'external' | 'app-center'

export interface OpenSchoolLoginOptions {
  source?: SchoolLoginSource
  appId?: string
  studentId?: string
}

export interface SchoolLoginRequestRef {
  requestId: string
  code: string
}

/** Rust `SchoolLoginDetail`（serde 字段名） */
export interface SchoolLoginDetailPayload {
  ok: boolean
  status: string
  reason?: string | null
  http_status?: number | null
  client_name?: string | null
  shared_fields?: string[]
  legacy_remember_allowed?: boolean
  sdk?: SdkMarker
  expires_in?: number | null
}

/** Rust `SchoolVerifyPayload` 中前端用到的部分 */
export interface SchoolVerifySummary {
  ok: boolean
  status: string
  reason?: string | null
  cookie_sent?: boolean
}

/** Rust `SchoolLoginApproval` */
export interface SchoolLoginApprovalPayload {
  ok: boolean
  status: string
  reason?: string | null
  http_status?: number | null
  student_id_masked?: string | null
  verify?: SchoolVerifySummary | null
}

export interface SchoolLoginState {
  card: ConsentCard | null
  phase: SchoolLoginPhase
  clientName: string
  sharedFields: string[]
  expiresIn: number
  /** 批准前那次学号核验：verified（本次读取了学校学籍信息）/ reused（复用最近的核验） */
  verifyStatus: string
  studentMasked: string
  errorText: string
  /** 仅来自应用中心且具备有效 appId/studentId 时展示「记住此应用」选项 */
  canRememberApp: boolean
  /** 确认弹窗中「记住此应用」勾选态 */
  rememberAppChecked: boolean
  /** 本次授权是否命中已记住应用并自动触发批准 */
  autoApproved: boolean
}

/** 契约 §10 共享字段的中文名（确认弹窗逐项列出） */
export const SHARED_FIELD_LABELS: Record<string, string> = {
  student_id: '学号（学校核验）',
  verified_at: '学校核验时间',
  approved_at: '授权时间',
  device_id: '设备标识',
  app_open_id: '本应用专属编号',
  first_party_game_account: '第一方游戏服务用核验学号和原玩家标识关联历史积分（不提供给网页）'
}

const DEFAULT_CLIENT_NAME = 'Mini-HBUT 新认证测试应用'

/** 原因码 → 给用户看的一句话（未知原因码给通用文案，不回显服务端原文） */
const REASON_TEXT: Record<string, string> = {
  account_changed: '账号已切换或尚未核验，请登录后重新发起',
  account_required: '无法确认当前登录身份，请从主窗口打开「我的 → 公开资料」核对登录状态',
  account_unavailable: '账号服务暂时不可用，请稍后再试',
  challenge_failed: '未能取得设备核验请求，请稍后重试',
  invalid_device_proof: '设备核验未通过，请检查系统时间并重新登录',
  native_unavailable: '无法完成本机登录请求，请重新打开应用后重试',
  decision_timeout: '确认结果暂时未知，请回到发起登录的页面查看状态',
  app_unavailable: '应用已下架或暂不可用',
  revision_mismatch: '授权内容已更新，请从原页面重新发起',
  registration_mismatch: '应用信息不一致，已停止授权',
  invalid_link: '这不是有效的 Mini-HBUT 登录二维码',
  request_not_found: '登录请求已失效（可能已过期或服务重启过），请在网页上重新发起',
  request_expired: '二维码已过期，请在网页上重新发起',
  request_not_pending: '这次登录已经处理过了',
  code_invalid: '二维码无效，请在网页上重新发起',
  device_not_verified: '请先到「我的 → 公开资料」核验本机学号，再打开应用',
  rate_limited: '操作太频繁，请稍后再试',
  too_many_pending: '服务繁忙，请稍后再试',
  store_unavailable: '服务暂时不可用，请稍后再试',
  network_error: '网络错误，请检查网络后重试',
  bad_response: '服务返回异常，请稍后再试',
  client_timeout: '请求超时，请稍后再试',
  unsupported_platform: '当前平台暂不支持（安卓版后续支持）',
  no_local_login: '请先登录 Mini-HBUT 再确认',
  device_key_unavailable: '无法读取设备凭据，请先到「我的 → 公开资料」核验本机学号',
  signing_failed: '设备签名失败，请重试',
  not_in_app: '只能在 Mini-HBUT App 里确认登录'
}

/** 学号核验失败时的细分原因（`verify.reason`） */
const VERIFY_REASON_TEXT: Record<string, string> = {
  campus_cookie_required: '需要教务登录状态：请在 App 里重新登录教务系统后再试',
  landed_on_login_page: '教务登录已失效：请在 App 里重新登录后再试',
  student_id_mismatch: '学校返回的学号与本机登录的学号不一致',
  school_unavailable: '学校教务系统暂时连不上，请稍后再试',
  daily_budget_exhausted: '今天的核验次数已用完，请明天再试',
  rate_limited: '核验太频繁，请稍后再试'
}

export const schoolLoginReasonText = (reason?: string | null, verifyReason?: string | null): string => {
  if (reason === 'school_verify_failed') {
    const detail = (verifyReason && (VERIFY_REASON_TEXT[verifyReason] || REASON_TEXT[verifyReason])) || ''
    return detail ? `学号核验没有通过：${detail}` : '学号核验没有通过，请稍后再试'
  }
  return reason && Object.prototype.hasOwnProperty.call(REASON_TEXT, reason)
    ? REASON_TEXT[reason] : '登录没有完成，请稍后再试'
}

/** 把扫码 / 粘贴得到的文本解析成登录请求；不是 school-login 链接时返回 null */
export const parseSchoolLoginText = (raw: string): SchoolLoginRequestRef | null => {
  const result = parseMiniHbutDeepLink(String(raw || '').trim())
  if (!result.ok || result.link.kind !== 'school-login') return null
  return { requestId: result.link.requestId, code: result.link.code }
}

const state = reactive<SchoolLoginState>({
  card: null,
  phase: 'idle',
  clientName: '',
  sharedFields: [],
  expiresIn: 0,
  verifyStatus: '',
  studentMasked: '',
  errorText: '',
  canRememberApp: false,
  rememberAppChecked: false,
  autoApproved: false
})

interface SchoolLoginContext {
  launchId?: string
  source: SchoolLoginSource
  appId: string
  studentId: string
}

/** 只在模块闭包里保存，不进响应式状态（避免被 devtools / 序列化带出） */
let current: SchoolLoginRequestRef | null = null
let currentContext: SchoolLoginContext | null = null
let deciding: Awaited<ReturnType<typeof inspectConsent>>['decide'] | null = null
let expiry: ReturnType<typeof setTimeout> | undefined

export const schoolLoginState = readonly(state)

const invokeBestEffort = (command: string, args?: Record<string, unknown>): void => {
  try {
    const call = args === undefined ? invokeNative(command) : invokeNative(command, args)
    void Promise.resolve(call).catch(() => {})
  } catch {
    // 窗口聚焦/唤醒为体验增强，异常静默忽略
  }
}

const resetState = (): void => {
  state.card = null
  state.phase = 'idle'
  state.clientName = ''
  state.sharedFields = []
  state.expiresIn = 0
  state.verifyStatus = ''
  state.studentMasked = ''
  state.errorText = ''
  state.canRememberApp = false
  state.rememberAppChecked = false
  state.autoApproved = false
}

const fail = (text: string): void => {
  state.card = null
  state.phase = 'error'
  state.errorText = text
}

/** 更新确认框里的「记住此应用」勾选态（仅应用中心来源可用） */
export const setRememberAppChecked = (checked: boolean): void => {
  if (!state.canRememberApp) return
  state.rememberAppChecked = Boolean(checked)
}

const release = (): void => {
  clearTimeout(expiry)
  current = null
  currentContext = null
  deciding = null
}

const playground = (ctx: SchoolLoginContext | null) =>
  ctx?.source === 'app-center' && ctx.appId === 'mini-hbut-playground'

function finish(ctx: SchoolLoginContext | null, outcome: 'approved' | 'denied' | 'closed' | 'error', focus = true) {
  if (playground(ctx)) {
    invokeBestEffort('mini_app_school_login_feedback', { outcome })
  } else if (ctx?.source === 'app-center' && ctx.appId) {
    invokeBestEffort('app_center_complete_school_login', {
      appId: ctx.appId, focusAppWindow: focus,
      ...(ctx.launchId ? { launchId: ctx.launchId, outcome } : {})
    })
  }
}

function failed(text: string) {
  const ctx = currentContext
  release()
  fail(text)
  // 等用户关闭错误提示再恢复发起页，仅保留窗口标识。
  if (ctx?.source === 'app-center') {
    currentContext = { ...ctx, studentId: '' }
    invokeBestEffort('app_center_focus_main_window')
  }
}

const errorText = (error: unknown) => {
  const code = error instanceof Error ? error.message : error
  return schoolLoginReasonText(typeof code === 'string' &&
    Object.prototype.hasOwnProperty.call(REASON_TEXT, code) ? code : 'native_unavailable')
}

function present(ctx: SchoolLoginContext) {
  state.phase = 'confirm'
  if (ctx.source === 'app-center') invokeBestEffort('app_center_focus_main_window')
}

/** 所有入口先读取同一份详情，先区分新版，再考虑旧版记住授权。 */
export const openSchoolLogin = async (
  request: SchoolLoginRequestRef,
  options?: OpenSchoolLoginOptions
): Promise<void> => {
  const launchId = options?.source === 'app-center' ? mobileLaunchId(request) : ''
  if (current) {
    if (launchId && launchId !== currentContext?.launchId) {
      invokeBestEffort('app_center_complete_school_login', {
        appId: options?.appId, launchId, outcome: 'closed', focusAppWindow: false
      })
    }
    return
  }
  if (playground(currentContext) && options?.appId !== currentContext?.appId) finish(currentContext, 'error')
  if (currentContext?.launchId && launchId !== currentContext.launchId) finish(currentContext, 'error')
  release()
  resetState()
  if (!isTauriRuntime()) {
    fail(REASON_TEXT.not_in_app)
    return
  }
  const source = options?.source === 'app-center' ? 'app-center' : 'external'
  const appId = source === 'app-center' ? options?.appId?.trim() || '' : ''
  const studentId = source === 'app-center' ? options?.studentId?.trim() || '' : ''
  const ctx: SchoolLoginContext = { source, appId, studentId, launchId }
  const launched = consumeCatalogLaunch(request, appId, studentId)
  const remembered = !launchId && !!appId && !!studentId && isAppLoginRemembered(studentId, appId)
  const opened = { requestId: request.requestId, code: request.code }
  current = opened
  currentContext = ctx
  if (!remembered) state.phase = 'loading'
  try {
    const detail = await invokeNative<SchoolLoginDetailPayload>('identity_school_login_detail', { ...opened })
    if (current !== opened) return
    if (!detail?.ok) return failed(schoolLoginReasonText(detail?.reason || 'network_error'))
    state.clientName = detail.client_name?.trim() || DEFAULT_CLIENT_NAME
    state.expiresIn = Math.max(0, Number(detail.expires_in) || 0)
    if (launchId && (!detail.sdk || detail.sdk.mode !== 'app' || !appId || !studentId)) {
      return failed(REASON_TEXT.registration_mismatch)
    }
    if (detail.sdk) {
      const sdk = detail.sdk
      if (sdk.version !== 2 || !sdk.app_id || !['app', 'playground'].includes(sdk.mode) ||
          (appId && sdk.app_id !== appId) ||
          (sdk.mode === 'playground') !== (sdk.app_id === 'mini-hbut-playground')) {
        return failed(REASON_TEXT.registration_mismatch)
      }
      if (detail.expires_in === 0) return failed(REASON_TEXT.request_expired)
      state.phase = 'loading'
      const sid = useAuthStore().verifiedStudentId
      if (!sid || (studentId && sid !== studentId)) return failed(REASON_TEXT.account_changed)
      if (state.expiresIn) {
        expiry = setTimeout(() => {
          if (current === opened && state.phase !== 'approving') failed(REASON_TEXT.request_expired)
        }, state.expiresIn * 1000)
      }
      const checkHost = async () => {
        if (!launchId) return
        const active = await invokeNative<boolean>('app_center_complete_school_login', {
          appId, launchId, requestId: opened.requestId, outcome: 'check', focusAppWindow: false
        })
        if (active !== true || current !== opened) throw new ConsentError('request_not_pending')
      }
      const consent = await inspectConsent(opened, sdk, sid, launched, checkHost)
      if (current !== opened) return
      state.clientName = consent.name
      deciding = consent.decide
      if (consent.resume) return approve(true)
      state.card = consent.card
      present(ctx)
      // 昵称不阻塞授权。弱网时仍显示当前账号尾号，不显示真实姓名。
      void displayNickname(sid).then(name => {
        if (name && current === opened && state.card) state.card.identity = name + ' · ' + state.card.identity
      }).catch(() => {})
      return
    }
    const fields = detail.shared_fields || []
    state.sharedFields = fields.filter(field => Object.prototype.hasOwnProperty.call(SHARED_FIELD_LABELS, field))
    state.canRememberApp = !!appId && !!studentId && detail.legacy_remember_allowed !== false &&
      state.sharedFields.length === 4 &&
      ['student_id', 'verified_at', 'approved_at', 'device_id'].every(field => fields.includes(field))
    if (remembered && state.canRememberApp) return approve(true)
    present(ctx)
  } catch (error) {
    if (current === opened) failed(errorText(error))
  }
}

async function approve(automatic: boolean, remember = false): Promise<void> {
  const request = current
  const ctx = currentContext
  if (!request || !ctx) return
  clearTimeout(expiry)
  const decide = deciding
  if (!automatic || decide) state.phase = 'approving'
  state.autoApproved = automatic
  let result: SchoolLoginApprovalPayload | undefined
  try {
    if (decide) {
      await decide(automatic ? 'resume' : 'approve')
    } else {
      result = await invokeNative<SchoolLoginApprovalPayload>('identity_school_login_approve', { ...request })
      if (!result?.ok) {
        if (current === request) failed(schoolLoginReasonText(result?.reason || 'network_error', result?.verify?.reason))
        return
      }
    }
  } catch (error) {
    if (current === request) failed(errorText(error))
    return
  }
  if (current !== request) return
  release()
  if (ctx.source === 'app-center') {
    if (!decide && remember && state.canRememberApp) rememberAppLogin(ctx.studentId, ctx.appId, state.clientName)
    if (!decide) showToast(`已${automatic ? '自动' : '确认'}登录「${state.clientName}」`, 'success')
    resetState()
    finish(ctx, 'approved', !automatic || !!decide)
    return
  }
  state.card = null
  state.verifyStatus = result?.verify?.status || ''
  state.studentMasked = result?.student_id_masked || ''
  state.phase = 'done'
}

export const confirmSchoolLogin = async (options?: { remember?: boolean }): Promise<void> => {
  if (state.phase !== 'confirm') return
  await approve(false, options?.remember ?? state.rememberAppChecked)
}

export const denySchoolLogin = async (): Promise<void> => {
  if (state.phase !== 'confirm' || !current) return
  const request = current
  const ctx = currentContext
  const decide = deciding
  clearTimeout(expiry)
  state.phase = 'denying'
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // 先以当前账号送出拒绝，收到结果后再唤醒原页面。弱网最多等待三秒。
    const denial = decide ? decide('deny') : invokeNative('identity_school_login_deny', { ...request })
    await Promise.race([
      denial,
      new Promise<void>(resolve => { timer = setTimeout(resolve, 3000) })
    ])
  } catch {
    // 拒绝只发送一次，网络中断时由服务端过期，绝不回退到旧接口。
  } finally {
    clearTimeout(timer)
    release()
    resetState()
    if (ctx?.source !== 'app-center') state.phase = 'denied'
    finish(ctx, 'denied')
  }
}

export const closeSchoolLogin = (): void => {
  if (state.phase === 'approving' || state.phase === 'denying') return
  if (state.phase === 'confirm' && deciding) {
    void denySchoolLogin()
    return
  }
  finish(currentContext, state.phase === 'error' ? 'error' : 'closed')
  release()
  resetState()
}

export const __hasPendingCodeForTest = (): boolean => current !== null
