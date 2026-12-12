import axios from 'axios'
import { fetchWithCache, getCacheKey, setCachedData } from './api.js'
import { normalizeSemesterList, resolveCurrentSemester, semesterIsNewer } from './semester.js'
import { afterScheduleRefresh } from './widget_bridge'
import { pushDebugLog } from './debug_logger'
import { isTestAccountSession, isTestAccountStudentId } from './test_account.js'
import { resolveTestAccountCachePayload } from './test_account_fixtures.js'
import { captureAcademicSession } from '../features/academic/academicSession'

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const SCHEDULE_META_KEY = 'hbu_schedule_meta'
const SCHEDULE_LOCK_KEY = 'hbu_schedule_lock'
// #750：本地「学期 → 开学日(YYYY-MM-DD)」映射缓存，时间驱动应选学期的数据源
const SCHEDULE_SEMESTER_START_DATES_KEY = 'hbu_semester_start_dates'
const SEMESTER_START_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SCHEDULE_RENDER_SNAPSHOT_SCHEMA = 1
const SCHEDULE_RENDER_SNAPSHOT_PREFIX = 'hbu_schedule_render_snapshot_v1'
const SCHEDULE_RENDER_WEEK_PREFIX = 'hbu_schedule_render_week_v1'
// #1435：跨月第 1 周空占位符修复版本标记，升级后自动清洗旧版本可能落盘的偏移开学日缓存
const SCHEDULE_CALENDAR_FIX_VERSION_KEY = 'hbu_schedule_calendar_fix_version'
export const SCHEDULE_CALENDAR_FIX_VERSION = '2026-12-calendar-merge-v2'
export const SCHEDULE_POPUP_PENDING_KEY = 'hbu_schedule_popup_pending'
export const SCHEDULE_SWITCH_PENDING_KEY = 'hbu_schedule_switch_pending'
const MAX_SEMESTER_PROBE = 8
const MANUAL_SCHEDULE_LOCK_REASON = 'manual-select'
const AUTO_SCHEDULE_LOCK_REASONS = new Set([
  '',
  'warmup',
  'first-enter',
  'schedule-fetch',
  'pending-switch',
  'notify-background',
  'fallback-semester',
  'locked-cache',
  // #750：时间驱动（开学日期）锁定——语义为「按开学日期自动切入的学期，启动路径不误清」
  'term-start'
])

const toSafeText = (value) => String(value ?? '').trim()

const toPositiveInt = (value, fallback = 1) => {
  const num = Number(value || 0)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.floor(num)
}

