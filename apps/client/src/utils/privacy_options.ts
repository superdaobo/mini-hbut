import { ref } from 'vue'
import { shouldApplyAppStoreRestrictions } from '../config/app_store_policy'
import { isBackgroundNetworkAllowed } from './privacy_consent'
import { isValidStudentId } from './student_id.js'
import { isTestAccountSession } from './test_account.js'

export const legacyPrivacyKeys = {
  cloudSync: 'hbu_cloud_sync_user_disabled',
  usageStats: 'hbu_usage_stats_user_disabled'
} as const
type Option = keyof typeof legacyPrivacyKeys
const options = Object.keys(legacyPrivacyKeys) as Option[]
const account = ref('')
let usageAccount = ''
const revision = { cloudSync: ref(0), usageStats: ref(0) }
const requests = { cloudSync: new Set<AbortController>(), usageStats: new Set<AbortController>() }
const listeners = { cloudSync: new Set<() => void>(), usageStats: new Set<() => void>() }
const key = (option: Option) => `hbu_privacy_v1:${option}:${account.value}`
const pauseKey = () => `hbu_privacy_v1:wechatPause:${account.value}`
const volatilePauses = new Map<string, string>()
const volatileDisabled = new Set<string>()
const pauseRevision = ref(0)

// 关闭本地传输不等于远端已暂停。分别记录不同账号的暂停意图，重开同步也不能抹掉它。
function queueWechatPause() {
  const name = pauseKey()
  const marker = String(Date.now()) + '-' + revision.cloudSync.value
  try {
    localStorage.setItem(name, marker)
    volatilePauses.delete(name)
  } catch {
    volatilePauses.set(name, marker)
  }
  pauseRevision.value++
}

export function pendingWechatPause() {
  void pauseRevision.value
  if (!isValidStudentId(account.value)) return null
  const name = pauseKey()
  try {
    const marker = volatilePauses.get(name) ?? localStorage.getItem(name)
    return marker ? { studentId: account.value, marker } : null
  } catch {
    // 无法读取本机状态时保守处理，不能声称远端已暂停。
    return { studentId: account.value, marker: volatilePauses.get(name) || 'unreadable' }
  }
}

export function acknowledgeWechatPause(sent: { studentId: string; marker: string }) {
  const current = pendingWechatPause()
  if (!current || current.studentId !== sent.studentId || current.marker !== sent.marker) return false
  try {
    localStorage.removeItem(pauseKey())
    volatilePauses.delete(pauseKey())
    pauseRevision.value++
    return true
  } catch {
    return false
  }
}

// 账号由运行时的同步 watch 提供，注销后绝不回退到记住的用户名。
export function setPrivacyAccount(studentId: unknown) {
  const sid = String(studentId ?? '').trim()
  if (account.value === sid) return
  account.value = sid
  usageAccount = sid
  options.forEach(invalidate)
}

// 切号验证中或教师会话可以单独暂停统计，不能借此改变登录身份。
export function setUsageAccount(studentId: string) {
  const sid = studentId === account.value ? studentId : ''
  if (usageAccount === sid) return
  usageAccount = sid
  invalidate('usageStats')
}

export function onPrivacyChange(option: Option, listener: () => void) {
  listeners[option].add(listener)
  return () => listeners[option].delete(listener)
}

function invalidate(option: Option) {
  revision[option].value++
  requests[option].forEach(controller => controller.abort())
  listeners[option].forEach(listener => listener())
}

if (typeof window !== 'undefined') {
  window.addEventListener?.('storage', event => {
    if (!event.key || event.key === pauseKey()) pauseRevision.value++
    for (const option of options) {
      if (!event.key || event.key === key(option) || event.key === legacyPrivacyKeys[option]) {
        invalidate(option)
      }
    }
  })
}

