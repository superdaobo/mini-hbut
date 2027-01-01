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
