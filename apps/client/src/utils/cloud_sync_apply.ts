/**
 * cloud_sync_apply：将云端数据应用到本地——自定义课表替换、设置快照与学业缓存回写。
 */
import axios from './axios_adapter.js'
import { setCachedData } from './api.js'
import { applyAppSettingsSnapshot } from './app_settings'
import {
  deriveGradeSemester,
  extractRankingObject,
  makeGradeFingerprint,
  mergeCustomCourseSemesters,
  normalizeExamItem,
  normalizePersonalInfoPayload,
  normalizeSchedulePayload,
  replaceAuthoritativeGradeCaches
} from './cloud_sync_snapshot.js'
import {
  API_BASE,
  fetchSemestersForSync,
  normalizeSemesterFromText,
  toArrayOfObjects,
  toSafeText
} from './cloud_sync_storage.js'
import { asRecord } from './cloud_sync_transport.js'
import { isTeacherRoleValue, readLoginRole } from './login_role.js'
import { applyFontSettingsSnapshot } from './font_settings'
import { normalizeSemesterList } from './semester.js'
import { applyUiSettingsSnapshot } from './ui_settings'

export const replaceCustomCourses = async (
  studentId: unknown,
  bySemester: unknown,
  isCurrent = () => true
): Promise<{ deleted: number; added: number; semesters: number }> => {
  const sid = toSafeText(studentId)
  if (!sid) return { deleted: 0, added: 0, semesters: 0 }
  const nextMap = mergeCustomCourseSemesters(bySemester)
  const remoteSemesters = Object.keys(nextMap)
  const localSemesters = await fetchSemestersForSync(sid)
  const semesters = normalizeSemesterList([...new Set([...remoteSemesters, ...localSemesters])]).map(
    (item) => toSafeText(typeof item === 'string' ? item : (item as { value?: unknown })?.value)
  )

  let deleted = 0
  let added = 0
  for (const semester of semesters) {
    if (!isCurrent()) break
    let existing: unknown[] = []
    try {
      const listRes = await axios.post(`${API_BASE}/v2/schedule/custom/list`, {
        student_id: sid,
        semester
      })
      const listData = asRecord(listRes?.data)
      if (listData.success) {
        existing = Array.isArray(listData.data) ? (listData.data as unknown[]) : []
      }
    } catch {
      existing = []
    }

    // 本地同一学期先删后加，开始前核验一次，中途停止会留下残缺课表。
    if (!isCurrent()) break
    for (const item of existing) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      const sourceId = toSafeText(raw?.source_id || raw?.id)
      if (!sourceId) continue
      try {
        const delRes = await axios.post(`${API_BASE}/v2/schedule/custom/delete`, {
          student_id: sid,
          semester,
          course_id: sourceId,
          mode: 'all'
        })
        if (asRecord(delRes?.data).success) {
          deleted += 1
        }
      } catch {
        // ignore single delete error
      }
    }

    const nextCourses = Array.isArray(nextMap[semester]) ? nextMap[semester] : []
    for (const item of nextCourses) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      try {
        const addRes = await axios.post(`${API_BASE}/v2/schedule/custom/add`, {
          student_id: sid,
          semester,
          name: raw.name,
          teacher: raw.teacher || '',
          room: raw.room || '',
          weekday: raw.weekday,
          period: raw.period,
          djs: raw.djs,
          weeks: raw.weeks
        })
        if (asRecord(addRes?.data).success) {
          added += 1
        }
      } catch {
        // ignore single add error
      }
    }
  }

  return {
    deleted,
    added,
    semesters: semesters.length
  }
}

/**
 * 用云端个人日程快照原子替换当前账号本地 personal_events。
 *
 * 是否调用本函数由 cloud_sync.ts 根据 section 是否存在决定：
 * - section 缺失：不调用，保留本地（兼容 schema v4 及更早云数据）
 * - section 存在且 []：调用并清空当前账号
 * - section 存在且有数据：后端逐条校验后事务替换
 */
export const replacePersonalEvents = async (
  studentId: unknown,
  events: unknown,
  expectedRevision?: string
): Promise<{ replaced: number; conflict?: boolean }> => {
  const sid = toSafeText(studentId)
  if (!sid) return { replaced: 0 }
  if (!Array.isArray(events)) {
    throw new Error('云端个人日程数据格式无效')
  }
  const res = await axios.post(`${API_BASE}/v2/schedule/event/replace-all`, {
    student_id: sid,
    events,
    ...(expectedRevision ? { expected_revision: expectedRevision } : {})
  })
  const data = asRecord(res?.data)
  if (data.conflict === true) return { replaced: 0, conflict: true }
  if (!data.success) {
    throw new Error(toSafeText(data.error) || '恢复个人日程失败')
  }
  const replaced = Number(data.replaced)
  return {
    replaced: Number.isFinite(replaced) && replaced >= 0 ? replaced : events.length
  }
}