const readJSON = (key, fallback = null) => {
  try {
    if (isTestAccountSession()) return fallback
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

const writeJSON = (key, value) => {
  try {
    if (isTestAccountSession()) return false
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

const readScheduleMeta = () => {
  return readJSON(SCHEDULE_META_KEY, {})
}

/** Only an update for the same term can inherit missing fields. An empty vacation notice clears it. */
export const updateStoredScheduleMeta = (meta, fallbackSemester = '', { fromCache = false } = {}) => {
  if (isTestAccountSession()) return toSafeText(meta?.semester || fallbackSemester)
  const cached = readScheduleMeta()
  const semester = toSafeText(meta?.semester || fallbackSemester || cached.semester)
  if (!semester) return ''
  const same = semester === cached.semester ? cached : {}
  const week = Number(meta?.current_week ?? same.current_week)
  const total = toPositiveInt(meta?.total_weeks, toPositiveInt(same.total_weeks, 25))
  const start = toSafeText(meta?.start_date || same.start_date)
  const verified = !fromCache && SEMESTER_START_DATE_RE.test(toSafeText(meta?.start_date))
  const next = {
    ...same,
    semester,
    start_date: start,
    current_week: Number.isInteger(week) && week >= 0 ? Math.min(week, total) : 1,
    total_weeks: total,
    vacation_notice: toSafeText(meta?.vacation_notice ?? same.vacation_notice),
    calendar_fix_version: verified ? SCHEDULE_CALENDAR_FIX_VERSION : same.calendar_fix_version
  }
  if (Object.keys(next).some(key => next[key] !== cached[key])) writeJSON(SCHEDULE_META_KEY, next)
  return semester
}

export const buildScheduleCacheKey = (studentId, semester = '') => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid) return ''
  return sem ? `schedule:${sid}:${sem}` : `schedule:${sid}`
}

// ============ #750 学期开学日映射缓存 ============

/**
 * #750 读取本地「学期 → 开学日」映射缓存。
 * 数据来源：warmup 探测各学期 meta.start_date、当前学期 applyMeta 持久化。
 */
export const readSemesterStartDates = () => {
  const raw = readJSON(SCHEDULE_SEMESTER_START_DATES_KEY, {})
  const out = {}
  for (const [sem, date] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const semester = toSafeText(sem)
    const startDate = toSafeText(date)
    if (semester && SEMESTER_START_DATE_RE.test(startDate)) {
      out[semester] = startDate
    }
  }
  return out
}

/** #750 记录单个学期开学日（仅接受 YYYY-MM-DD；非法输入忽略） */
export const recordSemesterStartDate = (semester, startDate) => {
  if (isTestAccountSession()) return false
  const sem = toSafeText(semester)
  const dateText = toSafeText(startDate)
  if (!sem || !SEMESTER_START_DATE_RE.test(dateText)) return false
  const map = readJSON(SCHEDULE_SEMESTER_START_DATES_KEY, {})
  const cached = map && typeof map === 'object' ? map : {}
  if (cached[sem] === dateText) return true
  cached[sem] = dateText
  writeJSON(SCHEDULE_SEMESTER_START_DATES_KEY, cached)
  try {
    localStorage.setItem(SCHEDULE_CALENDAR_FIX_VERSION_KEY, SCHEDULE_CALENDAR_FIX_VERSION)
  } catch {
    // 忽略存储写入异常
  }
  return true
}

/**
 * #1435：升级期一次性校历缓存迁移。
 * 旧版本因 merge_calendar_week_rows 漏判空字符串占位，可能在本地持久化了错推一周的 start_date
 * （例如 2026-09-07 而非 2026-08-31）。首次检测到未完成本版本迁移时：
 * - 清理旧版 hbu_semester_start_dates 映射；
 * - 保留 hbu_schedule_meta.semester（不影响 #750 锁回跳保护），仅清空旧 start_date 并打上新版本标记；
 * - 若旧渲染快照未带新版本标记且包含旧 start_date，则失效该快照及关联接口缓存，强制按最新逻辑重拉。
 */
export const migrateLegacyCalendarStartDateCaches = (studentId = '') => {
  const clearedKeys = []
  try {
    if (isTestAccountSession()) return { migrated: false, clearedKeys }
    if (localStorage.getItem(SCHEDULE_CALENDAR_FIX_VERSION_KEY) === SCHEDULE_CALENDAR_FIX_VERSION) {
      return { migrated: false, clearedKeys }
    }

    const startDatesMap = readJSON(SCHEDULE_SEMESTER_START_DATES_KEY, null)
    if (startDatesMap && typeof startDatesMap === 'object' && Object.keys(startDatesMap).length > 0) {
      localStorage.removeItem(SCHEDULE_SEMESTER_START_DATES_KEY)
      clearedKeys.push(SCHEDULE_SEMESTER_START_DATES_KEY)
    }

    const meta = readJSON(SCHEDULE_META_KEY, null)
    if (
      meta &&
      typeof meta === 'object' &&
      meta.calendar_fix_version !== SCHEDULE_CALENDAR_FIX_VERSION &&
      toSafeText(meta.start_date)
    ) {
      writeJSON(SCHEDULE_META_KEY, {
        ...meta,
        start_date: '',
        calendar_fix_version: SCHEDULE_CALENDAR_FIX_VERSION
      })
      clearedKeys.push(`${SCHEDULE_META_KEY}.start_date`)
    }

    const sid = toSafeText(studentId)
    if (sid) {
      const snapshotKey = buildScheduleRenderSnapshotKey(sid)
      const rawSnapshot = snapshotKey ? readJSON(snapshotKey, null) : null
      const legacyStartDate = toSafeText(rawSnapshot?.meta?.start_date)
      if (
        rawSnapshot &&
        rawSnapshot.calendar_fix_version !== SCHEDULE_CALENDAR_FIX_VERSION &&
        legacyStartDate
      ) {
        clearScheduleRenderSnapshot(sid)
        clearedKeys.push(snapshotKey)
        const snapSemester = toSafeText(rawSnapshot.semester || rawSnapshot.meta?.semester)
        const apiCacheKey = snapSemester ? getCacheKey(buildScheduleCacheKey(sid, snapSemester)) : ''
        if (apiCacheKey && localStorage.getItem(apiCacheKey)) {
          localStorage.removeItem(apiCacheKey)
          clearedKeys.push(apiCacheKey)
        }
      }
    }

    localStorage.setItem(SCHEDULE_CALENDAR_FIX_VERSION_KEY, SCHEDULE_CALENDAR_FIX_VERSION)
    return { migrated: clearedKeys.length > 0, clearedKeys }
  } catch {
    return { migrated: false, clearedKeys }
  }
}

const buildScheduleRenderSnapshotKey = (studentId) => {
  const sid = toSafeText(studentId)
  if (!sid) return ''
  return `${SCHEDULE_RENDER_SNAPSHOT_PREFIX}:${sid}`
}

const buildScheduleRenderWeekKey = (studentId) => `${SCHEDULE_RENDER_WEEK_PREFIX}:${studentId}`

// 旧版快照没有写入标识，按原始内容识别它，避免同一学期替换课表后套用旧周次。
const getLegacySnapshotRevision = (raw) => {
  let hash = 2166136261
  for (let i = 0; i < raw.length; i += 1) {
    hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619)
  }
  return `legacy:${raw.length}:${(hash >>> 0).toString(16)}`
}

const normalizeScheduleRenderSnapshot = (raw, studentId = '', semester = '') => {
  if (!raw || typeof raw !== 'object') return null
  const sid = toSafeText(raw.student_id || studentId)
  const sem = toSafeText(raw.semester)
  if (!sid || !sem) return null
  if (studentId && sid !== toSafeText(studentId)) return null
  if (semester && sem !== toSafeText(semester)) return null
  const schemaVersion = Number(raw.schema_version || 0)
  if (schemaVersion !== SCHEDULE_RENDER_SNAPSHOT_SCHEMA) return null

  return {
    schema_version: SCHEDULE_RENDER_SNAPSHOT_SCHEMA,
    calendar_fix_version: toSafeText(raw.calendar_fix_version),
    snapshot_revision: toSafeText(raw.snapshot_revision),
    student_id: sid,
    semester: sem,
    meta: raw.meta && typeof raw.meta === 'object'
      ? {
          semester: toSafeText(raw.meta.semester || sem),
          start_date: toSafeText(raw.meta.start_date),
          current_week: toPositiveInt(raw.meta.current_week, 1),
          total_weeks: toPositiveInt(raw.meta.total_weeks, 25),
          vacation_notice: toSafeText(raw.meta.vacation_notice)
        }
      : {
          semester: sem,
          start_date: '',
          current_week: 1,
          total_weeks: 25,
          vacation_notice: ''
        },
    selected_week: toPositiveInt(raw.selected_week, 1),
    sync_time: toSafeText(raw.sync_time),
    offline: !!raw.offline,
    remote_schedule_data: Array.isArray(raw.remote_schedule_data) ? raw.remote_schedule_data : [],
    custom_schedule_data: Array.isArray(raw.custom_schedule_data) ? raw.custom_schedule_data : [],
    merged_schedule_data: Array.isArray(raw.merged_schedule_data) ? raw.merged_schedule_data : [],
    updated_at: toSafeText(raw.updated_at)
  }
}

const readStoredScheduleRenderSnapshot = (studentId, semester) => {
  if (isTestAccountSession()) return null
  const key = buildScheduleRenderSnapshotKey(studentId)
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const snapshot = normalizeScheduleRenderSnapshot(JSON.parse(raw), studentId, semester)
    if (snapshot && !snapshot.snapshot_revision) {
      snapshot.snapshot_revision = getLegacySnapshotRevision(raw)
    }
    return snapshot
  } catch {
    return null
  }
}

