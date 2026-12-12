// src/utils/widget_bridge.spec.ts
// #759：Widget 快照周次重算与「真实周优先」单测
//
// 覆盖：
// 1. tryWriteSnapshotFromCache：跨天触发时用开学锚点重算周次（不再信任前一天缓存的 current_week）
// 2. tryWriteSnapshotFromCache：无锚点时回退 meta.current_week；均缺失时回退 1
// 3. tryWriteSnapshotFromCache：snapshot.date/weekday 始终按当下时间重算
// 4. afterScheduleRefresh：meta.current_week 可用 → 用真实周；缺失 → 退回 selectedWeek

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/platform/capacitor/widget', () => ({
  writeSnapshotWithRetry: vi.fn(async () => {}),
  clearSnapshot: vi.fn(async () => {}),
  writeElectricitySnapshot: vi.fn(async () => {}),
  writeExamSnapshot: vi.fn(async () => {}),
  writeWidgetThemeColor: vi.fn(async () => {}),
  writeThemeMode: vi.fn(async () => {}),
  requestRefresh: vi.fn(async () => {})
}))

vi.mock('@/platform/native', () => ({
  isTauriRuntime: vi.fn(() => false),
  invokeNative: vi.fn(async () => ({}))
}))

vi.mock('./api.js', () => ({
  getCacheKey: (key: string) => `ck:${key}`
}))

vi.mock('./debug_logger', () => ({
  pushDebugLog: vi.fn()
}))

import {
  afterScheduleRefresh, tryWriteSnapshotFromCache, writeWidgetThemeMode,
  writeElectricityToWidget, writeExamToWidget
} from './widget_bridge'
import {
  writeSnapshotWithRetry, writeThemeMode, writeElectricitySnapshot, writeExamSnapshot
} from '@/platform/capacitor/widget'
import { getCacheKey } from './api.js'
import { removeOfficialCourseFromSchedule, restoreOfficialCourseToSchedule } from './schedule_visibility'

const mockWrite = vi.mocked(writeSnapshotWithRetry)
const mockWriteThemeMode = vi.mocked(writeThemeMode)

// ─── localStorage stub（node 环境无全局 localStorage） ──────────────────────

const storageMap = new Map<string, string>()
const stubStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value))
  },
  removeItem: (key: string) => {
    storageMap.delete(key)
  },
  clear: () => storageMap.clear()
}
vi.stubGlobal('localStorage', stubStorage)

const SID = '2510231106'

/** 写入课表缓存（结构与 schedule_prefetch 写入一致：{ data: { data: [...] } }） */
const seedScheduleCache = (courses: unknown[]) => {
  storageMap.set(getCacheKey(`schedule:${SID}`), JSON.stringify({ data: { data: courses } }))
}

/** 写入课表 meta */
const seedMeta = (meta: Record<string, unknown>) => {
  storageMap.set('hbu_schedule_meta', JSON.stringify(meta))
}

const lastSnapshot = () => {
  const calls = mockWrite.mock.calls
  expect(calls.length, 'writeSnapshotWithRetry 应被调用').toBeGreaterThan(0)
  return calls[calls.length - 1]![0] as {
    date: string
    weekday: number
    week_index: number
    courses: unknown[]
    schedule_index?: {
      start_date?: string
      base_date: string
      base_week_index: number
      total_weeks: number
      days: Array<{ week_index: number; weekday: number; courses: unknown[] }>
    }
  }
}

beforeEach(() => {
  storageMap.clear()
  mockWrite.mockClear()
  mockWriteThemeMode.mockClear()
})

describe('#1029 Widget 电费与考试数据边界', () => {
  it('演示账号不读取正式课表快照或下发模拟的课表、电费和考试', async () => {
    storageMap.set('hbu_test_account_session', '1')
    vi.mocked(writeElectricitySnapshot).mockClear()
    vi.mocked(writeExamSnapshot).mockClear()
    seedScheduleCache([{ name: 'fixture' }])
    await tryWriteSnapshotFromCache(SID)
    await afterScheduleRefresh(SID, { data: [] }, { selectedWeek: 8 })
    await writeElectricityToWidget({ quantity: 12 })
    await writeExamToWidget({ exams: [] })
    expect(mockWrite).not.toHaveBeenCalled()
    expect(writeElectricitySnapshot).not.toHaveBeenCalled()
    expect(writeExamSnapshot).not.toHaveBeenCalled()
  })

  it('电费缺失/非法/负值不向 Android 写入伪 0 度', async () => {
    const write = vi.mocked(writeElectricitySnapshot)
    write.mockClear()
    await writeElectricityToWidget({ quantity: NaN })
    await writeElectricityToWidget({ quantity: -1 })
    expect(write).not.toHaveBeenCalled()
    await writeElectricityToWidget({ quantity: 108.6, updated_at: '2026-10-09T02:00:00.000Z' })
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ quantity: 108.6 }))
  })

  it('无未来考试时依然向原生层写入空数组以清除旧学期记录', async () => {
    const write = vi.mocked(writeExamSnapshot)
    write.mockClear()
    await writeExamToWidget({ exams: [], days_left: -1 })
    expect(write).toHaveBeenCalledWith({ exams: [], days_left: -1 })
  })

  it('原生电费写入失败向上传递，不能静默伪装同步成功', async () => {
    const write = vi.mocked(writeElectricitySnapshot)
    write.mockRejectedValueOnce(new Error('JNI failed'))
    await expect(writeElectricityToWidget({ quantity: 100 })).rejects.toThrow('JNI failed')
  })
})

