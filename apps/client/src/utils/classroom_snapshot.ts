import { buildClassroomQueryPayload, classroomRoleFromMeta, normalizeClassroomMeta } from './classroom_result.js'

export const CLASSROOM_SNAPSHOT_SCHEMA = 1
export const CLASSROOM_SNAPSHOT_FRESH_MS = 60_000

/** 周次留空代表本周，过了本地午夜，即使只过去几秒也不能复用昨天的判断。 */
export function remainingClassroomTime(timestamp: number, now: number) {
  const age = now - timestamp
  if (!Number.isFinite(age) || age < 0 || timestamp <= 0) return 0
  const tomorrow = new Date(timestamp)
  tomorrow.setHours(24, 0, 0, 0)
  return Math.max(0, Math.min(CLASSROOM_SNAPSHOT_FRESH_MS - age, tomorrow.getTime() - now))
}

export type ClassroomRole = 'student' | 'teacher'
type Fields = Record<string, unknown>
const isRecord = (input: unknown): input is Fields =>
  !!input && typeof input === 'object' && !Array.isArray(input)

export function buildClassroomSnapshotKey(studentId: string) {
  const sid = String(studentId || '').trim()
  return sid ? `hbu_classroom_snapshot_v1:${sid}` : ''
}

/** 兼容曾只记录 filter_mode 的快照。不能证明所属角色的旧记录不再复用。 */
export function parseClassroomSnapshot(raw: unknown, studentId: string, role: ClassroomRole) {
  const sid = studentId.trim()
  if (!sid || !isRecord(raw) || raw.schema_version !== CLASSROOM_SNAPSHOT_SCHEMA ||
    raw.student_id !== sid || !Array.isArray(raw.classrooms) ||
    !isRecord(raw.current_meta) || !isRecord(raw.filters)) return null

  const declared = classroomRoleFromMeta(raw.current_meta)
  if ((raw.role || declared) !== role || (declared && declared !== role)) return null
  const time = typeof raw.updated_at === 'string' ? Date.parse(raw.updated_at) : NaN
  if (!Number.isFinite(time) || time <= 0) return null
  const offline = raw.offline === true
  const payload = buildClassroomQueryPayload({ filters: raw.filters, studentId: sid })
  const meta = normalizeClassroomMeta(raw.current_meta, { rooms: raw.classrooms, offline, payload })
  return {
    student_id: sid, role, filters: raw.filters, current_meta: meta,
    classrooms: raw.classrooms.filter(isRecord), sync_time: String(raw.sync_time || ''),
    offline, updated_at: new Date(time).toISOString(), timestamp: time
  }
}

export function readClassroomSnapshotFor(studentId: string, role: ClassroomRole) {
  const key = buildClassroomSnapshotKey(studentId)
  if (!key) return null
  try {
    const value = localStorage.getItem(key)
    return value ? parseClassroomSnapshot(JSON.parse(value), studentId, role) : null
  } catch {
    return null
  }
}

export type ClassroomSnapshot = NonNullable<ReturnType<typeof parseClassroomSnapshot>>
