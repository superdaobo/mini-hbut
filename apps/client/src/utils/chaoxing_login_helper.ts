import axios from 'axios'
import { invokeNative as invoke, isTauriRuntime } from '../platform/native'
import { buildChaoxingAccountKey, saveRememberedCredential } from './credential_storage'
import { isValidStudentId as isLikelyStudentId } from './student_id.js'

export const CHAOXING_ACCOUNT_KEY = 'hbu_cx_account'
export const CHAOXING_PASSWORD_KEY = 'hbu_cx_password'
export const CHAOXING_REMEMBER_KEY = 'hbu_cx_remember'
export const CHAOXING_BOUND_SID_KEY = 'hbu_cx_bound_sid'

export interface ChaoxingCredentialSnapshot {
  account: string
  secret: string
  remember: boolean
  studentId?: string
}

export interface ResolveChaoxingStudentIdOptions {
  payload?: unknown
  accountHint?: string
  apiBase?: string
  onDebug?: (message: string) => void
}

/** 从学习通登录载荷/用户信息对象中提取合法学号（9~10 位数字）。 */
export const pickChaoxingStudentIdCandidate = (payload: unknown): string => {
  if (!payload || typeof payload !== 'object') return ''
  const rec = payload as Record<string, unknown>
  const nested = (rec.data && typeof rec.data === 'object' ? rec.data : {}) as Record<string, unknown>
  const candidates = [
    rec.student_id,
    rec.studentId,
    nested.student_id,
    nested.studentId,
    nested.xh,
    rec.xh
  ]
  for (const item of candidates) {
    const sid = String(item || '').trim()
    if (isLikelyStudentId(sid)) {
      return sid
    }
  }
  return ''
}

/** 解析学习通登录后的绑定学号：优先使用登录响应，其次按需回源，避免教务维护时重复阻塞。 */
export const resolveChaoxingStudentId = async ({
  payload = null,
  accountHint = '',
  apiBase = '/api',
  onDebug
}: ResolveChaoxingStudentIdOptions): Promise<string> => {
  const payloadSid = pickChaoxingStudentIdCandidate(payload)
  if (payloadSid) return payloadSid

  const rec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
  const bridgeReady = rec?.academic_bridge_ready !== false

  if (isTauriRuntime()) {
    if (bridgeReady) {
      try {
        const studentInfo = await invoke('fetch_student_info')
        const infoSid = pickChaoxingStudentIdCandidate(studentInfo)
        if (infoSid) return infoSid
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        onDebug?.(`学习通学号解析失败(fetch_student_info): ${msg}`)
      }
    }
  } else {
    try {
      const res = await axios.post(`${apiBase}/v2/student_info`)
      const sid = pickChaoxingStudentIdCandidate(res?.data)
      if (sid) return sid
    } catch (e: unknown) {
      const errObj = e as { response?: { data?: { error?: string } }; message?: string }
      onDebug?.(`学习通学号解析失败(v2/student_info): ${errObj?.response?.data?.error || errObj?.message || String(e)}`)
    }
  }

  const accountCandidates = [String(rec?.account || '').trim(), String(accountHint || '').trim()]
  for (const candidate of accountCandidates) {
    if (isLikelyStudentId(candidate)) {
      return candidate
    }
  }

  // 仅当登录账号与已记忆的学习通账号一致时，才复用本地记录的绑定学号，避免跨账号串号
  const currentAccount = accountCandidates.find(Boolean) || ''
  const savedCxAccount = String(localStorage.getItem(CHAOXING_ACCOUNT_KEY) || '').trim()
  const savedBoundSid = String(localStorage.getItem(CHAOXING_BOUND_SID_KEY) || '').trim()
  if (currentAccount && savedCxAccount === currentAccount && isLikelyStudentId(savedBoundSid)) {
    return savedBoundSid
  }
  return ''
}

/** 异步持久化学习通记住密码与账号绑定学号（不阻塞登录收口）。 */
export const persistChaoxingCredentials = async (snapshot: ChaoxingCredentialSnapshot): Promise<void> => {
  const account = String(snapshot.account || '').trim()
  if (!account) return
  const secret = String(snapshot.secret || '')
  const boundSid = String(snapshot.studentId || '').trim()
  if (snapshot.remember) {
    localStorage.setItem(CHAOXING_ACCOUNT_KEY, account)
    localStorage.setItem(CHAOXING_REMEMBER_KEY, 'true')
    if (boundSid) {
      localStorage.setItem(CHAOXING_BOUND_SID_KEY, boundSid)
    }
    await saveRememberedCredential(buildChaoxingAccountKey(account), secret)
    localStorage.removeItem(CHAOXING_PASSWORD_KEY)
  } else {
    localStorage.removeItem(CHAOXING_PASSWORD_KEY)
    localStorage.setItem(CHAOXING_REMEMBER_KEY, 'false')
    await saveRememberedCredential(buildChaoxingAccountKey(account), '')
  }
}