export const applySettingsFromCloud = async (
  settings: unknown,
  isCurrent = () => true
): Promise<{ app: boolean; ui: boolean; font: boolean }> => {
  if (!isCurrent()) return { app: false, ui: false, font: false }
  const payload = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const appSettingsRaw = payload?.app
  const uiSettingsRaw = payload?.ui
  const fontSettingsRaw = payload?.font
  if (appSettingsRaw && typeof appSettingsRaw === 'object') {
    applyAppSettingsSnapshot(appSettingsRaw)
  }
  if (uiSettingsRaw && typeof uiSettingsRaw === 'object') {
    applyUiSettingsSnapshot(uiSettingsRaw)
  }
  if (fontSettingsRaw && typeof fontSettingsRaw === 'object') {
    await applyFontSettingsSnapshot(fontSettingsRaw, isCurrent)
  }
  return {
    app: !!appSettingsRaw,
    ui: !!uiSettingsRaw,
    font: !!fontSettingsRaw
  }
}

export interface AcademicApplyResult {
  gradesCached: boolean
  rankingCached: boolean
  personalInfoCached: boolean
  scheduleMetaApplied: boolean
  scheduleCacheWrites: number
  scheduleSemesters: string[]
}

/** 云端学业快照里属于「学生专属」的字段；教师端同步时必须摘除。 */
const STUDENT_ACADEMIC_KEYS = [
  'grades',
  'grades_all',
  'grades_by_semester',
  'ranking',
  'ranking_all',
  'ranking_by_semester',
  'exams',
  'personal_info',
  'profile'
]

/** 摘除学生专属学业字段（返回浅拷贝，不修改入参）。 */
const omitStudentAcademicKeys = (
  data: Record<string, unknown>
): Record<string, unknown> => {
  const copy: Record<string, unknown> = { ...data }
  for (const key of STUDENT_ACADEMIC_KEYS) {
    delete copy[key]
  }
  return copy
}

const restoreExamCaches = (sid: string, exams: unknown): void => {
  const snapshot = asRecord(exams)
  const bySemester = asRecord(snapshot.by_semester)
  const lists = new Map<string, unknown[]>()
  for (const [key, list] of Object.entries(bySemester)) {
    const semester = key === 'current' ? key : normalizeSemesterFromText(key)
    if (semester && Array.isArray(list)) lists.set(semester, list)
  }
  // 旧备份只有平铺列表，按条目自带学期分组；平铺空数组不能证明哪个学期为空。
  if (Object.keys(bySemester).length === 0) {
    const legacyList = Array.isArray(exams) ? exams : snapshot.all
    for (const item of toArrayOfObjects(legacyList)) {
      const semester = normalizeSemesterFromText(item.semester || item.xnxq) || 'current'
      const list = lists.get(semester) || []
      list.push(item)
      lists.set(semester, list)
    }
  }
  for (const [semester, list] of lists) {
    const normalized = list.map((exam) => normalizeExamItem(exam, semester))
    if (normalized.some((exam) => exam === null)) continue
    setCachedData(`exams:${sid}:${semester}`, { success: true, data: normalized, offline: true })
  }
}

