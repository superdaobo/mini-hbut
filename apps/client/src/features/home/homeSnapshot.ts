import { examWindow, type ExamTime } from '../../domain/examTime'
import { formatLocalDateKey } from '../../domain/civilDate'
import { dormLayers, meterCacheKey, meterReading } from '../../domain/electricity'
import { normalizeGradeRecords } from '../../domain/grades'
import { readExactCachedData } from '../../utils/api'
import { isVerifiedFree } from '../../utils/classroom_result.js'
import { readClassroomSnapshotFor, remainingClassroomTime, type ClassroomRole } from '../../utils/classroom_snapshot'
import { powerStateKeyFor, readJSON, snapshotKeyFor } from '../../utils/notify_center_util'
import { readDorm } from '../../utils/dorm_selection'
import { usageEstimate, type UsageEstimate } from '../electricity/meterHistory'
import { compareSemesterDesc, getPreferredSemesterFast } from '../../utils/semester.js'
import { isTestAccountStudentId, TEST_ACCOUNT } from '../../utils/test_account.js'
import { resolveTestAccountCachePayload } from '../../utils/test_account_fixtures.js'
import { liveDeadlines, readStudyDeadlines, type StudyDeadline } from '../../utils/study_deadlines'

const hour = 3600000
const day = 24 * hour
type Fields = Record<string, unknown>
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const fields = (v: unknown): Fields => v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {}
export const fresh = (at: number, now: number, ttl: number) =>
  Number.isFinite(at) && at > 0 && at <= now && now - at < ttl

interface Cached { data: Fields; timestamp: number }
type Reader = (key: string) => Cached | null
export type HomeExam = ExamTime & { name: string; location: string }
export type HomeMeter = {
  kind: 'light' | 'ac'
  estimate?: UsageEstimate | null
  quantity: number | null
  balance: number | null
  timestamp: number
}

export interface HomeSnapshot {
  demo: boolean
  deadlines: StudyDeadline[]
  exams: HomeExam[]
  agendaEntries?: HomeExam[]
  examAt: number
  examsComplete?: boolean
  meters: HomeMeter[]
  gradeUpdateAt: number
  grades: Array<{ name: string; term: string; score: string; point: string }>
  gradeAt: number
  rooms: { day: string; periods: string; names: string[]; timestamp: number } | null
}

export interface HomeScope {
  sid: string
  role: ClassroomRole
  demo: boolean
  allowed: ReadonlySet<string>
}

const empty = (demo: boolean): HomeSnapshot => ({
  demo, deadlines: [], exams: [], examAt: 0, meters: [], gradeUpdateAt: 0, grades: [], gradeAt: 0, rooms: null
})

// 同一表可能先后由手动查询和后台巡检更新。分别比较各表的采集时间，不把缺失值补成零。
function readMeters(sid: string, demo: boolean, read: Reader, now: number) {
  const result: HomeMeter[] = []
  const add = (kind: HomeMeter['kind'], key: string, state: Fields = {}) => {
    const input = read(key)
    const at = Date.parse(text(state.updated_at))
    const power = input?.data
    const primary = input && power?.success === true && fresh(input.timestamp, now, day) ? input : null
    const backup = {
      quantity: meterReading(kind === 'ac' ? state.ac_quantity : state.last_quantity),
      balance: meterReading(kind === 'ac' ? state.ac_balance : state.last_balance)
    }
    if (fresh(at, now, day) && at > (primary?.timestamp || 0) &&
        (backup.quantity !== null || backup.balance !== null)) {
      result.push({ kind, ...backup, timestamp: at, estimate: usageEstimate(key, backup.quantity, at, now) })
    } else if (primary) {
      const quantity = meterReading(primary.data.quantity)
      const balance = meterReading(primary.data.balance)
      if (quantity !== null || balance !== null) result.push({
        kind, quantity, balance, timestamp: primary.timestamp,
        estimate: primary.data.offline ? null : usageEstimate(key, quantity, primary.timestamp, now)
      })
    }
  }
  const selected = readDorm(sid, demo)
  if (demo && !selected) {
    add('light', `electricity:${sid}:light`)
    add('ac', `electricity:${sid}:dy1-ac3-302`)
    return result
  }
  if (!selected) return result
  const { path, acRoom } = selected
  const [area, building, layer, room] = path
  const { lightLayerId, acLayerId } = dormLayers(layer)
  if (!lightLayerId) return result
  const state = demo ? {} : fields(readJSON(powerStateKeyFor(sid, path.join('-'))))
  add('light', meterCacheKey(sid, area, building, lightLayerId, room), state)
  if (acLayerId && acRoom) {
    add('ac', meterCacheKey(sid, area, building, acLayerId, acRoom), state.is_dual === true ? state : {})
  }
  return result
}

function readRooms(sid: string, role: ClassroomRole, demo: boolean, read: Reader) {
  if (!demo && typeof navigator !== 'undefined' && navigator.onLine === false) return null
  const fixture = demo ? read(`classroom:${sid}:demo`) : null
  const snapshot = demo ? null : readClassroomSnapshotFor(sid, role)
  const meta = fields(fixture?.data.meta ?? snapshot?.current_meta)
  const rooms = fixture?.data.data ?? snapshot?.classrooms
  const day = text(meta.date_iso)
  const periods = text(meta.periods_str)
  if (!day || !periods || !Array.isArray(rooms) || !isVerifiedFree(meta) ||
      (role === 'teacher' && meta.filters_applied !== true)) return null
  const names = rooms.map(room => text(fields(room).name)).filter(Boolean).slice(0, 3)
  if (!names.length) return null
  return { day, periods, names, timestamp: fixture?.timestamp ?? snapshot?.timestamp ?? 0 }
}