const matchesScheduleRenderWeek = (record, studentId, semester, revision) =>
  record?.student_id === studentId &&
  record.semester === semester &&
  record.snapshot_revision === revision

export const readScheduleRenderSnapshot = (studentId, semester = '') => {
  const snapshot = readStoredScheduleRenderSnapshot(studentId, semester)
  if (!snapshot) return null
  const week = readJSON(buildScheduleRenderWeekKey(snapshot.student_id))
  if (matchesScheduleRenderWeek(week, snapshot.student_id, snapshot.semester, snapshot.snapshot_revision)) {
    snapshot.selected_week = toPositiveInt(week.selected_week, snapshot.selected_week)
  }
  return snapshot
}

export const hasScheduleRenderSnapshot = (studentId, semester = '') => {
  return !!readScheduleRenderSnapshot(studentId, semester)
}

export const writeScheduleRenderSnapshot = (studentId, snapshot) => {
  if (isTestAccountSession()) return null
  const normalized = normalizeScheduleRenderSnapshot(
    {
      schema_version: SCHEDULE_RENDER_SNAPSHOT_SCHEMA,
      calendar_fix_version: SCHEDULE_CALENDAR_FIX_VERSION,
      ...snapshot,
      student_id: toSafeText(snapshot?.student_id || studentId),
      snapshot_revision: globalThis.crypto?.randomUUID?.() || `${Date.now()}:${Math.random()}`
    },
    studentId
  )
  if (!normalized) return null
  const key = buildScheduleRenderSnapshotKey(normalized.student_id)
  if (!key || !writeJSON(key, normalized)) return null
  writeJSON(buildScheduleRenderWeekKey(normalized.student_id), {
    student_id: normalized.student_id,
    semester: normalized.semester,
    snapshot_revision: normalized.snapshot_revision,
    selected_week: normalized.selected_week
  })
  return normalized
}

