import { describe, expect, it } from 'vitest'
import { buildClassroomSnapshotKey, parseClassroomSnapshot, remainingClassroomTime } from './classroom_snapshot'

const valid = {
  schema_version: 1, student_id: 'A', role: 'teacher', updated_at: '2026-03-11T10:15:00+08:00',
  filters: { week: 3 }, current_meta: { availability: 'resource_catalog' }, classrooms: [{ room_name: '101' }]
}

describe('空教室快照', () => {
  it('不重置原始快照时钟，过午夜或本机时钟回拨都失效', () => {
    const at = new Date(2026, 8, 20, 23, 59, 30).getTime()
    expect(remainingClassroomTime(at, at)).toBe(30_000)
    expect(remainingClassroomTime(at, at + 30_000)).toBe(0)
    expect(remainingClassroomTime(at, at - 1)).toBe(0)
    expect(remainingClassroomTime(NaN, at)).toBe(0)
  })

  it('保留离线结果的教室名称，撤回空闲语义', () => {
    const snapshot = { ...valid, current_meta: { availability: 'period_free', week: 3 }, offline: true }
    const restored = parseClassroomSnapshot(snapshot, 'A', 'teacher')
    expect(restored?.current_meta.availability).toBe('unknown')
    expect(restored?.classrooms).toEqual(valid.classrooms)
  })
  it('只有匹配身份才能取回结果，保留采集时间和结果类型', () => {
    const result = parseClassroomSnapshot(valid, 'A', 'teacher')
    expect(result?.role).toBe('teacher')
    expect(result?.current_meta.availability).toBe('resource_catalog')
    expect(result?.timestamp).toBe(Date.parse(valid.updated_at))
    expect(parseClassroomSnapshot(valid, 'B', 'teacher')).toBeNull()
    expect(parseClassroomSnapshot(valid, 'A', 'student')).toBeNull()
    expect(buildClassroomSnapshotKey('   ')).toBe('')
    expect(buildClassroomSnapshotKey(' A ')).toBe('hbu_classroom_snapshot_v1:A')
  })

  it('兼容服务端明确标注身份的旧结果，但拒绝相互冲突的字段', () => {
    const legacy = { ...valid, role: '', current_meta: { filter_mode: 'student_period_query' } }
    expect(parseClassroomSnapshot(legacy, 'A', 'student')?.role).toBe('student')
    expect(parseClassroomSnapshot({ ...legacy, role: 'teacher' }, 'A', 'teacher')).toBeNull()
  })

  it.each([{ role: '' }, { schema_version: 2 }, { filters: null }, { classrooms: null },
    { updated_at: 'bad' }, { current_meta: [] }])('拒绝不可信快照 %o', (patch) => {
    expect(parseClassroomSnapshot({ ...valid, ...patch }, 'A', 'teacher')).toBeNull()
  })
})
