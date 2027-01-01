import { invokeNative, isTauriRuntime } from '../platform/native'
import { detectRuntime } from '../platform/runtime'
import { getCurrentVersion } from './updater'
import { scheduleUsageUpload, sendUsageHeartbeat } from './usage_uploader'
import { capturePrivacySession, onPrivacyChange, setUsageAccount } from './privacy_options'

const WEB_QUEUE_KEY = 'hbu_usage_events_queue_v1'
const WEB_SESSIONS_KEY = 'hbu_usage_sessions_queue_v1'
const DAILY_EVENT_LIMIT = 5000
const toSafeText = (value) => String(value || '').trim()

// 安全随机十六进制串：优先 crypto.getRandomValues，避免 Math.random 被用于
// 会话/事件/设备标识（CodeQL js/insecure-randomness）
const randomHex = (length) => {
  if (typeof globalThis.crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(Math.ceil(length / 2))
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, length)
  }
  return Math.random().toString(36).slice(2, 2 + length)
}

let clientMetaCache = null
let clientMetaCacheAt = 0
let activeView = { id: '', startedAt: 0 }
let activeModule = { id: '', loadMode: '', launchMode: '', startedAt: 0 }
let activeSession = { sessionId: '', startedAt: 0 }
let initialized = false
let launchTracked = false
let launchPromise = null
let telemetryActive = false
let telemetryWrite = null
let dailyEventCount = 0
let dailyEventDate = ''

const createEventId = () => {
  try {
    const id = crypto?.randomUUID?.()
    if (id) return id
  } catch {
    // ignore
  }
  return `evt-${Date.now()}-${randomHex(8)}`
}

const createSessionId = () => {
  try {
    const id = crypto?.randomUUID?.()
    if (id) return id
  } catch {
    // ignore
  }
  return `sess-${Date.now()}-${randomHex(8)}`
}

const todayKey = () => {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const bumpDailyCounter = () => {
  const today = todayKey()
  if (dailyEventDate !== today) {
    dailyEventDate = today
    dailyEventCount = 0
  }
  dailyEventCount += 1
  return dailyEventCount <= DAILY_EVENT_LIMIT
}

const readWebQueue = (key) => {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const writeWebQueue = (key, items) => {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(-2000)))
  } catch {
    // ignore quota errors
  }
}

const getClientMeta = async () => {
  const now = Date.now()
  if (clientMetaCache && now - clientMetaCacheAt < 60_000) {
    return clientMetaCache
  }
  let version = ''
  try {
    version = toSafeText(await getCurrentVersion())
  } catch {
    version = ''
  }
  const runtime = detectRuntime()
  const platform = typeof navigator !== 'undefined'
    ? toSafeText(navigator.platform || navigator.userAgent || '')
    : ''
  clientMetaCache = {
    app_version: version,
    runtime,
    platform,
    os_version: typeof navigator !== 'undefined' ? toSafeText(navigator.userAgent || '') : '',
    arch: '',
    locale: typeof navigator !== 'undefined' ? toSafeText(navigator.language || '') : ''
  }
  clientMetaCacheAt = now
  return clientMetaCache
}

// 不认领匿名记录，也不回退到上次登录的用户名。
const currentUsage = () => initialized ? capturePrivacySession('usageStats') : null

const applyNativeTelemetryContext = async (session) => {
  if (session && !session.isCurrent()) return
  if (!session && !telemetryActive) return
  telemetryActive = !!session
  try {
    await invokeNative('set_ocr_telemetry_context', {
      deviceId: session?.id || '',
      studentId: session?.studentId || ''
    })
  } catch {
    // 兼容未提供该命令的旧原生壳。
  }
}

// 原生 IPC 不保证先发先完成。清空必须排在已发出的设置之后，排队的设置执行前再验同意。
const syncNativeTelemetryContext = async (session) => {
  if (!isTauriRuntime()) return
  const apply = () => applyNativeTelemetryContext(session)
  const task = telemetryWrite ? telemetryWrite.then(apply, apply) : apply()
  telemetryWrite = task
  try {
    await task
  } finally {
    if (telemetryWrite === task) telemetryWrite = null
  }
}

onPrivacyChange('usageStats', () => {
  activeView = { id: '', startedAt: 0 }
  activeModule = { id: '', loadMode: '', launchMode: '', startedAt: 0 }
  activeSession = { sessionId: '', startedAt: 0 }
  launchTracked = false
  launchPromise = null
  clientMetaCache = null
  dailyEventCount = 0
  void syncNativeTelemetryContext(null)
})

