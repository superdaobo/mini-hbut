import { invokeNative, isTauriRuntime } from '../platform/native'
import { getCloudSyncRuntimeConfig } from './cloud_sync'
import { pushDebugLog } from './debug_logger'
import {
  clearWebUsagePendingQueues,
  getWebUsagePendingQueues
} from './usage_tracker'
import { isBackgroundNetworkAllowed } from './privacy_consent'
import { isValidStudentId } from './student_id.js'
import { capturePrivacySession, fetchPrivateText, onPrivacyChange } from './privacy_options'

const USAGE_UPLOAD_LAST_SUCCESS_PREFIX = 'hbu_usage_upload_last_success:'
const DEFAULT_TIMEOUT_MS = 12000
const DEFAULT_UPLOAD_COOLDOWN_MS = 15 * 60 * 1000
const BATCH_LIMIT = 200

// ── 失败退避与降噪（#933）───────────────────────────────────────
// 服务端 401/500 期间，此前每次页面切换都会全量重试 200 条事件并全部失败、
// 刷同级别 warn 日志。现在：连续失败按指数退避暂停自动上传，日志按计数聚合。
const USAGE_UPLOAD_BACKOFF_BASE_MS = 30 * 1000
const USAGE_UPLOAD_BACKOFF_MAX_MS = 15 * 60 * 1000
const USAGE_UPLOAD_FAILURE_LOG_INTERVAL = 10

const uploadFailureState = {
  consecutiveFailures: 0,
  totalFailures: 0,
  suppressedLogCount: 0,
  lastError: '',
  lastErrorKind: '',
  lastErrorAt: 0,
  backoffUntil: 0,
  lastSuccessAt: 0
}

/**
 * usage 上传诊断快照。
 * 供调试状态接口（/debug/state）与失败日志 details 读取：
 * 失败计数、最近错误、退避剩余时间均可观测。
 */
export const getUsageUploadDiagnostics = () => ({
  consecutiveFailures: uploadFailureState.consecutiveFailures,
  totalFailures: uploadFailureState.totalFailures,
  suppressedLogCount: uploadFailureState.suppressedLogCount,
  lastError: uploadFailureState.lastError,
  lastErrorKind: uploadFailureState.lastErrorKind,
  lastErrorAt: uploadFailureState.lastErrorAt,
  backoffUntil: uploadFailureState.backoffUntil,
  backoffRemainingMs: Math.max(0, uploadFailureState.backoffUntil - Date.now()),
  lastSuccessAt: uploadFailureState.lastSuccessAt
})

// 从错误消息归类失败级别（http_401 / http_500 / timeout / network），用于聚合降噪。
const classifyUsageUploadErrorKind = (error) => {
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'timeout'
  const message = String(error?.message || error || '')
  const status = message.match(/\((\d{3})\)/)?.[1]
  if (status) return `http_${status}`
  if (/abort|timeout/i.test(message)) return 'timeout'
  return 'network'
}

const nextUploadBackoffMs = (consecutiveFailures) =>
  Math.min(
    USAGE_UPLOAD_BACKOFF_BASE_MS * 2 ** Math.max(0, consecutiveFailures - 1),
    USAGE_UPLOAD_BACKOFF_MAX_MS
  )

const recordUploadFailure = (error, studentId) => {
  const state = uploadFailureState
  const kind = classifyUsageUploadErrorKind(error)
  const backoffMs = nextUploadBackoffMs(state.consecutiveFailures + 1)
  state.consecutiveFailures += 1
  state.totalFailures += 1
  state.lastError = String(error?.message || error || 'usage 上传失败')
  state.lastErrorKind = kind
  state.lastErrorAt = Date.now()
  state.backoffUntil = state.lastErrorAt + backoffMs

  // 失败降噪：连续失败只在首次与每第 N 次输出同级别日志，其余聚合计数（#933）
  const shouldLog =
    state.consecutiveFailures === 1 ||
    state.consecutiveFailures % USAGE_UPLOAD_FAILURE_LOG_INTERVAL === 0
  if (!shouldLog) {
    state.suppressedLogCount += 1
    return
  }
  pushDebugLog(
    'UsageStats',
    `上传失败 student=${studentId} 连续第 ${state.consecutiveFailures} 次 kind=${kind} 退避 ${Math.round(backoffMs / 1000)}s`,
    'warn',
    { error: state.lastError, diagnostics: getUsageUploadDiagnostics() }
  )
  state.suppressedLogCount = 0
}

