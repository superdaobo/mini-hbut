// src/features/school_login/schoolLoginStore.ts
//
// goal-20：「用 Mini-HBUT 登录」（新认证测试应用）的前端状态机。
// 协议见 student-auth docs/school-login-contract.md；签名、学号核验、cookie 全在 Rust 命令里完成：
//   identity_school_login_detail  → 读来源 / 要共享的字段
//   identity_school_login_approve → 先学号核验（复用或带 cookie）再设备签名批准
//   identity_school_login_deny    → 拒绝
//
// 安全约定：
//   - requestId / code 只放在本模块内存里，关闭即清空；不写存储、不打印、不进 URL；
//   - 前端只展示 Rust 返回的公开字段（掩码学号、核验状态、原因码），原因码一律转成固定文案。

import { reactive, readonly } from 'vue'

import { invokeNative, isTauriRuntime } from '../../platform/native'
import { parseMiniHbutDeepLink } from '../../platform/deep_link'
import { showToast } from '../../utils/toast'
import { isAppLoginRemembered, rememberAppLogin } from '../appCenter/rememberedApps'

export type SchoolLoginPhase = 'idle' | 'loading' | 'confirm' | 'approving' | 'done' | 'denied' | 'error'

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
  invalid_link: '这不是有效的 Mini-HBUT 登录二维码',
  request_not_found: '登录请求已失效（可能已过期或服务重启过），请在网页上重新发起',
  request_expired: '二维码已过期，请在网页上重新发起',
  request_not_pending: '这次登录已经处理过了',
  code_invalid: '二维码无效，请在网页上重新发起',
  device_not_verified: '这台设备还没有通过学号核验，请稍后重试',
  rate_limited: '操作太频繁，请稍后再试',
  too_many_pending: '服务繁忙，请稍后再试',
  store_unavailable: '服务暂时不可用，请稍后再试',
  network_error: '网络错误，请检查网络后重试',
  bad_response: '服务返回异常，请稍后再试',
  client_timeout: '请求超时，请稍后再试',
  unsupported_platform: '当前平台暂不支持（安卓版后续支持）',
  no_local_login: '请先登录 Mini-HBUT 再确认',
  device_key_unavailable: '本机安全存储不可用，无法签名',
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
  return (reason && REASON_TEXT[reason]) || '登录没有完成，请稍后再试'
}

/** 把扫码 / 粘贴得到的文本解析成登录请求；不是 school-login 链接时返回 null */
export const parseSchoolLoginText = (raw: string): SchoolLoginRequestRef | null => {
  const result = parseMiniHbutDeepLink(String(raw || '').trim())
  if (!result.ok || result.link.kind !== 'school-login') return null
  return { requestId: result.link.requestId, code: result.link.code }
}

const state = reactive<SchoolLoginState>({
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
  source: SchoolLoginSource
  appId: string
  studentId: string
}

/** 只在模块闭包里保存，不进响应式状态（避免被 devtools / 序列化带出） */
let current: SchoolLoginRequestRef | null = null
let currentContext: SchoolLoginContext | null = null
let silentInFlightRequestId: string | null = null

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
  state.phase = 'error'
  state.errorText = text
}

/** 更新确认框里的「记住此应用」勾选态（仅应用中心来源可用） */
export const setRememberAppChecked = (checked: boolean): void => {
  if (!state.canRememberApp) return
  state.rememberAppChecked = Boolean(checked)
}

/**
 * 收到登录请求（深链 / 扫码 / 粘贴 / 应用中心独立窗口）：读取请求信息并按来源走静默或确认弹窗流程。
 * 正在批准、静默授权进行中，或同一 requestId 已在处理中时忽略重复投递。
 *
 * 安全红线：
 * - 外部来源（source !== 'app-center'）永远停留在 confirm 态等待用户手动确认，绝不自动同意（防钓鱼）；
 * - 仅当 source === 'app-center' 且该 (studentId, appId) 已被明确记住时，后台静默核验批准且不抢主窗焦点。
 */