const persistEvent = async (event) => {
  if (!bumpDailyCounter()) return false
  if (isTauriRuntime()) {
    await invokeNative('usage_stats_record_event', { event })
    return true
  }
  const queue = readWebQueue(WEB_QUEUE_KEY)
  queue.push(event)
  writeWebQueue(WEB_QUEUE_KEY, queue)
  return true
}

const persistSession = async (session) => {
  if (isTauriRuntime()) {
    await invokeNative('usage_stats_end_session', { session })
    return true
  }
  const queue = readWebQueue(WEB_SESSIONS_KEY)
  queue.push(session)
  writeWebQueue(WEB_SESSIONS_KEY, queue)
  return true
}

const upsertDeviceProfile = async (session) => {
  const meta = await getClientMeta()
  if (!session.isCurrent()) return null
  const profile = {
    device_id: session.id,
    student_id: session.studentId,
    app_version: meta.app_version,
    runtime: meta.runtime,
    platform: meta.platform,
    os_version: meta.os_version,
    arch: meta.arch,
    locale: meta.locale,
    updated_at: Date.now()
  }
  if (isTauriRuntime()) {
    await invokeNative('usage_stats_upsert_device_profile', { profile })
    return profile
  }
  try {
    localStorage.setItem('hbu_usage_device_profile_v1', JSON.stringify(profile))
  } catch {
    // ignore
  }
  return profile
}

const recordEvent = async (session, {
  eventType,
  targetKind,
  targetId,
  loadMode = 'native',
  launchMode = '',
  durationMs = 0,
  extra = {}
}) => {
  const meta = await getClientMeta()
  if (!session.isCurrent()) return null
  const event = {
    event_id: createEventId(),
    student_id: session.studentId,
    device_id: session.id,
    event_type: eventType,
    target_kind: targetKind,
    target_id: toSafeText(targetId) || 'unknown',
    load_mode: toSafeText(loadMode) || 'native',
    launch_mode: toSafeText(launchMode),
    duration_ms: Math.max(0, Number(durationMs) || 0),
    app_version: meta.app_version,
    runtime: meta.runtime,
    platform: meta.platform,
    extra_json: JSON.stringify(extra || {}),
    occurred_at: Date.now()
  }
  await persistEvent(event)
  return session.isCurrent() ? event : null
}

export const setUsageTrackingStudentId = (studentId) => {
  setUsageAccount(toSafeText(studentId))
}

const sendHeartbeat = async (session, event) => {
  if (!event || !session.isCurrent()) return
  const deviceProfile = await upsertDeviceProfile(session)
  await syncNativeTelemetryContext(session)
  if (!session.isCurrent()) return
  void sendUsageHeartbeat({ studentId: session.studentId, event, deviceProfile })
}

export const trackAppLaunch = async () => {
  const session = currentUsage()
  if (!session || launchTracked) return null
  if (launchPromise) return launchPromise
  const task = (async () => {
    const event = await recordEvent(session, {
      eventType: 'app_launch', targetKind: 'app', targetId: 'mini-hbut'
    })
    if (!event || !session.isCurrent()) return null
    launchTracked = true
    await sendHeartbeat(session, event)
    if (!session.isCurrent()) return null
    scheduleUsageUpload({ studentId: session.studentId, reason: 'app-launch', force: true })
    return event
  })()
  launchPromise = task
  try {
    return await task
  } finally {
    if (launchPromise === task) launchPromise = null
  }
}

export const trackViewNavigation = async (fromView, toView) => {
  const session = currentUsage()
  if (!session) return
  const from = toSafeText(fromView)
  const to = toSafeText(toView)
  const now = Date.now()

  if (from && from !== to && activeView.id === from && activeView.startedAt > 0) {
    const durationMs = now - activeView.startedAt
    await recordEvent(session, {
      eventType: 'view_close',
      targetKind: 'view',
      targetId: from,
      loadMode: 'native',
      durationMs,
      extra: { next_view: to }
    })
    if (!session.isCurrent()) return
  }

  if (from === 'more_module_host' && to !== 'more_module_host' && activeModule.startedAt > 0) {
    const durationMs = now - activeModule.startedAt
    await recordEvent(session, {
      eventType: 'module_close',
      targetKind: 'module',
      targetId: activeModule.id,
      loadMode: activeModule.loadMode,
      launchMode: activeModule.launchMode,
      durationMs,
      extra: { next_view: to }
    })
    if (!session.isCurrent()) return
    activeModule = { id: '', loadMode: '', launchMode: '', startedAt: 0 }
  }

  if (to && to !== from) {
    await recordEvent(session, {
      eventType: 'view_open',
      targetKind: 'view',
      targetId: to,
      loadMode: 'native',
      extra: { previous_view: from }
    })
    if (!session.isCurrent()) return
    activeView = { id: to, startedAt: now }
    scheduleUsageUpload({ studentId: session.studentId, reason: 'view-nav' })
  }
}