describe('#758 writeWidgetThemeMode 主题模式通路', () => {
  it('通路就绪时把模式透传给 platform 层', async () => {
    await expect(writeWidgetThemeMode('dark')).resolves.toBeUndefined()
    expect(mockWriteThemeMode).toHaveBeenCalledWith('dark')
  })

  it('通路未就绪（原生命令/插件未实现 reject）时静默吞错，不抛出', async () => {
    mockWriteThemeMode.mockRejectedValueOnce(new Error('unimplemented'))
    await expect(writeWidgetThemeMode('light')).resolves.toBeUndefined()
    await expect(writeWidgetThemeMode('system')).resolves.toBeUndefined()
  })
})

describe('#759 tryWriteSnapshotFromCache 周次重算', () => {
  it('有 start_date 锚点：周一凌晨跨天触发时用推算周次（而非前一天缓存的 current_week）', async () => {
    // 开学 2026-03-02，meta 缓存的 current_week=5（上周日写入），
    // 现在（真实时钟）推算结果由 mock 时钟决定 → 用真实当前时间即可：
    // 锚点推算只依赖 meta.start_date 与当下，此处断言「结果与锚点推算一致」
    seedMeta({ semester: '2025-2026-2', start_date: '2026-03-02', current_week: 5, total_weeks: 25 })
    seedScheduleCache([])
    await tryWriteSnapshotFromCache(SID)

    const snapshot = lastSnapshot()
    // 锚点推算语义：floor((今天 - 开学日) / 7) + 1（Asia/Shanghai）
    const todayCst = snapshot.date
    const days = Math.floor(
      (Date.parse(`${todayCst}T00:00:00Z`) - Date.parse('2026-03-02T00:00:00Z')) / 86_400_000
    )
    const expected = Math.min(Math.floor(Math.max(days, 0) / 7) + 1, 25)
    expect(snapshot.week_index).toBe(Math.max(expected, 1))
  })

  it('无 start_date：回退 meta.current_week 缓存值', async () => {
    seedMeta({ semester: '2025-2026-2', current_week: 7, total_weeks: 25 })
    seedScheduleCache([])
    await tryWriteSnapshotFromCache(SID)
    expect(lastSnapshot().week_index).toBe(7)
  })

  it('meta 完全缺失：回退第 1 周', async () => {
    seedScheduleCache([])
    await tryWriteSnapshotFromCache(SID)
    expect(lastSnapshot().week_index).toBe(1)
  })

  it('date/weekday 始终按当下时间重算（跨天后不残留昨日日期）', async () => {
    seedMeta({ start_date: '2026-03-02', current_week: 3, total_weeks: 25 })
    seedScheduleCache([])
    await tryWriteSnapshotFromCache(SID)

    const snapshot = lastSnapshot()
    const now = new Date()
    const fmt = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
    const parts = fmt.formatToParts(now)
    const y = parts.find((p) => p.type === 'year')?.value ?? ''
    const m = parts.find((p) => p.type === 'month')?.value ?? ''
    const d = parts.find((p) => p.type === 'day')?.value ?? ''
    expect(snapshot.date).toBe(`${y}-${m}-${d}`)
    expect(snapshot.weekday).toBeGreaterThanOrEqual(1)
    expect(snapshot.weekday).toBeLessThanOrEqual(7)
    expect(snapshot.schedule_index).toBeUndefined()
  })

  it('无课表缓存时静默返回（不写入、不抛错）', async () => {
    seedMeta({ start_date: '2026-03-02', current_week: 3 })
    await expect(tryWriteSnapshotFromCache(SID)).resolves.toBeUndefined()
    expect(mockWrite).not.toHaveBeenCalled()
  })
})

describe('#759 afterScheduleRefresh 真实周优先', () => {
  it('meta.current_week 可用 → 使用真实周（忽略界面手动选中的 selectedWeek）', async () => {
    seedMeta({ semester: '2025-2026-2', start_date: '2026-03-02', current_week: 3, total_weeks: 25 })
    await afterScheduleRefresh(SID, { data: [] }, { selectedWeek: 7 })
    const snapshot = lastSnapshot()
    expect(snapshot.week_index).toBe(3)
    expect(snapshot.schedule_index).toBeUndefined()
  })

  it('meta 缺失 current_week → 退回 selectedWeek', async () => {
    seedMeta({ semester: '2025-2026-2' })
    await afterScheduleRefresh(SID, { data: [] }, { selectedWeek: 7 })
    expect(lastSnapshot().week_index).toBe(7)
  })

  it('payload 缺少 data 数组时不写快照', async () => {
    await afterScheduleRefresh(SID, { foo: 'bar' }, { selectedWeek: 2 })
    expect(mockWrite).not.toHaveBeenCalled()
  })
})

