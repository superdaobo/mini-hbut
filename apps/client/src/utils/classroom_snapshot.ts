import { classroomRoleFromMeta, normalizeClassroomMeta } from './classroom_result.js'

export const CLASSROOM_SNAPSHOT_SCHEMA = 1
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
  return {
    student_id: sid, role, filters: raw.filters, current_meta: normalizeClassroomMeta(raw.current_meta),
    classrooms: raw.classrooms.filter(isRecord), sync_time: String(raw.sync_time || ''),
    offline: raw.offline === true, updated_at: new Date(time).toISOString(), timestamp: time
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
