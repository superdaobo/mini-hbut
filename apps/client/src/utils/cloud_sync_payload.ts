/**
 * cloud_sync_payload：自动上传签名、同步负载构建与学业缓存预热。
 */
import axios from './axios_adapter.js'
import { setCachedData } from './api.js'
import {
  buildAcademicSnapshot,
  buildGradeSnapshot,
  replaceAuthoritativeGradeCaches
} from './cloud_sync_snapshot.js'
import {
  API_BASE,
  SYNC_SCHEMA_VERSION,
  buildClientSnapshot,
  buildNotifySnapshot,
  buildSettingsSnapshot,
  ensureDeviceId,
  fetchAllCustomCourses,
  fetchAllPersonalEvents,
  fetchSemestersForSync,
  hashText,
  pruneValue,
  stableStringify,
  toSafeText
} from './cloud_sync_storage.js'
import { asRecord } from './cloud_sync_transport.js'
import { isTeacherRoleValue, readLoginRole } from './login_role.js'
import { pushDebugLog } from './debug_logger'
import { buildScheduleVisibilityCloudSnapshot } from './schedule_visibility'

export const buildAutoUploadSignature = async (
  studentId: unknown,
  latestGrades: unknown = [],
  isCurrent = () => true
): Promise<{ version: string; signature: string; payload: Record<string, unknown> }> => {
  const sid = toSafeText(studentId)
  const clientSnapshot = await buildClientSnapshot()
  if (!isCurrent()) throw new Error('云同步已停止')
  const personalEvents = await fetchAllPersonalEvents(sid)
  if (!isCurrent()) throw new Error('云同步已停止')
  const signaturePayload = {
    schema: SYNC_SCHEMA_VERSION,
    sid,
    client: clientSnapshot,
    settings: buildSettingsSnapshot(),
    notify: buildNotifySnapshot(sid),
    academic: buildAcademicSnapshot(sid, latestGrades),
    events: personalEvents,
    schedule_visibility: buildScheduleVisibilityCloudSnapshot(sid)
  }
  const stable = stableStringify(signaturePayload)
  return {
    version: toSafeText(clientSnapshot?.version),
    signature: `${stable.length}:${hashText(stable)}`,
    payload: signaturePayload
  }
}

export const resolveAutoUploadReason = (
  meta: Record<string, unknown> = {},
  signature: Record<string, unknown> = {},
  preferredReason = 'auto-login'
): { reason: string; recentReason: string } => {
  const currentVersion = toSafeText(signature?.version)
  const currentSignature = toSafeText(signature?.signature)
  const lastUploadVersion = toSafeText(meta?.lastUploadVersion)
  const lastUploadSignature = toSafeText(meta?.lastUploadSignature)
  if (currentVersion && lastUploadVersion && currentVersion !== lastUploadVersion) {
    return { reason: 'auto-version-change', recentReason: 'version-change' }
  }
  if (currentSignature && lastUploadSignature && currentSignature !== lastUploadSignature) {
    return { reason: 'auto-signature-change', recentReason: 'signature-change' }
  }
  return {
    reason: toSafeText(preferredReason) || 'auto-login',
    recentReason: toSafeText(preferredReason) || 'auto-login'
  }
}

export const buildSyncPayload = async (
  studentId: unknown,
  options: {
    isCurrent?: () => boolean
    latestGrades?: unknown
    includeCustomCourses?: boolean
    includePersonalEvents?: boolean
    includeAcademic?: boolean
    includeSettings?: boolean
  } = {}
): Promise<{
  payload: Record<string, unknown>
  personalEventCount: number
}> => {
  const sid = toSafeText(studentId)
  const includeCustomCourses = options?.includeCustomCourses !== false
  const includePersonalEvents = options?.includePersonalEvents !== false
  const includeAcademic = options?.includeAcademic !== false
  const includeSettings = options?.includeSettings !== false
  const checkSession = () => {
    if (options.isCurrent && !options.isCurrent()) throw new Error('云同步已停止')
  }
  const clientSnapshot = await buildClientSnapshot()
  checkSession()
  const notifySnapshot = buildNotifySnapshot(sid)
  const settingsSnapshot = buildSettingsSnapshot()
  const courses = includeCustomCourses ? await fetchAllCustomCourses(sid) : undefined
  checkSession()
  const personalEvents = includePersonalEvents ? await fetchAllPersonalEvents(sid) : []
  checkSession()
  const academicSnapshot = includeAcademic ? buildAcademicSnapshot(sid, options?.latestGrades) : undefined
  const academic = (pruneValue(academicSnapshot) || {}) as Record<string, unknown>
  // 已成功读取的空考试列表是快照，不同于未缓存该学期。
  if (academicSnapshot?.exams) academic.exams = academicSnapshot.exams
  const deviceId = ensureDeviceId()
  const payload: Record<string, unknown> = {
    v: SYNC_SCHEMA_VERSION,
    sid,
    ts: Date.now(),
    did: deviceId
  }
  if (includeSettings) payload.settings = settingsSnapshot
  // 完整读取后确认没有自定义课程时，显式上传空映射。
  if (courses) payload.courses = { by_semester: courses }
  // events 必须保留显式 []：空数组代表“用户当前确实没有日程”，与旧云数据缺失 section
  // 的“未知/保持本地”语义不同，不能经过 pruneValue 被删掉。
  if (includePersonalEvents) payload.events = personalEvents
  // Issue #867：显式上传完整可见性快照；空 by_semester 表示“当前没有隐藏课程”。
  payload.schedule_visibility = buildScheduleVisibilityCloudSnapshot(sid)
  payload.client = clientSnapshot
  payload.notify = notifySnapshot
  if (includeAcademic) payload.academic = academic || {}
  return {
    payload,
    personalEventCount: personalEvents.length
  }
}