// ─── #871：Widget 快照统一消费「有效课表」（教务课程可见性） ─────────────────
// Widget 数据链路：前端把课表缓存 + 自定义课程合并成快照 payload 后写入原生端，
// 因此可见性过滤在前端构建快照时收口（widget_bridge 内 buildEffectiveSchedule）。

const WIDGET_SEMESTER = '2026-2027-1'

const widgetCourse = (overrides: Record<string, unknown> = {}) => ({
  id: 'slot-a',
  name: '通信原理',
  teacher: '张老师',
  class_name: '通信2501-教学班',
  credit: '3.0',
  // 下方固定时刻在学校所在的上海时区是周一。
  weekday: 1,
  period: 1,
  djs: 2,
  weeks: [3],
  weeks_text: '3周',
  room: '一教101',
  ...overrides
})

const snapshotCourseNames = () =>
  (lastSnapshot().courses as Array<{ name?: string }>).map((course) => course.name)

describe('#871 Widget 快照遵循教务课程可见性', () => {
  beforeEach(() => {
    // 「今天」必须钉死：快照链路按真实日期推导 weekday/当前周,CI(UTC) 与本地(UTC+8)
    // 跨日时 weeks:[3] 的课程会被周次判定过滤光（CI 实测 flaky）。只 fake Date、
    // 不动计时器,避免影响链路内真实 setTimeout；取 2026-10-05（周一）上午,与 current_week: 3 同周。
    vi.useFakeTimers({ now: new Date('2026-10-05T10:00:00+08:00'), toFake: ['Date'] })
    storageMap.set('hbu_schedule_meta', JSON.stringify({ semester: WIDGET_SEMESTER, current_week: 3 }))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('afterScheduleRefresh：整学期移除的课程不进入 Widget 快照，其余课程正常展示', async () => {
    const removed = widgetCourse({ id: 'slot-a', name: '已移除课程' })
    const kept = widgetCourse({ id: 'slot-b', name: '保留课程', class_name: '通信2502-教学班', period: 3 })
    expect(removeOfficialCourseFromSchedule(SID, WIDGET_SEMESTER, removed, [removed, kept])).not.toBeNull()

    await afterScheduleRefresh(SID, { data: [removed, kept], meta: { semester: WIDGET_SEMESTER } }, { selectedWeek: 3 })

    const names = snapshotCourseNames()
    expect(names).not.toContain('已移除课程')
    expect(names).toContain('保留课程')
  })

  it('afterScheduleRefresh：仅移除当前周后该周快照为空，恢复后重新展示', async () => {
    const course = widgetCourse({ weeks: [3, 4], weeks_text: '3-4周' })
    await afterScheduleRefresh(SID, { data: [course], meta: { semester: WIDGET_SEMESTER } }, { selectedWeek: 3 })
    expect(lastSnapshot().courses).toHaveLength(1)

    const record = removeOfficialCourseFromSchedule(SID, WIDGET_SEMESTER, course, [course], {
      mode: 'current_week',
      currentWeek: 3
    })
    expect(record).not.toBeNull()
    await afterScheduleRefresh(SID, { data: [course], meta: { semester: WIDGET_SEMESTER } }, { selectedWeek: 3 })
    expect(lastSnapshot().courses).toHaveLength(0)

    expect(restoreOfficialCourseToSchedule(SID, WIDGET_SEMESTER, record!)).toBe(true)
    await afterScheduleRefresh(SID, { data: [course], meta: { semester: WIDGET_SEMESTER } }, { selectedWeek: 3 })
    expect(lastSnapshot().courses).toHaveLength(1)
  })

  it('tryWriteSnapshotFromCache：锁定学期路径同样过滤已移除课程（跨天重写不闪回）', async () => {
    storageMap.set('hbu_schedule_lock', JSON.stringify({ student_id: SID, semester: WIDGET_SEMESTER }))
    const removed = widgetCourse({ id: 'slot-a', name: '已移除课程' })
    const kept = widgetCourse({ id: 'slot-b', name: '保留课程', class_name: '通信2502-教学班', period: 3 })
    expect(removeOfficialCourseFromSchedule(SID, WIDGET_SEMESTER, removed, [removed, kept])).not.toBeNull()
    // 锁定学期时走 scoped 缓存键 schedule:{sid}:{sem}
    storageMap.set(getCacheKey(`schedule:${SID}:${WIDGET_SEMESTER}`), JSON.stringify({ data: { data: [removed, kept] } }))

    await tryWriteSnapshotFromCache(SID)

    const names = snapshotCourseNames()
    expect(names).not.toContain('已移除课程')
    expect(names).toContain('保留课程')
  })
})
