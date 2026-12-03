import { describe, expect, it } from 'vitest'
import {
  buildRollingWidgetScheduleIndex,
  buildTodayCourseSnapshot,
  resolveRenderKind,
  resolveTodaySnapshotFromScheduleIndex,
} from './widget_snapshot'

describe('#1029 Android Widget 滚动课表索引', () => {
  const now = new Date('2026-10-11T09:00:00+08:00') // 周日，开学第 3 周
  const course = (week: number, weekday: number) => ({
    name: '通信原理', teacher: '张老师', weekday, week_index: week,
    period: 1, period_end: 2, room: '一教101'
  })

  it('在周日写快照，App 被杀后周一仍能从本地下周索引解析课程', () => {
    const courses = [course(4, 1)]
    const index = buildRollingWidgetScheduleIndex({
      cache: courses, baseWeekIndex: 3, startDate: '2026-09-21',
      totalWeeks: 20, now
    })
    expect(index.days).toHaveLength(1)
    expect(index.days[0]).toMatchObject({ week_index: 4, weekday: 1 })
    const oldToday = buildTodayCourseSnapshot({
      cache: courses, studentId: 'test', weekIndex: 3, now
    })
    expect(oldToday.courses).toHaveLength(0)
    const monday = new Date('2026-10-12T09:00:00+08:00')
    const nextDay = resolveTodaySnapshotFromScheduleIndex(
      { ...oldToday, schedule_index: index },
      monday
    )
    expect(nextDay).toMatchObject({
      date: '2026-10-12', week_index: 4, weekday: 1
    })
    expect(nextDay.courses.map((item) => item.name)).toEqual(['通信原理'])
  })

  it('即使课程分布覆盖全年，也只预展开本周与下周，不创建 25x7 大快照', () => {
    const many = Array.from({ length: 25 * 7 }, (_, i) =>
      course(Math.floor(i / 7) + 1, i % 7 + 1)
    )
    const index = buildRollingWidgetScheduleIndex({
      cache: many, baseWeekIndex: 3, totalWeeks: 25, now
    })
    expect(index.days).toHaveLength(14)
    expect(index).toMatchObject({ covered_from_week: 3, covered_through_week: 4 })
    expect(index.days.every((day) => day.week_index === 3 || day.week_index === 4)).toBe(true)
    expect(JSON.stringify(index).length).toBeLessThan(16 * 1024)
  })

  it('老学期最后一周不生成虚假的未来周次', () => {
    const index = buildRollingWidgetScheduleIndex({
      cache: [course(20, 1)], baseWeekIndex: 20, totalWeeks: 20, now
    })
    expect(index.days.map((day) => day.week_index)).toEqual([20])
  })

  it('超出滚动范围需要刷新，范围内没有课程的日期仍显示无课', () => {
    const cache = [course(3, 1), course(4, 1), course(5, 1)]
    const index = buildRollingWidgetScheduleIndex({
      cache, baseWeekIndex: 3, startDate: '2026-09-21', totalWeeks: 20, now
    })
    const snapshot = {
      ...buildTodayCourseSnapshot({ cache, studentId: 'test', weekIndex: 3, now }),
      schedule_index: index
    }
    const tuesday = new Date('2026-10-13T09:00:00+08:00')
    expect(resolveRenderKind(resolveTodaySnapshotFromScheduleIndex(snapshot, tuesday), tuesday))
      .toEqual({ kind: 'noCourse' })

    const monday = new Date('2026-10-19T09:00:00+08:00')
    const missed = resolveTodaySnapshotFromScheduleIndex(snapshot, monday)
    expect(missed).toMatchObject({
      date: '2026-10-19', week_index: 5, weekday: 1, coverage_missing: true, courses: []
    })
    expect(resolveRenderKind(missed, monday)).toEqual({ kind: 'refreshRequired' })

    const { covered_from_week: _first, covered_through_week: _last, ...legacyIndex } = index
    expect(resolveTodaySnapshotFromScheduleIndex({
      ...snapshot, schedule_index: legacyIndex
    }, monday).coverage_missing).toBe(true)
  })

  it('缺少开学锚点时，到下一周不会复用最后一个已缓存教学周的课程', () => {
    const monday = new Date('2026-10-05T09:00:00+08:00')
    const cache = [course(3, 1)]
    const index = buildRollingWidgetScheduleIndex({ cache, baseWeekIndex: 3, totalWeeks: 3, now: monday })
    const snapshot = buildTodayCourseSnapshot({ cache, studentId: 'test', weekIndex: 3, now: monday })
    expect(resolveTodaySnapshotFromScheduleIndex(
      { ...snapshot, schedule_index: index }, new Date('2026-10-12T09:00:00+08:00')
    )).toMatchObject({ coverage_missing: true, courses: [] })
  })
})