const resetUploadFailureState = () => {
  uploadFailureState.consecutiveFailures = 0
  uploadFailureState.suppressedLogCount = 0
  uploadFailureState.lastError = ''
  uploadFailureState.lastErrorKind = ''
  uploadFailureState.lastErrorAt = 0
  uploadFailureState.backoffUntil = 0
  uploadFailureState.lastSuccessAt = Date.now()
}

let uploadTimer = null
let schedulerStudentId = null
let uploadInFlight = null

const toSafeText = (value) => String(value || '').trim()

const safeParseJson = (raw, fallback = null) => {
  if (!raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

const normalizeUsageStatsEndpoint = (value) => {
  const text = toSafeText(value)
  if (!text) return ''
  const withProtocol = /^https?:\/\//i.test(text) ? text : `https://${text}`
  const normalized = withProtocol.replace(/\/+$/, '')
  if (/\/api\/usage-stats$/i.test(normalized)) return normalized
  if (/\/api\/cloud-sync$/i.test(normalized)) {
    return normalized.replace(/\/api\/cloud-sync$/i, '/api/usage-stats')
  }
  return `${normalized}/api/usage-stats`
}

export const getUsageStatsRuntimeConfig = () => {
  const cloudCfg = getCloudSyncRuntimeConfig()
  const endpoint = normalizeUsageStatsEndpoint(cloudCfg.proxyEndpoint || cloudCfg.endpoint)
  return {
    enabled: Boolean(endpoint) && (cloudCfg.serviceEnabled ?? cloudCfg.enabled) &&
      !!capturePrivacySession('usageStats'),
    endpoint,
    secretRef: toSafeText(cloudCfg.secretRef) || 'kv1-main',
    timeoutMs: Math.max(3000, Number(cloudCfg.timeoutMs || DEFAULT_TIMEOUT_MS))
  }
}

const getLastUploadTs = (studentId) => {
  const sid = toSafeText(studentId)
  if (!sid) return 0
  return Number(localStorage.getItem(`${USAGE_UPLOAD_LAST_SUCCESS_PREFIX}${sid}`) || 0) || 0
}

const setLastUploadTs = (studentId, ts = Date.now()) => {
  const sid = toSafeText(studentId)
  if (!sid) return
  localStorage.setItem(`${USAGE_UPLOAD_LAST_SUCCESS_PREFIX}${sid}`, String(ts))
}

const requestUsageStats = async (path, { method = 'GET', body, config, session }) => {
  const endpoint = toSafeText(config?.endpoint).replace(/\/+$/, '')
  if (!endpoint) throw new Error('usage-stats 服务地址未配置')
  const send = async (route, init) => {
    const { response, text } = await fetchPrivateText(session, endpoint + route, init, config.timeoutMs)
    const parsed = safeParseJson(text, null)
    if (!response.ok) {
      const detail = toSafeText(parsed?.error)
      throw new Error(`usage-stats 请求失败 (${response.status})${detail ? ': ' + detail : ''}`)
    }
    return parsed
  }
  // 挑战一次一取，领取和使用前分别校验同一份同意记录。
  const query = new URLSearchParams({ secret_ref: config.secretRef }).toString()
  const ping = await send(`/ping?${query}`, { method: 'GET', headers: { Accept: 'application/json' } })
  const token = toSafeText(ping?.challenge)
  if (!token) throw new Error('usage-stats 鉴权挑战获取失败')
  const headers = { Accept: 'application/json', 'x-usage-stats-challenge': token }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return send(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

const belongsTo = (session, item) =>
  item?.student_id === session.studentId && item?.device_id === session.id

const collectPendingBatch = async (session) => {
  const batch = isTauriRuntime()
    ? await invokeNative('usage_stats_list_pending_upload', {
        studentId: session.studentId, deviceId: session.id, limit: BATCH_LIMIT
      })
    : getWebUsagePendingQueues()
  // 先过滤再截断，避免其他账号的旧记录占满当前批次。
  const select = items => Array.isArray(items)
    ? items.filter(item => belongsTo(session, item)).slice(0, BATCH_LIMIT) : []
  const profile = batch?.device_profile ?? batch?.deviceProfile
  return {
    events: select(batch?.events),
    sessions: select(batch?.sessions),
    device_profile: belongsTo(session, profile) ? profile : null
  }
}

const markBatchUploaded = async (session, eventIds, sessionIds) => {
  const uploadedAt = Date.now()
  if (isTauriRuntime()) {
    await invokeNative('usage_stats_mark_uploaded', {
      eventIds,
      sessionIds,
      uploadedAt
    })
    return
  }
  clearWebUsagePendingQueues({ eventIds, sessionIds, studentId: session.studentId, deviceId: session.id })
}

export const runUsageStatsUpload = async ({
  studentId,
  reason = 'manual',
  force = false
} = {}) => {
  // 首启隐私协议未同意前：严禁发起统计上报或生成设备标识（#1498）
  if (!isBackgroundNetworkAllowed()) {
    return { success: false, error: '隐私协议未同意，已阻断 usage 上传' }
  }
  const sid = toSafeText(studentId)
  if (!isValidStudentId(sid)) {
    return { success: false, error: '学号无效，跳过 usage 上传' }
  }
  const session = capturePrivacySession('usageStats', sid)
  if (!session) return { success: false, error: '使用统计未开启' }
  const cfg = getUsageStatsRuntimeConfig()
  if (!cfg.enabled) {
    return { success: false, error: 'usage-stats 未启用' }
  }
  if (!force) {
    const lastTs = getLastUploadTs(sid)
    const remain = DEFAULT_UPLOAD_COOLDOWN_MS - (Date.now() - lastTs)
    if (lastTs > 0 && remain > 0) {
      return { success: false, cooldown: true, remainingMs: remain, error: 'usage 上传冷却中' }
    }
    // 连续失败退避：服务端 401/500 期间不再每次页面切换都全量重试（#933）
    const backoffRemain = uploadFailureState.backoffUntil - Date.now()
    if (backoffRemain > 0) {
      return {
        success: false,
        backoff: true,
        remainingMs: backoffRemain,
        error: 'usage 上传退避中（此前连续失败）'
      }
    }
  }

  const deviceId = session.id
  const batch = await collectPendingBatch(session)
  if (!session.isCurrent()) return { success: false }
  const { events, sessions } = batch
  if (!events.length && !sessions.length && !batch?.device_profile) {
    return { success: true, skipped: true, accepted: 0 }
  }

  pushDebugLog('UsageStats', `开始上传 student=${sid} reason=${reason} events=${events.length}`, 'info')
  try {
    const response = await requestUsageStats('/upload', {
      session,
      method: 'POST',
      config: cfg,
      body: {
        student_id: sid,
        device_id: deviceId,
        secret_ref: cfg.secretRef,
        client_time: Date.now(),
        events,
        sessions,
        device_profile: batch?.device_profile || null
      }
    })
    const acceptedEventIds = events.map((item) => toSafeText(item?.event_id)).filter(Boolean)
    const acceptedSessionIds = sessions.map((item) => toSafeText(item?.session_id)).filter(Boolean)
    if (!session.isCurrent()) return { success: false }
    await markBatchUploaded(session, acceptedEventIds, acceptedSessionIds)
    if (!session.isCurrent()) return { success: false }
    setLastUploadTs(sid)
    resetUploadFailureState()
    pushDebugLog('UsageStats', `上传成功 student=${sid} accepted=${response?.accepted ?? acceptedEventIds.length}`, 'info')
    return { success: true, response }
  } catch (error) {
    if (!session.isCurrent()) return { success: false }
    recordUploadFailure(error, sid)
    return { success: false, error: String(error?.message || error || 'usage 上传失败') }
  }
}

export const sendUsageHeartbeat = async ({
  studentId,
  event,
  deviceProfile = null
} = {}) => {
  if (!isBackgroundNetworkAllowed()) {
    return { success: false, error: '隐私协议未同意，已阻断 usage heartbeat' }
  }
  const sid = toSafeText(studentId)
  if (!isValidStudentId(sid) || !event || typeof event !== 'object') {
    return { success: false, error: 'usage heartbeat 参数无效' }
  }
  const session = capturePrivacySession('usageStats', sid)
  if (!session || !belongsTo(session, event) || (deviceProfile && !belongsTo(session, deviceProfile))) {
    return { success: false, error: '使用统计已关闭或会话已变更' }
  }
  const cfg = getUsageStatsRuntimeConfig()
  if (!cfg.enabled) return { success: false, error: 'usage-stats 未启用' }
  try {
    const response = await requestUsageStats('/heartbeat', {
      session,
      method: 'POST',
      config: cfg,
      body: {
        student_id: sid,
        device_id: session.id,
        secret_ref: cfg.secretRef,
        client_time: Date.now(),
        event,
        device_profile: deviceProfile
      }
    })
    return { success: true, response }
  } catch (error) {
    if (!session.isCurrent()) return { success: false }
    pushDebugLog('UsageStats', `heartbeat 失败 student=${sid}`, 'warn', error)
    return { success: false, error: String(error?.message || error || 'usage heartbeat 失败') }
  }
}

export const fetchRemotePersonalUsageSummary = async (studentId) => {
  const sid = toSafeText(studentId)
  const session = capturePrivacySession('usageStats', sid)
  if (!session) return null
  const cfg = getUsageStatsRuntimeConfig()
  if (!cfg.enabled) return null
  try {
    const query = new URLSearchParams({ student_id: sid, secret_ref: cfg.secretRef }).toString()
    const summary = await requestUsageStats(`/personal?${query}`, { method: 'GET', config: cfg, session })
    return session.isCurrent() ? summary : null
  } catch {
    return null
  }
}

export const scheduleUsageUpload = ({ studentId, reason = 'scheduled', force = false } = {}) => {
  if (!isBackgroundNetworkAllowed()) return
  const sid = toSafeText(studentId)
  if (!isValidStudentId(sid)) return
  if (uploadInFlight || !capturePrivacySession('usageStats', sid)) return
  const task = runUsageStatsUpload({ studentId: sid, reason, force })
    .catch(() => ({ success: false }))
    .finally(() => {
      if (uploadInFlight === task) uploadInFlight = null
    })
  uploadInFlight = task
}

const refreshScheduler = () => {
  if (uploadTimer !== null) window.clearInterval(uploadTimer)
  uploadTimer = null
  if (!schedulerStudentId) return
  const session = capturePrivacySession('usageStats')
  if (!session) return
  uploadTimer = window.setInterval(() => {
    if (!session.isCurrent()) return
    const sid = toSafeText(typeof schedulerStudentId === 'function' ? schedulerStudentId() : schedulerStudentId)
    if (sid === session.studentId) scheduleUsageUpload({ studentId: sid, reason: 'interval' })
  }, DEFAULT_UPLOAD_COOLDOWN_MS)
}

onPrivacyChange('usageStats', () => {
  uploadInFlight = null
  resetUploadFailureState()
  uploadFailureState.totalFailures = 0
  uploadFailureState.lastSuccessAt = 0
  refreshScheduler()
})

export const startUsageUploadScheduler = (getStudentId) => {
  schedulerStudentId = getStudentId
  refreshScheduler()
}

export const stopUsageUploadScheduler = () => {
  schedulerStudentId = null
  refreshScheduler()
}