export const openSchoolLogin = async (
  request: SchoolLoginRequestRef,
  options?: OpenSchoolLoginOptions
): Promise<void> => {
  if (
    state.phase === 'approving' ||
    silentInFlightRequestId !== null ||
    current?.requestId === request.requestId
  ) {
    return
  }

  const source: SchoolLoginSource = options?.source === 'app-center' ? 'app-center' : 'external'
  const appId = String(options?.appId || '').trim()
  const studentId = String(options?.studentId || '').trim()

  // 仅应用中心来源且具备明确学号与应用 ID 时启用「记住此应用」逻辑
  const eligibleForRemember =
    source === 'app-center' && appId !== '' && studentId !== ''

  // #1410：已记住的应用中心应用后台静默完成，state.phase 保持 idle，不弹确认框、不抢主窗焦点
  if (eligibleForRemember && isAppLoginRemembered(studentId, appId)) {
    resetState()
    if (!isTauriRuntime()) {
      fail(REASON_TEXT.not_in_app)
      return
    }
    silentInFlightRequestId = request.requestId
    let detail: SchoolLoginDetailPayload | null = null
    try {
      detail = await invokeNative<SchoolLoginDetailPayload>('identity_school_login_detail', {
        requestId: request.requestId,
        code: request.code
      })
    } catch {
      detail = null
    }
    if (!detail || !detail.ok) {
      silentInFlightRequestId = null
      invokeBestEffort('app_center_focus_main_window')
      fail(schoolLoginReasonText(detail?.reason || 'network_error'))
      return
    }

    // SDK contracts expose app_open_id, not raw legacy identity. Even a previously
    // remembered app ID must display a fresh explicit confirmation.
    if ((detail.shared_fields || []).includes('app_open_id')) {
      silentInFlightRequestId = null
      current = { requestId: request.requestId, code: request.code }
      currentContext = { source, appId, studentId }
      state.clientName = (detail.client_name || '').trim() || DEFAULT_CLIENT_NAME
      state.sharedFields = (detail.shared_fields || []).filter((field) => field in SHARED_FIELD_LABELS)
      state.expiresIn = Math.max(0, Number(detail.expires_in) || 0)
      state.canRememberApp = false
      state.phase = 'confirm'
      invokeBestEffort('app_center_focus_main_window')
      return
    }
    const clientName = (detail.client_name || '').trim() || DEFAULT_CLIENT_NAME
    let approval: SchoolLoginApprovalPayload | null = null
    try {
      approval = await invokeNative<SchoolLoginApprovalPayload>('identity_school_login_approve', {
        requestId: request.requestId,
        code: request.code
      })
    } catch {
      approval = null
    }
    silentInFlightRequestId = null
    if (!approval || !approval.ok) {
      invokeBestEffort('app_center_focus_main_window')
      fail(schoolLoginReasonText(approval?.reason || 'network_error', approval?.verify?.reason))
      return
    }

    showToast(`已自动登录「${clientName}」`, 'success')
    invokeBestEffort('app_center_complete_school_login', {
      appId,
      focusAppWindow: false
    })
    return
  }

  resetState()
  current = { requestId: request.requestId, code: request.code }
  currentContext = { source, appId, studentId }
  state.phase = 'loading'
  if (!isTauriRuntime()) {
    current = null
    currentContext = null
    fail(REASON_TEXT.not_in_app)
    return
  }
  const opened = current
  const openedContext = currentContext
  let detail: SchoolLoginDetailPayload | null = null
  try {
    const detailTask = invokeNative<SchoolLoginDetailPayload>('identity_school_login_detail', {
      requestId: opened.requestId,
      code: opened.code
    })
    if (openedContext.source === 'app-center') {
      invokeBestEffort('app_center_focus_main_window')
    }
    detail = await detailTask
  } catch {
    detail = null
  }
  if (current !== opened) return // 期间被关闭或换成了别的请求
  if (!detail || !detail.ok) {
    current = null
    currentContext = null
    fail(schoolLoginReasonText(detail?.reason || 'network_error'))
    if (openedContext.appId === 'mini-hbut-playground') {
      invokeBestEffort('mini_app_school_login_feedback', { outcome: 'error' })
    }
    return
  }
  state.clientName = (detail.client_name || '').trim() || DEFAULT_CLIENT_NAME
  state.sharedFields = (detail.shared_fields || []).filter((field) => field in SHARED_FIELD_LABELS)
  state.expiresIn = Math.max(0, Number(detail.expires_in) || 0)
  state.canRememberApp = eligibleForRemember && !(detail.shared_fields || []).includes('app_open_id')
  state.rememberAppChecked = false
  state.autoApproved = false
  state.phase = 'confirm'
}