export const writeScheduleRenderSnapshotWeek = (studentId, semester, revision, selectedWeek) => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  const week = toPositiveInt(selectedWeek, 0)
  if (!sid || !sem || !revision || !week) return false
  const key = buildScheduleRenderWeekKey(sid)
  const saved = readJSON(key)
  if (matchesScheduleRenderWeek(saved, sid, sem, revision)) {
    if (saved.selected_week === week) return true
  } else if (readStoredScheduleRenderSnapshot(sid, sem)?.snapshot_revision !== revision) {
    // 标识缺失或被替换时，复核实际快照，避免迟到的组件覆盖新快照的周次。
    return false
  }
  return writeJSON(key, {
    student_id: sid,
    semester: sem,
    snapshot_revision: revision,
    selected_week: week
  })
}

export const clearScheduleRenderSnapshot = (studentId = '') => {
  if (isTestAccountSession()) return false
  const key = buildScheduleRenderSnapshotKey(studentId)
  if (!key) return false
  try {
    localStorage.removeItem(key)
    localStorage.removeItem(buildScheduleRenderWeekKey(toSafeText(studentId)))
    return true
  } catch {
    return false
  }
}

const courseCount = (payload) => (Array.isArray(payload?.data) ? payload.data.length : 0)

const readScheduleLockRecord = () => readJSON(SCHEDULE_LOCK_KEY, null)

const normalizeScheduleLockRecord = (record) => {
  if (!record || typeof record !== 'object') return null
  const semester = toSafeText(record.semester)
  if (!semester) return null
  const student_id = toSafeText(record.student_id)
  const reason = toSafeText(record.reason)
  const at = Number(record.at || 0)
  return {
    student_id,
    semester,
    reason,
    at: Number.isFinite(at) && at > 0 ? at : 0
  }
}

export const isAutoScheduleLockReason = (reason = '') => {
  const text = toSafeText(reason)
  if (text === MANUAL_SCHEDULE_LOCK_REASON) return false
  return AUTO_SCHEDULE_LOCK_REASONS.has(text)
}

export const readScheduleLockDetail = (studentId = '') => {
  const sid = toSafeText(studentId)
  const record = normalizeScheduleLockRecord(readScheduleLockRecord())
  if (!record) return null
  if (sid && record.student_id && sid !== record.student_id) return null
  return record
}

export const readScheduleLock = (studentId = '') => {
  const record = readScheduleLockDetail(studentId)
  return record?.semester || ''
}

export const clearScheduleLock = (studentId = '') => {
  const sid = toSafeText(studentId)
  const record = normalizeScheduleLockRecord(readScheduleLockRecord())
  if (!record) return false
  if (sid && record.student_id && sid !== record.student_id) return false
  try {
    localStorage.removeItem(SCHEDULE_LOCK_KEY)
    return true
  } catch {
    return false
  }
}