/** 首页只读取焦点需要的轻量快照。进入搜索时才读取成绩列表和教室，输入时完全复用内存。 */
export function readHomeSnapshot(scope: HomeScope, search: boolean, now: number): HomeSnapshot {
  const { allowed, role } = scope
  const demo = scope.demo || isTestAccountStudentId(scope.sid)
  const result = empty(demo)
  if (!scope.sid.trim()) return result
  const sid = demo ? TEST_ACCOUNT.studentId : scope.sid.trim()
  const read: Reader = demo
    ? key => ({ data: fields(resolveTestAccountCachePayload(key)), timestamp: now })
    : key => readExactCachedData<Fields>(key)

  if (role === 'student' && allowed.has('chaoxing_hub')) {
    result.deadlines = readStudyDeadlines(sid, demo, now)
  }
  if (allowed.has('exams')) {
    const semester = demo ? '' : getPreferredSemesterFast(new Date(now))
    const valid = (entry: Cached | null): entry is Cached => !!entry && entry.data?.success === true &&
      !entry.data.noCache && Array.isArray(entry.data.data) && entry.timestamp >= 0 && entry.timestamp <= now
    const exact = semester ? read(`exams:${sid}:${semester}`) : null
    const latest = read(`exams:${sid}:current`)
    const cached = [exact, latest].filter(valid).filter(entry => fresh(entry.timestamp, now, 7 * day))
      .sort((a, b) => b.timestamp - a.timestamp)[0]
    // 日程优先使用与课表同学期的缓存，保留今天已结束的考试。提醒只使用近期的未结束记录。
    const schedule = valid(exact) && fresh(exact.timestamp, now, 7 * day) ? exact : cached
    if (schedule) result.agendaEntries = []
    if (cached) {
      result.examAt = cached.timestamp
      result.examsComplete = true
    }
    for (const entry of new Set([schedule, cached])) {
      if (!entry || !Array.isArray(entry.data.data)) continue
      for (const value of entry.data.data) {
        const exam = fields(value)
        const time = examWindow(exam.exam_date, exam.exam_time)
        const name = text(exam.course_name)
        if (!time || !name) {
          if (!time || time.end > now) result.examsComplete = false
          continue
        }
        const item = { ...time, name, location: text(exam.location) }
        if (entry === schedule) result.agendaEntries?.push(item)
        if (entry === cached && time.end > now) result.exams.push(item)
      }
    }
    result.exams.sort((a, b) => a.start - b.start)
  }
  if (allowed.has('electricity')) result.meters = readMeters(sid, demo, read, now)
  if (allowed.has('grades')) {
    const snapshot = demo ? {} : fields(readJSON(snapshotKeyFor(sid)))
    const grades = fields(snapshot.grades)
    if (snapshot.studentId === sid && !snapshot.skipped && grades.success === true && grades.changed === true) {
      const at = Date.parse(text(snapshot.checkedAt))
      if (fresh(at, now, day)) result.gradeUpdateAt = at
    }
    const cached = search ? read(`grades:${sid}`) : null
    if (cached?.data?.success && fresh(cached.timestamp, now, 30 * day)) {
      result.gradeAt = cached.timestamp
      result.grades = normalizeGradeRecords(cached.data.data)
        .filter(item => item.course_name && item.course_name !== '-' && item.final_score !== '-')
        .sort((a, b) => compareSemesterDesc(a.term, b.term))
        .map(item => ({ name: item.course_name, term: item.term, score: item.final_score,
          point: item.gradePoint !== null && !item.gradePointEstimated ? item.gradePointText : '' }))
    }
  }
  if (search && allowed.has('classroom')) result.rooms = readRooms(sid, role, demo, read)
  return result
}

/** 常驻或跨日的页面只重算时间边界，无须每分钟重新打开缓存。 */
export function currentHomeSnapshot(snapshot: HomeSnapshot, now: number): HomeSnapshot {
  const rooms = snapshot.rooms
  const hasExamData = fresh(snapshot.examAt, now, 7 * day)
  return {
    ...snapshot,
    deadlines: liveDeadlines(snapshot.deadlines, now),
    examAt: hasExamData ? snapshot.examAt : 0,
    examsComplete: hasExamData && snapshot.examsComplete === true,
    exams: hasExamData ? snapshot.exams.filter(exam => exam.end > now) : [],
    grades: fresh(snapshot.gradeAt, now, 30 * day) ? snapshot.grades : [],
    gradeUpdateAt: fresh(snapshot.gradeUpdateAt, now, day) ? snapshot.gradeUpdateAt : 0,
    meters: snapshot.meters.filter(meter => fresh(meter.timestamp, now, day)).map(meter =>
      meter.estimate && meter.estimate.until <= now ? { ...meter, estimate: null } : meter
    ),
    rooms: rooms && (snapshot.demo || (rooms.day === formatLocalDateKey(new Date(now)) &&
      remainingClassroomTime(rooms.timestamp, now) > 0)) ? rooms : null
  }
}
