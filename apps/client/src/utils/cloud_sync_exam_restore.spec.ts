import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyAcademicFromCloud } from './cloud_sync_apply.js'
import { buildAcademicSnapshot } from './cloud_sync_snapshot.js'
import { readCacheEntry } from './cloud_sync_storage.js'

const sid = '2024000000'
const historicalTerm = '2025-2026-2'
const currentKey = `exams:${sid}:current`
const termKey = `exams:${sid}:${historicalTerm}`
const exam = { course_name: '课程 A', exam_date: '2026-12-12' }

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
    removeItem: (name: string) => values.delete(name)
  })
})
afterEach(() => vi.unstubAllGlobals())

it('恢复当前安排与显式为空的学期，并保留它们的备份语义', () => {
  applyAcademicFromCloud(sid, { exams: { by_semester: { current: [exam], [historicalTerm]: [] } } })
  expect(readCacheEntry(currentKey)?.data).toMatchObject({ data: [exam], offline: true })
  expect(readCacheEntry(termKey)?.data).toMatchObject({ data: [], offline: true })
  expect(buildAcademicSnapshot(sid).exams).toMatchObject({
    by_semester: { current: [exam], [historicalTerm]: [] }
  })
})

it('旧版平铺考试按学期恢复，缺失或无效数据保留已有缓存', () => {
  applyAcademicFromCloud(sid, { exams: [ { ...exam, semester: historicalTerm } ] })
  expect(readCacheEntry(currentKey)).toBeNull()
  applyAcademicFromCloud(sid, {})
  applyAcademicFromCloud(sid, { exams: { by_semester: { [historicalTerm]: [{}] } } })
  expect(readCacheEntry(termKey)?.data).toMatchObject({ data: [exam] })
})
