import { invokeNative, isTauriRuntime } from '../../platform/native'
import { useAuthStore } from '../../stores/auth'
import { isTestAccountSession, isTestAccountStudentId } from '../../utils/test_account.js'

export function currentAccount() {
  if (typeof window === 'undefined' || window.top !== window || !isTauriRuntime() ||
      !(window as Window & { __HBUT_ACCOUNT_FRAME__?: string }).__HBUT_ACCOUNT_FRAME__) return ''
  const auth = useAuthStore()
  if (auth.isTeacher || isTestAccountSession() || isTestAccountStudentId(auth.studentId)) return ''
  return auth.verifiedStudentId
}

// 仅在可信主窗调用。业务错误保留 { ok: false, reason }，传输失败拒绝 Promise。
// consent 的 launch_app_id 仅允许由受控的本次目录点击流程提供，扫码和外部入口不得传。
export async function accountAction<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  const expectedAccount = currentAccount()
  if (!expectedAccount) throw new Error('account_required')
  const frame = (window as Window & { __HBUT_ACCOUNT_FRAME__?: string }).__HBUT_ACCOUNT_FRAME__
  const result = await invokeNative<T>('identity_account_action', { frame, expectedAccount, action, payload })
  if (currentAccount() !== expectedAccount) throw new Error('account_changed')
  return result
}

export async function requireSuccess(action: string, payload: Record<string, unknown>) {
  const result = await accountAction<Record<string, unknown>>(action, payload)
  if (result?.ok !== true) {
    throw new Error(typeof result?.reason === 'string' ? result.reason : 'bad_response')
  }
  return result
}

// 主动核验只由本人点击触发。使用原生教务会话，不从页面获取密码或凭据。
export async function verifyForRead() {
  const owner = currentAccount()
  if (!/^\d{10}$/.test(owner)) throw new Error('account_required')
  const result = await invokeNative<{ ok: boolean; reason?: string }>('identity_school_verify', { expectedAccount: owner })
  if (currentAccount() !== owner) throw new Error('account_changed')
  if (result?.ok !== true) throw new Error(result?.reason || 'verify_failed')
}

// 原生层拒绝可能是字符串，业务失败为 Error。界面只接受固定文案键。
export function readFailureNotice(error: unknown) {
  switch (error instanceof Error ? error.message : error) {
    case 'device_not_verified':
    case 'device_key_unavailable': return 'verifyNeeded'
    case 'campus_cookie_required':
    case 'landed_on_login_page':
    case 'no_local_login': return 'loginNeeded'
    case 'account_changed':
    case 'student_id_mismatch':
    case 'account_required': return 'sessionUnavailable'
    case 'daily_budget_exhausted': return 'verifyTomorrow'
    case 'rate_limited': return 'verifyLater'
    case 'network_error':
    case 'client_timeout': return 'connectionFailed'
    case 'invalid_device_proof':
    case 'challenge_failed':
    case 'account_unavailable': return 'verificationUnavailable'
    default: return 'readError'
  }
}
