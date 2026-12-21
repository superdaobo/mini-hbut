import axios from 'axios'
import { invokeNative as invoke, isNativeHostRuntime } from '../platform/native'
import { buildChaoxingAccountKey, saveRememberedCredential } from './credential_storage'
import { retireWebCopy } from './nativeCredential'
import { isValidStudentId as isLikelyStudentId } from './student_id.js'

export const CHAOXING_ACCOUNT_KEY = 'hbu_cx_account'
export const CHAOXING_PASSWORD_KEY = 'hbu_cx_password'
export const CHAOXING_REMEMBER_KEY = 'hbu_cx_remember'
export const CHAOXING_BOUND_SID_KEY = 'hbu_cx_bound_sid'
export const CHAOXING_BOUND_SID_PREFIX = 'hbu_cx_bound_sid:'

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

/** 构造按学习通账号隔离的绑定学号存储键，防止多账号切换/扫码导致错配。 */
export const buildChaoxingBoundSidKey = (account: string): string =>
  `${CHAOXING_BOUND_SID_PREFIX}${String(account || '').trim()}`

/** 按学习通账号读取绑定学号（优先按账号键读取；仅当账号与已记住学习通账号一致时兼容旧全局键）。 */
export const readChaoxingBoundSid = (account: string): string => {
  const normalizedAccount = String(account || '').trim()
  if (!normalizedAccount) return ''
  const scoped = String(localStorage.getItem(buildChaoxingBoundSidKey(normalizedAccount)) || '').trim()
  if (isLikelyStudentId(scoped)) return scoped
  const rememberedAccount = String(localStorage.getItem(CHAOXING_ACCOUNT_KEY) || '').trim()
  if (rememberedAccount === normalizedAccount) {
    const legacy = String(localStorage.getItem(CHAOXING_BOUND_SID_KEY) || '').trim()
    if (isLikelyStudentId(legacy)) return legacy
  }
  return ''
}

/** 按学习通账号原子写入绑定学号，避免扫码或临时登录覆写其他已记住账号的绑定关系。 */
export const writeChaoxingBoundSid = (account: string, studentId: string): void => {
  const normalizedAccount = String(account || '').trim()
  const sid = String(studentId || '').trim()
  if (!normalizedAccount || !isLikelyStudentId(sid)) return
  localStorage.setItem(buildChaoxingBoundSidKey(normalizedAccount), sid)
  const rememberedAccount = String(localStorage.getItem(CHAOXING_ACCOUNT_KEY) || '').trim()
  if (rememberedAccount === normalizedAccount) {
    localStorage.setItem(CHAOXING_BOUND_SID_KEY, sid)
  }
}

/**
 * 判定本地学习通凭据是否允许为目标学号执行自动重登（严格 fail-closed 防串号）：
 * - 无明确目标学号时允许；
 * - 凭据账号本身即目标学号时允许；
 * - 凭据账号为手机号等非学号时，必须命中该账号自身绑定的学号 === targetSid 才允许。
 */
export const canAutoReloginChaoxingForTarget = (account: string, targetSid: string): boolean => {
  const target = String(targetSid || '').trim()
  if (!target) return true
  const storedAccount = String(account || '').trim()
  if (!storedAccount) return false
  if (storedAccount === target) return true
  const boundSid = readChaoxingBoundSid(storedAccount)
  return boundSid !== '' && boundSid === target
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

  if (isNativeHostRuntime()) {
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

  // 仅读取当前账号自身绑定的学号，避免跨账号串号
  const currentAccount = accountCandidates.find(Boolean) || ''
  return currentAccount ? readChaoxingBoundSid(currentAccount) : ''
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
      writeChaoxingBoundSid(account, boundSid)
    }
    // 登录中切页再切回复用结果时，重挂载组件里的密码输入可能为空；
    // 此时不得以空串覆写密钥环中已保存的学习通密码。
    if (secret && await saveRememberedCredential(buildChaoxingAccountKey(account), secret)) {
      retireWebCopy(CHAOXING_PASSWORD_KEY)
    }
  } else {
    localStorage.removeItem(CHAOXING_PASSWORD_KEY)
    localStorage.setItem(CHAOXING_REMEMBER_KEY, 'false')
    await saveRememberedCredential(buildChaoxingAccountKey(account), '')
  }
}