export const applyAcademicFromCloud = (
  studentId: unknown,
  academic: unknown
): AcademicApplyResult => {
  const sid = toSafeText(studentId)
  const empty = {
    gradesCached: false,
    rankingCached: false,
    personalInfoCached: false,
    scheduleMetaApplied: false,
    scheduleCacheWrites: 0,
    scheduleSemesters: [] as string[]
  }
  if (!sid || !academic || typeof academic !== 'object') {
    return empty
  }
  const rawData = academic as Record<string, unknown>
  // 教师端不同步学业数据（成绩 / 排名 / 学籍）：这些是学生专属数据，教师账号既取不到
  // 也没有意义（契约见 config/role_capabilities.js）。课表元信息与课表缓存仍然同步
  // —— 教师课表同样需要它们。做法是在进入既有逻辑前把学生专属字段摘掉，
  // 让下方的 `if` 守卫自然跳过，不改动任何既有分支。
  const data = isTeacherRoleValue(readLoginRole())
    ? omitStudentAcademicKeys(rawData)
    : rawData
  restoreExamCaches(sid, data.exams)

  let gradesCached = false
  let rankingCached = false
  let personalInfoCached = false
  let scheduleMetaApplied = false
  let scheduleCacheWrites = 0
  const scheduleSemesters: string[] = []
  const mergedGrades: Array<Record<string, unknown>> = []
  const gradeSeen = new Set<string>()
  const addGradeItems = (list: unknown[] = [], fallbackSemester = ''): void => {
    toArrayOfObjects(list).forEach((item) => {
      const sem = deriveGradeSemester(item, fallbackSemester)
      const fp = makeGradeFingerprint(item, sem)
      if (gradeSeen.has(fp)) return
      gradeSeen.add(fp)
      mergedGrades.push(item)
    })
  }

  const gradesBySemester = data?.grades_by_semester
  if (gradesBySemester && typeof gradesBySemester === 'object' && !Array.isArray(gradesBySemester)) {
    Object.entries(gradesBySemester as Record<string, unknown>).forEach(([semester, list]) => {
      const sem = normalizeSemesterFromText(semester)
      const gradeList = toArrayOfObjects(list)
      if (!sem || !gradeList.length) return
      addGradeItems(gradeList, sem)
      gradesCached = true
    })
  }

  const grades = Array.isArray(data?.grades)
    ? (data.grades as unknown[])
    : (Array.isArray(data?.grades_all) ? (data.grades_all as unknown[]) : [])
  addGradeItems(grades)
  // 云端学业含成绩字段时整表替换本地前缀：不与脏分片并集、也不残留已删除条目。
  // 后续 primeAcademicCaches 若拿到教务权威列表会再次覆盖。
  const hasCloudGradesPayload =
    Array.isArray(data?.grades) ||
    Array.isArray(data?.grades_all) ||
    (
      gradesBySemester &&
      typeof gradesBySemester === 'object' &&
      !Array.isArray(gradesBySemester) &&
      Object.keys(gradesBySemester as Record<string, unknown>).length > 0
    )
  if (hasCloudGradesPayload) {
    replaceAuthoritativeGradeCaches(sid, mergedGrades)
    gradesCached = true
  }

  const rankingBySemester = data?.ranking_by_semester
  if (rankingBySemester && typeof rankingBySemester === 'object' && !Array.isArray(rankingBySemester)) {
    Object.entries(rankingBySemester as Record<string, unknown>).forEach(([semester, payload]) => {
      const sem = normalizeSemesterFromText(semester) || (toSafeText(semester) || 'all')
      const rankingObj = extractRankingObject(payload)
      if (!sem || !rankingObj) return
      setCachedData(`ranking:${sid}:${sem}`, { success: true, data: rankingObj })
      if (sem === 'all') {
        setCachedData(`ranking:${sid}`, { success: true, data: rankingObj })
      }
      rankingCached = true
    })
  }

  const currentRanking = extractRankingObject(data?.ranking) || extractRankingObject(data?.ranking_all)
  if (currentRanking) {
    setCachedData(`ranking:${sid}`, { success: true, data: currentRanking })
    rankingCached = true
  }

  const personalInfo = normalizePersonalInfoPayload(data?.personal_info || data?.profile, sid)
  if (personalInfo) {
    const payload = { success: true, data: personalInfo }
    setCachedData(`studentinfo:${sid}`, payload)
    setCachedData(`student_info:${sid}`, payload)
    personalInfoCached = true
  }

  const scheduleMeta = data?.schedule_meta
  if (scheduleMeta && typeof scheduleMeta === 'object') {
    try {
      localStorage.setItem('hbu_schedule_meta', JSON.stringify(scheduleMeta))
      scheduleMetaApplied = true
    } catch {
      // ignore
    }
  }

  const bySemester = (data?.schedule as Record<string, unknown> | undefined)?.by_semester
  if (bySemester && typeof bySemester === 'object' && !Array.isArray(bySemester)) {
    for (const [semester, rawPayload] of Object.entries(bySemester as Record<string, unknown>)) {
      const sem = toSafeText(semester)
      if (!sem) continue
      const normalized = normalizeSchedulePayload(rawPayload, sem)
      if (!normalized) continue
      setCachedData(`schedule:${sid}:${sem}`, normalized)
      scheduleCacheWrites += 1
      scheduleSemesters.push(sem)
    }
  }

  return {
    gradesCached,
    rankingCached,
    personalInfoCached,
    scheduleMetaApplied,
    scheduleCacheWrites,
    scheduleSemesters: normalizeSemesterList(scheduleSemesters).map((item) =>
      toSafeText(typeof item === 'string' ? item : (item as { value?: unknown })?.value)
    )
  }
}