export const trackModuleOpen = async ({
  moduleId,
  loadMode = '',
  launchMode = '',
  moduleVersion = '',
  channel = ''
} = {}) => {
  const session = currentUsage()
  if (!session) return
  const id = toSafeText(moduleId)
  if (!id) return
  const now = Date.now()
  await recordEvent(session, {
    eventType: 'module_open',
    targetKind: 'module',
    targetId: id,
    loadMode: loadMode || 'remote-site',
    launchMode,
    extra: { module_version: moduleVersion, channel }
  })
  if (!session.isCurrent()) return
  activeModule = {
    id,
    loadMode: loadMode || 'remote-site',
    launchMode: toSafeText(launchMode),
    startedAt: now
  }
  scheduleUsageUpload({ studentId: session.studentId, reason: 'module-open' })
}

export const trackAppForeground = async () => {
  const session = currentUsage()
  if (!session) return
  activeSession = { sessionId: createSessionId(), startedAt: Date.now() }
  const event = await recordEvent(session, {
    eventType: 'app_foreground', targetKind: 'app', targetId: 'mini-hbut'
  })
  await sendHeartbeat(session, event)
  if (session.isCurrent()) scheduleUsageUpload({ studentId: session.studentId, reason: 'app-foreground' })
}

export const trackAppBackground = async () => {
  const session = currentUsage()
  if (!session || !activeSession.sessionId) return
  const { sessionId, startedAt } = activeSession
  activeSession = { sessionId: '', startedAt: 0 }
  const now = Date.now()
  const meta = await getClientMeta()
  if (!session.isCurrent()) return
  const durationMs = now - startedAt
  await persistSession({
    session_id: sessionId,
    student_id: session.studentId,
    device_id: session.id,
    started_at: startedAt,
    ended_at: now,
    duration_ms: durationMs,
    app_version: meta.app_version,
    runtime: meta.runtime,
    platform: meta.platform
  })
  if (!session.isCurrent()) return
  await recordEvent(session, {
    eventType: 'app_background', targetKind: 'app', targetId: 'mini-hbut', durationMs
  })
  if (session.isCurrent()) scheduleUsageUpload({ studentId: session.studentId, reason: 'app-background' })
}

const onVisibility = () => {
  const session = currentUsage()
  if (!session) return
  if (document.hidden) {
    void trackAppBackground()
    return
  }
  void trackAppLaunch().then(() => {
    if (session.isCurrent() && !document.hidden) return trackAppForeground()
  }).catch(() => null)
}

export const initUsageTracker = ({ studentId = '' } = {}) => {
  if (studentId) setUsageTrackingStudentId(studentId)
  if (!initialized) {
    initialized = true
    document.addEventListener('visibilitychange', onVisibility)
  }
  if (!launchTracked && !launchPromise && !document.hidden) onVisibility()
}

export const getWebUsagePendingQueues = () => ({
  events: readWebQueue(WEB_QUEUE_KEY),
  sessions: readWebQueue(WEB_SESSIONS_KEY),
  deviceProfile: (() => {
    try {
      const raw = localStorage.getItem('hbu_usage_device_profile_v1')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })()
})

export const clearWebUsagePendingQueues = ({ studentId, deviceId, eventIds = [], sessionIds = [] } = {}) => {
  const belongs = item => item?.student_id === studentId && item?.device_id === deviceId
  if (eventIds.length) {
    const idSet = new Set(eventIds)
    writeWebQueue(WEB_QUEUE_KEY, readWebQueue(WEB_QUEUE_KEY).filter(item => !belongs(item) || !idSet.has(item.event_id)))
  }
  if (sessionIds.length) {
    const idSet = new Set(sessionIds)
    writeWebQueue(WEB_SESSIONS_KEY, readWebQueue(WEB_SESSIONS_KEY).filter(item => !belongs(item) || !idSet.has(item.session_id)))
  }
}

export const fetchPersonalUsageSummary = async (studentId) => {
  const sid = toSafeText(studentId)
  const session = capturePrivacySession('usageStats', sid)
  if (!session || !isTauriRuntime()) return null
  try {
    const summary = await invokeNative('usage_stats_get_personal_summary', { studentId: sid })
    return session.isCurrent() ? summary : null
  } catch {
    return null
  }
}