export const primeAcademicCaches = async (
  studentId: unknown,
  seedGrades: unknown[] = [],
  options: { skipSemesterRankingWarmup?: boolean; isCurrent?: () => boolean } = {}
): Promise<unknown[]> => {
  const sid = toSafeText(studentId)
  let grades = Array.isArray(seedGrades) ? seedGrades : []
  if (!sid) return grades
  // 教师端不做学业数据预热（成绩 / 学籍 / 考试 / 排名）：学生专属接口对教师账号
  // 一律报错，徒增无效请求与日志噪音；课表预热保留（教师课表同样需要）。
  const teacherMode = isTeacherRoleValue(readLoginRole())
  const skipSemesterRankingWarmup = options?.skipSemesterRankingWarmup !== false
  const semesters = skipSemesterRankingWarmup ? [] : await fetchSemestersForSync(sid)
  const isCurrent = options.isCurrent ?? (() => true)
  if (!isCurrent()) return []
  let authoritativeGrades: unknown[] | null = null
  if (!teacherMode) {
    try {
      if (!grades.length) {
        const gradeRes = await axios.post(`${API_BASE}/v2/quick_fetch`, { student_id: sid })
        if (!isCurrent()) return []
        const gradeData = asRecord(gradeRes?.data)
        if (gradeData.success && Array.isArray(gradeData.data)) {
          grades = gradeData.data as unknown[]
          authoritativeGrades = grades
        }
      } else {
        authoritativeGrades = grades
      }
    } catch {
      // ignore
    }
  }
  if (!isCurrent()) return []
  if (!teacherMode) {
    try {
      const studentInfoRes = await axios.post(`${API_BASE}/v2/student_info`, { student_id: sid })
      if (!isCurrent()) return []
      if (asRecord(studentInfoRes?.data).success) {
        setCachedData(`studentinfo:${sid}`, studentInfoRes.data)
        setCachedData(`student_info:${sid}`, studentInfoRes.data)
      }
    } catch {
      // ignore
    }
  }
  if (!isCurrent()) return []
  try {
    const scheduleRes = await axios.post(`${API_BASE}/v2/schedule/query`, { student_id: sid })
    if (!isCurrent()) return []
    const scheduleData = asRecord(scheduleRes?.data)
    if (scheduleData.success) {
      setCachedData(`schedule:${sid}`, scheduleRes.data)
      const sem = toSafeText(asRecord(scheduleData.meta).semester)
      if (sem) {
        setCachedData(`schedule:${sid}:${sem}`, scheduleRes.data)
      }
    }
  } catch {
    // ignore
  }
  if (!isCurrent()) return []
  if (!teacherMode) {
    try {
      const examRes = await axios.post(`${API_BASE}/v2/exams`, { student_id: sid, semester: '' })
      if (!isCurrent()) return []
      if (asRecord(examRes?.data).success) {
        setCachedData(`exams:${sid}:current`, examRes.data)
      }
    } catch {
      // ignore
    }
  }
  if (!isCurrent()) return []
  if (!teacherMode) {
    try {
      const allRankingRes = await axios.post(`${API_BASE}/v2/ranking`, { student_id: sid, semester: '' })
      if (!isCurrent()) return []
      if (asRecord(allRankingRes?.data).success) {
        setCachedData(`ranking:${sid}`, allRankingRes.data)
        setCachedData(`ranking:${sid}:all`, allRankingRes.data)
      }
      if (skipSemesterRankingWarmup) {
        pushDebugLog('CloudSync', `跳过分学期排名预热 student=${sid} semesters=${semesters.length}`, 'debug')
      }
    } catch {
      // ignore
    }
  }
  if (!isCurrent()) return []
  // 有教务权威列表（含空数组）时整表替换；否则仅用本地缓存拼快照（离线）。
  // 必须用 != null 判断：[] 为 truthy 但 empty authority 也应 clear，不能走并集回退。
  const gradesSnapshot = authoritativeGrades != null
    ? replaceAuthoritativeGradeCaches(sid, authoritativeGrades)
    : buildGradeSnapshot(sid)
  pushDebugLog(
    'CloudSync',
    `学业缓存预热完成 student=${sid} semesters=${semesters.length} grades=${gradesSnapshot.all.length} authoritative=${authoritativeGrades != null ? 1 : 0}`,
    'debug'
  )
  return authoritativeGrades != null ? authoritativeGrades : (gradesSnapshot.all || grades)
}