export const writeScheduleLock = (studentId, semester, reason = 'manual') => {
  if (isTestAccountSession()) return ''
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid || !sem) return ''
  writeJSON(SCHEDULE_LOCK_KEY, {
    student_id: sid,
    semester: sem,
    reason: toSafeText(reason),
    at: Date.now()
  })
  return sem
}

export const markScheduleSwitchPending = (studentId, semester, reason = 'background') => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid || !sem) return
  writeJSON(SCHEDULE_SWITCH_PENDING_KEY, {
    student_id: sid,
    semester: sem,
    reason: toSafeText(reason),
    at: Date.now()
  })
}

export const consumeScheduleSwitchPending = (studentId = '') => {
  const sid = toSafeText(studentId)
  const record = readJSON(SCHEDULE_SWITCH_PENDING_KEY, null)
  if (!record) return ''
  const targetSid = toSafeText(record.student_id)
  if (sid && targetSid && sid !== targetSid) return ''
  localStorage.removeItem(SCHEDULE_SWITCH_PENDING_KEY)
  return toSafeText(record.semester)
}

export const queueScheduleSemesterPopup = (studentId, semester, reason = 'warmup') => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid || !sem) return
  writeJSON(SCHEDULE_POPUP_PENDING_KEY, {
    student_id: sid,
    semester: sem,
    reason: toSafeText(reason),
    at: Date.now()
  })
}

const parseCacheEntry = (cacheKey) => {
  const raw = localStorage.getItem(getCacheKey(cacheKey))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed?.data) return null
    return {
      data: parsed.data,
      timestamp: Number(parsed.timestamp) || Date.now()
    }
  } catch {
    return null
  }
}

export const getCachedScheduleSnapshot = (studentId, semester = '') => {
  if (isTestAccountSession()) return null
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid) return null

  const scopedKey = sem ? buildScheduleCacheKey(sid, sem) : ''
  if (scopedKey) {
    const scoped = parseCacheEntry(scopedKey)
    if (scoped) return { ...scoped, key: scopedKey, semester: sem }
  }

  const fallbackKey = buildScheduleCacheKey(sid)
  const fallback = parseCacheEntry(fallbackKey)
  if (fallback) return { ...fallback, key: fallbackKey, semester: sem }
  return null
}

// #745：导出供单测（探测优先级契约：新学期先于旧学期）
export const buildNearestSemesterOrder = (semesterList, anchorSemester = '') => {
  const list = normalizeSemesterList(semesterList)
  if (!list.length) return []

  const anchor = toSafeText(anchorSemester)
  const anchorIndex = anchor ? list.indexOf(anchor) : -1
  if (anchorIndex < 0) return list

  const order = []
  const seen = new Set()

  for (let offset = 0; order.length < list.length; offset += 1) {
    if (offset === 0) {
      const sem = list[anchorIndex]
      if (!seen.has(sem)) {
        seen.add(sem)
        order.push(sem)
      }
      continue
    }

    // 先查更新的学期，再查更旧的学期（用户更关心即将到来的课表）
    const newerIndex = anchorIndex - offset
    if (newerIndex >= 0) {
      const sem = list[newerIndex]
      if (!seen.has(sem)) {
        seen.add(sem)
        order.push(sem)
      }
    }

    const olderIndex = anchorIndex + offset
    if (olderIndex < list.length) {
      const sem = list[olderIndex]
      if (!seen.has(sem)) {
        seen.add(sem)
        order.push(sem)
      }
    }
  }

  return order
}

const querySchedule = async (studentId, semester, signal) => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  const key = buildScheduleCacheKey(sid, sem)
  if (!key) return null
  const { data, fromCache, stale } = await fetchWithCache(key, async () => {
    const res = await axios.post(`${API_BASE}/v2/schedule/query`, {
      student_id: sid,
      semester: sem || undefined
    }, { signal })
    return res.data
  }, { signal })
  return { key, data, fromCache: !!fromCache, stale: !!stale, semester: sem }
}

const normalizeSemesterPayload = (payload) => {
  if (!payload?.success) return null
  return {
    success: true,
    semester: toSafeText(payload?.meta?.semester),
    count: courseCount(payload),
    payload
  }
}

// #750 轻量探测指定学期课表（启动决策与回前台重探共用）：
// - 无论课表是否发布，只要 meta 带该学期 start_date 就记录映射（支撑提前窗口判定）；
// - inflight 去重：启动路径与回前台并发触发时只发一次请求。
const probeSemesterInflight = new Map()