/** 用户点「确认登录」：Rust 侧先学号核验再签名批准 */
export const confirmSchoolLogin = async (options?: { remember?: boolean }): Promise<void> => {
  if (state.phase !== 'confirm' || !current) return
  const approving = current
  const ctx = currentContext
  const clientName = state.clientName || DEFAULT_CLIENT_NAME
  const shouldRemember = state.canRememberApp && Boolean(options?.remember ?? state.rememberAppChecked)
  state.phase = 'approving'
  let result: SchoolLoginApprovalPayload | null = null
  try {
    result = await invokeNative<SchoolLoginApprovalPayload>('identity_school_login_approve', {
      requestId: approving.requestId,
      code: approving.code
    })
  } catch {
    result = null
  }
  if (current !== approving) return
  current = null // 批准请求已发出：code 不再需要
  currentContext = null
  if (!result || !result.ok) {
    fail(schoolLoginReasonText(result?.reason || 'network_error', result?.verify?.reason))
    return
  }
  // 只有批准成功后且确属应用中心来源，才写入「记住此应用」偏好
  if (
    shouldRemember &&
    ctx?.source === 'app-center' &&
    ctx.appId !== '' &&
    ctx.studentId !== ''
  ) {
    rememberAppLogin(ctx.studentId, ctx.appId, clientName)
  }
  if (ctx?.source === 'app-center') {
    showToast(`已确认登录「${clientName}」`, 'success')
    resetState()
    if (ctx.appId === 'mini-hbut-playground') {
      // 湖工游乐场原生容器：只通知容器立即轮询并回跳 /auth/callback，
      // 不调用 app_center_complete_school_login，避免聚焦不存在的桌面应用窗口或干扰主窗。
      invokeBestEffort('mini_app_school_login_feedback', { outcome: 'approved' })
    } else if (ctx.appId !== '') {
      invokeBestEffort('app_center_complete_school_login', {
        appId: ctx.appId,
        focusAppWindow: true
      })
    }
    return
  }
  state.verifyStatus = result.verify?.status || ''
  state.studentMasked = result.student_id_masked || ''
  state.phase = 'done'
}

/** 用户点「拒绝」：尽力通知服务端（失败也照样关闭本地确认） */
export const denySchoolLogin = async (): Promise<void> => {
  if (state.phase !== 'confirm' || !current) return
  const denying = current
  const denyContext = currentContext
  current = null
  currentContext = null
  state.phase = 'denied'
  if (denyContext?.appId === 'mini-hbut-playground') {
    invokeBestEffort('mini_app_school_login_feedback', { outcome: 'denied' })
  }
  try {
    await invokeNative('identity_school_login_deny', { requestId: denying.requestId, code: denying.code })
  } catch {
    // 拒绝是尽力而为：服务端 5 分钟后也会自然过期
  }
}

/** 关闭弹窗：清空内存里的 requestId / code */
export const closeSchoolLogin = (): void => {
  if (state.phase === 'approving') return
  const closingAppId = currentContext?.appId || ''
  const shouldNotifyPlayground = closingAppId === 'mini-hbut-playground'
  current = null
  currentContext = null
  resetState()
  if (shouldNotifyPlayground) {
    invokeBestEffort('mini_app_school_login_feedback', { outcome: 'closed' })
  }
}

/** 仅供单测：当前是否还持有 code（验证关闭即清空） */
export const __hasPendingCodeForTest = (): boolean =>
  current !== null || silentInFlightRequestId !== null
