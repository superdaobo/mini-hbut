import { getCurrentNativeWindow } from '../../platform/native'
import { useAuthStore } from '../../stores/auth'
import type { SchoolLoginRequestRef } from './schoolLoginStore'

export interface SdkMarker {
  version: 2
  app_id: string
  mode: 'app' | 'playground'
}

interface Scope {
  scope: string
  fields: string[]
  purpose: string
}

interface Inspection {
  app_id: string
  mode: SdkMarker['mode']
  name: string
  operator: string
  icon_url: string
  scopes: Scope[]
  required_scopes: string[]
  can_resume: boolean
  revision: number
}

export interface ConsentCard {
  operator: string
  icon: string
  identity: string
  game: boolean
  incremental: boolean
  scopes: Scope[]
}

export type Decision = 'resume' | 'approve' | 'deny'

export class ConsentError extends Error {}

const publicText = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= 512 &&
  !/[\u202a-\u202e\u2066-\u2069]/u.test(value)

function iconUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* 图标缺失时使用应用首字 */ }
  return ''
}

function validate(result: Inspection, sdk: SdkMarker) {
  const scopes = result.scopes
  if (result.app_id !== sdk.app_id || result.mode !== sdk.mode ||
      !publicText(result.name) || !publicText(result.operator) ||
      !Number.isSafeInteger(result.revision) || result.revision < 0 ||
      typeof result.can_resume !== 'boolean' ||
      !Array.isArray(scopes) || !scopes.length || scopes.length > 32 ||
      !scopes.every(item => item && publicText(item.scope) && publicText(item.purpose) &&
        Array.isArray(item.fields) && item.fields.length && item.fields.every(publicText)) ||
      new Set(scopes.map(item => item.scope)).size !== scopes.length ||
      !Array.isArray(result.required_scopes) ||
      !result.required_scopes.every(key => scopes.some(item => item.scope === key))) {
    throw new ConsentError('bad_response')
  }
}

// 本机账号变更、离线缓存身份、子窗口和嵌套页面均不能代为签署。
function checkIdentity(studentId: string) {
  const auth = useAuthStore()
  if (!studentId || auth.verifiedStudentId !== studentId || auth.isTeacher) {
    throw new ConsentError('account_changed')
  }
}

const loadAccount = () => import('../account/accountApi')
let account: ReturnType<typeof loadAccount> | undefined

async function signed<T>(studentId: string, action: string, payload: Record<string, unknown>) {
  if (typeof window === 'undefined' || window.top !== window.self ||
      (await getCurrentNativeWindow())?.label !== 'main') throw new ConsentError('not_in_app')
  const { accountAction } = await (account ??= loadAccount().catch(error => {
    account = undefined
    throw error
  }))
  checkIdentity(studentId)
  // 超时只结束本地等待。决定可能已经送达，绝不补发或改走旧协议。
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      accountAction<T & { ok: boolean; reason?: string; detail?: string }>(action, payload),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ConsentError(
          action === 'consent/decide' ? 'decision_timeout' : 'client_timeout'
        )), 20_000)
      })
    ])
    checkIdentity(studentId)
    if (result?.ok !== true) {
      const reason = result?.reason || result?.detail
      throw new ConsentError(typeof reason === 'string' ? reason : 'bad_response')
    }
    return result
  } finally {
    clearTimeout(timer)
  }
}

export async function inspectConsent(
  request: SchoolLoginRequestRef, sdk: SdkMarker, studentId: string, launched: boolean,
  checkHost: () => Promise<void>
) {
  const payload = {
    request_id: request.requestId, code: request.code,
    ...(launched ? { launch_app_id: sdk.app_id } : {})
  }
  await checkHost()
  const result = await signed<Inspection>(studentId, 'consent/inspect', payload)
  validate(result, sdk)
  const required = result.required_scopes
  const resume = launched && result.can_resume && required.length === 0
  const pending = required.length
    ? result.scopes.filter(scope => required.includes(scope.scope))
    : result.scopes
  const card: ConsentCard = {
    operator: result.operator,
    icon: iconUrl(result.icon_url),
    identity: '当前账号 · 尾号 ' + (studentId.length > 4 ? studentId.slice(-4) : '****'),
    game: result.mode === 'playground',
    incremental: pending.length < result.scopes.length,
    scopes: pending
  }
  const decide = async (decision: Decision) => {
    if (decision === 'resume' && !resume) throw new ConsentError('bad_response')
    if (decision !== 'deny') await checkHost()
    const response = await signed<{ status: string }>(studentId, 'consent/decide', {
      ...payload, revision: result.revision, decision
    })
    if (response.status !== (decision === 'deny' ? 'denied' : 'approved')) {
      throw new ConsentError('request_not_pending')
    }
  }
  return { name: result.name, resume, card, decide }
}

export async function displayNickname(studentId: string): Promise<string> {
  const result = await signed<{ profile?: { nickname?: string }; nickname?: string }>(
    studentId, 'profile/get', {}
  )
  const nickname = result.profile?.nickname ?? result.nickname
  return publicText(nickname) ? nickname : ''
}