// Stay entirely in fixtures: no migration, persisted lock, upcoming term probe or desktop widget.
const readDemoSchedule = sid => isTestAccountStudentId(sid)
  ? normalizeSemesterPayload(resolveTestAccountCachePayload(buildScheduleCacheKey(sid)))
  : null

export const probeSemesterSchedule = async (studentId, semester = '') => {
  const sid = toSafeText(studentId)
  const sem = toSafeText(semester)
  if (!sid || !sem) {
    return { ok: false, semester: sem, published: false, count: 0, startDate: '' }
  }
  const session = captureAcademicSession(sid)
  const inactive = { ok: false, semester: sem, published: false, count: 0, startDate: '' }
  if (!session.current()) return inactive
  const inflightKey = `${session.generation}:${sid}:${sem}`
  if (isTestAccountSession()) {
    const demo = readDemoSchedule(sid)
    if (!demo || demo.semester !== sem) {
      return { ok: false, semester: sem, published: false, count: 0, startDate: '' }
    }
    return {
      ok: true, semester: sem, published: demo.count > 0, count: demo.count,
      startDate: demo.payload.meta.start_date, fromCache: true, payload: demo.payload
    }
  }
  if (probeSemesterInflight.has(inflightKey)) {
    return probeSemesterInflight.get(inflightKey)
  }
  const task = (async () => {
    try {
      const queryResult = await querySchedule(sid, sem, session.signal)
      if (!session.current()) return inactive
      const payload = queryResult?.data
      if (payload?.need_login) {
        return { ok: false, semester: sem, published: false, count: 0, startDate: '', needLogin: true }
      }
      const normalized = normalizeSemesterPayload(payload)
      const startDate = toSafeText(payload?.meta?.start_date)
      const payloadSemester = toSafeText(payload?.meta?.semester)
      // meta.semester 与请求学期一致才记录开学日，防止后端回退到其他学期 meta 造成误记
      if (normalized && payloadSemester === sem && startDate) {
        recordSemesterStartDate(sem, startDate)
      }
      const published = !!normalized && normalized.count > 0
      pushDebugLog(
        'Schedule',
        `#750 探测学期课表 semester=${sem} published=${published} count=${normalized?.count ?? 0} start_date=${startDate || '未知'}`,
        'debug'
      )
      return {
        ok: !!normalized,
        semester: sem,
        published,
        count: normalized?.count ?? 0,
        startDate,
        fromCache: !!queryResult?.fromCache,
        stale: !!queryResult?.stale,
        payload: normalized ? normalized.payload : null
      }
    } catch {
      return { ok: false, semester: sem, published: false, count: 0, startDate: '' }
    } finally {
      probeSemesterInflight.delete(inflightKey)
    }
  })()
  probeSemesterInflight.set(inflightKey, task)
  return task
}

const isAuthoritativeSchedulePayload = (payload, queryResult) => {
  if (!payload?.success) return false
  if (payload?.offline) return false
  if (queryResult?.fromCache || queryResult?.stale) return false
  return true
}