export function canEnablePrivacyOptions() {
  try {
    return isValidStudentId(account.value) && isBackgroundNetworkAllowed() &&
      !shouldApplyAppStoreRestrictions() && !isTestAccountSession()
  } catch {
    // 受限 WebView 可能无法读取会话标记。无法确认时禁止可选操作。
    return false
  }
}

// 未选择、旧版关闭、损坏或无法读取均不表示同意。旧标记只作缺省值，
// 重新同意不会清掉其他账号的拒绝，也不通过云设置同步到别的设备。
function readChoice(option: Option): string | null {
  void revision[option].value
  if (!isValidStudentId(account.value)) return null
  try {
    const name = key(option)
    if (volatileDisabled.has(name)) return 'off'
    const stored = localStorage.getItem(name)
    if (stored === null) return localStorage.getItem(legacyPrivacyKeys[option]) === '1' ? 'off' : null
    return /^[a-f0-9]{32}$/.test(stored) ? stored : 'off'
  } catch {
    return 'off'
  }
}

export function getPrivacyChoice(option: Option): boolean | null {
  const value = readChoice(option)
  return value === null ? null : value !== 'off'
}

export function setPrivacyChoice(option: Option, enabled: boolean) {
  if (!isValidStudentId(account.value) || (enabled && !canEnablePrivacyOptions())) return false
  if (enabled && getPrivacyChoice(option)) return true
  // 每次重新同意都换一批标识。原生待传表按账号和设备标识过滤，
  // 旧批次不再参与上传，也无需删除本地历史或把匿名记录绑定给新账号。
  const value = enabled
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
    : 'off'
  const name = key(option)
  let persisted = true
  try {
    localStorage.setItem(name, value)
  } catch (error) {
    if (enabled) throw error
    try {
      localStorage.removeItem(name)
    } catch {
      // 两次落盘都失败时仍在本进程拒绝旧同意，并通知 UI 保存失败。
      volatileDisabled.add(name)
      persisted = false
    }
  }
  if (persisted) volatileDisabled.delete(name)
  if (option === 'cloudSync' && !enabled) queueWechatPause()
  invalidate(option)
  return persisted && (getPrivacyChoice(option) === true) === enabled
}

export function capturePrivacySession(option: Option, studentId = account.value) {
  const version = revision[option].value
  const id = readChoice(option)
  if (option === 'usageStats' && usageAccount !== studentId) return null
  if (!id || id === 'off' || studentId !== account.value || !canEnablePrivacyOptions()) return null
  return {
    option, id, studentId, version,
    isCurrent: () => version === revision[option].value && studentId === account.value &&
      id === readChoice(option) && canEnablePrivacyOptions()
  }
}
export type PrivacySession = NonNullable<ReturnType<typeof capturePrivacySession>>

// 统一约束挑战、业务请求和重试。即使底层不支持取消，也不能消费迟到结果。
export async function fetchPrivateText(
  session: PrivacySession, url: string, init: RequestInit, timeoutMs: number
) {
  if (!session.isCurrent()) throw new Error('隐私选择或账号已变更')
  const controller = typeof AbortController === 'undefined' ? null : new AbortController()
  if (controller) requests[session.option].add(controller)
  const timer = window.setTimeout(() => controller?.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...init, signal: controller?.signal })
    const text = await response.text()
    if (!session.isCurrent()) throw new Error('隐私选择或账号已变更')
    return { response, text }
  } finally {
    window.clearTimeout(timer)
    if (controller) requests[session.option].delete(controller)
  }
}

// 仅供独立微信授权流程消费。授权须由服务端校验并绑定本次同意，重开不得沿用旧授权。
export function getWechatSyncPolicy(grant?: { studentId: string; consentId: string; granted: boolean }) {
  const session = capturePrivacySession('cloudSync')
  return {
    cloudSyncEnabled: !!session,
    consentId: session?.id ?? null,
    wechatReadAllowed: !!session && !pendingWechatPause() && grant?.granted === true &&
      grant.studentId === session.studentId && grant.consentId === session.id
  }
}