export const warmupScheduleForStudent = async (studentId, options = {}) => {
  const sid = toSafeText(studentId)
  if (!sid) {
    return { success: false, error: 'missing-student-id' }
  }
  const session = captureAcademicSession(sid)
  const inactive = { success: false, error: 'session-changed' }
  if (!session.current()) return inactive
  if (isTestAccountSession()) {
    const demo = readDemoSchedule(sid)
    return demo ? { ...demo, fromCache: true, source: 'demo' } : inactive
  }
  migrateLegacyCalendarStartDateCaches(sid)
  const reasonText = toSafeText(options?.reason || 'warmup')
  const existingLock = readScheduleLock(sid)
  if (existingLock && !options?.forceProbe) {
    const snapshot = getCachedScheduleSnapshot(sid, existingLock)
    if (snapshot?.data?.success && !snapshot?.data?.offline) {
      return {
        success: true,
        semester: existingLock,
        count: courseCount(snapshot.data),
        fromCache: true,
        source: 'locked-cache',
        payload: snapshot.data
      }
    }
  }

  const preferredSemester = toSafeText(options?.preferredSemester)
  const cachedMeta = readScheduleMeta()
  const cachedSemester = toSafeText(cachedMeta?.semester)

  let semesterList = []
  let currentSemester = ''
  try {
    const semesterRes = await fetchWithCache('semesters', async () => {
      const res = await axios.get(`${API_BASE}/v2/semesters`, { signal: session.signal })
      return res.data
    }, { signal: session.signal })
    const semesterData = semesterRes?.data
    if (semesterData?.success) {
      semesterList = normalizeSemesterList(semesterData?.semesters || [])
      currentSemester = toSafeText(semesterData?.current)
    }
  } catch {
    semesterList = []
  }

  if (!session.current()) return inactive
  const anchorSemester = resolveCurrentSemester(
    semesterList,
    preferredSemester || currentSemester || cachedSemester
  )

  const orderedCandidates = buildNearestSemesterOrder(semesterList, anchorSemester)
  const limitedCandidates = orderedCandidates.slice(0, MAX_SEMESTER_PROBE)

  let firstSuccess = null
  let picked = null
  let extraNewerChecks = 0
  const MAX_EXTRA_NEWER = 2

  for (const semester of limitedCandidates) {
    // #745：开学季 anchor（后端 current / 本地存储）可能仍是旧学期且旧学期课表未下架，
    // 不能让「anchor 有课」提前收工——继续探测由下方 picked 分支负责：
    // 只投向更新的学期（最多 MAX_EXTRA_NEWER 次），有课才替换 picked，否则保持现状。
    // 已找到非 anchor 有课学期 → 只继续探测更新的学期（最多 MAX_EXTRA_NEWER 次）
    if (picked) {
      if (!semesterIsNewer(semester, picked.semester)) continue
      if (extraNewerChecks >= MAX_EXTRA_NEWER) continue
      extraNewerChecks++
    }

    let queryResult = null
    try {
      queryResult = await querySchedule(sid, semester, session.signal)
    } catch {
      if (!session.current()) return inactive
      continue
    }
    if (!session.current()) return inactive
    const payload = queryResult?.data
    if (payload?.need_login) {
      return { success: false, need_login: true, error: 'need-login' }
    }
    const normalized = normalizeSemesterPayload(payload)
    if (!normalized) continue

    // #750：记录各学期开学日（meta.start_date），即使该学期课表未发布，
    // start_date 也可支撑提前窗口判定（开学前 3 天自动切新学期）。
    if (payload?.meta?.start_date && normalized.semester) {
      recordSemesterStartDate(normalized.semester, payload.meta.start_date)
    }

    if (!firstSuccess) {
      firstSuccess = {
        semester: semester || normalized.semester,
        payload: normalized.payload,
        fromCache: queryResult?.fromCache,
        stale: queryResult?.stale
      }
    }
    if (normalized.count > 0) {
      picked = {
        semester: semester || normalized.semester,
        payload: normalized.payload,
        fromCache: queryResult?.fromCache,
        stale: queryResult?.stale,
        count: normalized.count
      }
    }
  }

  if (!picked && firstSuccess) {
    picked = {
      semester: toSafeText(firstSuccess.semester || firstSuccess.payload?.meta?.semester),
      payload: firstSuccess.payload,
      fromCache: !!firstSuccess.fromCache,
      stale: !!firstSuccess.stale,
      count: courseCount(firstSuccess.payload)
    }
  }

  if (!picked) {
    try {
      const fallback = await querySchedule(sid, '', session.signal)
      const normalized = normalizeSemesterPayload(fallback?.data)
      if (normalized) {
        picked = {
          semester: normalized.semester || anchorSemester || cachedSemester,
          payload: normalized.payload,
          fromCache: fallback?.fromCache,
          stale: fallback?.stale,
          count: normalized.count
        }
      }
    } catch {
      picked = null
    }
  }

  if (!session.current()) return inactive
  if (!picked?.payload?.success) {
    return {
      success: false,
      semester: anchorSemester || cachedSemester,
      error: 'schedule-warmup-failed'
    }
  }

  const authoritative = isAuthoritativeSchedulePayload(picked.payload, picked)
  const previousStoredSemester = cachedSemester
  const payloadSemester = toSafeText(picked.payload?.meta?.semester || picked.semester)
  let selectedSemester = payloadSemester || previousStoredSemester || anchorSemester

  // #750 回跳保护①：现有锁定学期比探测结果更新 → 不得把学期改回更旧学期。
  // 不覆盖 lock / 不清 lock / 不更新 meta.semester / 不弹提示；payload 置空，
  // 调用方按返回的锁定学期自行取数（fetchSchedule(锁定学期)），保持 UI 与锁定一致。
  const existingLockDetail = readScheduleLockDetail(sid)
  const existingLockSemester = toSafeText(existingLockDetail?.semester)
  if (
    existingLockSemester &&
    selectedSemester !== existingLockSemester &&
    !semesterIsNewer(selectedSemester, existingLockSemester)
  ) {
    pushDebugLog(
      'Schedule',
      `#750 探测学期(${selectedSemester}) 不晚于现有锁定(${existingLockSemester})，保持锁定不回跳`,
      'info'
    )
    return {
      success: true,
      semester: existingLockSemester,
      count: courseCount(picked.payload),
      fromCache: true,
      stale: !!picked.stale,
      authoritative: false,
      source: 'existing-lock-protected',
      payload: null
    }
  }

  if (authoritative || !previousStoredSemester) {
    selectedSemester = updateStoredScheduleMeta(picked.payload?.meta, selectedSemester, { fromCache: !authoritative })
  }

  // 兼容旧逻辑：同时维护学期 key 与默认 key，保证首页和通知模块读取一致。
  const scopedKey = buildScheduleCacheKey(sid, payloadSemester || selectedSemester)
  if (scopedKey) {
    setCachedData(scopedKey, picked.payload)
  }
  setCachedData(buildScheduleCacheKey(sid), picked.payload)

  // #750 回跳保护②：时间驱动应选学期(targetSemester)比探测结果更新（提前窗口内新学期
  // 课表未发布，picked 仍为旧学期）→ 不把更旧学期写入 lock，保持「未锁定」状态，
  // 等待新学期发布后的 authoritative 探测以 term-start 锁定，避免锁死旧学期。
  const targetSemester = toSafeText(options?.targetSemester)
  const pickedOlderThanTarget =
    !!targetSemester &&
    selectedSemester !== targetSemester &&
    !semesterIsNewer(selectedSemester, targetSemester)

  if (pickedOlderThanTarget) {
    pushDebugLog(
      'Schedule',
      `#750 探测学期(${selectedSemester}) 早于时间驱动应选学期(${targetSemester})，跳过锁定以等待新学期发布`,
      'info'
    )
  } else if (authoritative || options?.forceLock) {
    // #750：探测命中时间驱动应选学期且有课表 → 以 term-start 锁定（启动路径不误清）。
    const lockReason =
      targetSemester && selectedSemester === targetSemester ? 'term-start' : reasonText
    writeScheduleLock(sid, selectedSemester, lockReason)
    if (lockReason === 'term-start') {
      pushDebugLog(
        'Schedule',
        `#750 时间驱动锁定学期 ${selectedSemester}（reason=term-start，探测课数=${courseCount(picked.payload)}）`,
        'info'
      )
    }
  } else {
    const lockDetail = readScheduleLockDetail(sid)
    if (lockDetail && isAutoScheduleLockReason(lockDetail.reason)) {
      clearScheduleLock(sid)
    }
  }
  if (!pickedOlderThanTarget && !options?.skipPopup) {
    queueScheduleSemesterPopup(sid, selectedSemester, reasonText)
  }

  // Widget 快照写入（异步，不阻塞返回）
  const metaWeek = Number(picked.payload?.meta?.current_week) || 1
  afterScheduleRefresh(sid, picked.payload, { selectedWeek: metaWeek }).catch(() => {})

  // #750 取证日志：探测 picked 学期/课数与锁定学期（旧值→新值）
  pushDebugLog(
    'Schedule',
    `#750 探测 picked semester=${selectedSemester} count=${courseCount(picked.payload)} lock=${existingLockSemester || '无'}→${selectedSemester} authoritative=${authoritative}`,
    'debug'
  )

  return {
    success: true,
    semester: selectedSemester,
    count: courseCount(picked.payload),
    fromCache: !!picked.fromCache,
    stale: !!picked.stale,
    authoritative,
    source: picked.count > 0 ? 'nearest-with-data' : 'fallback-semester',
    payload: picked.payload
  }
}
