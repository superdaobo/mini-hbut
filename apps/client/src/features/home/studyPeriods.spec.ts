import { describe, expect, it } from 'vitest'
import { examWindow } from '../../domain/examTime'
import { buildHomeAgenda, type AgendaDay } from './agenda'
import { firstStudyPair, pickStudyPeriods, studyPeriods, studySelection } from './studyPeriods'

const date = '2026-03-08'
const at = (h: number, m: number) => new Date(2026, 2, 8, h, m)
const days = buildHomeAgenda({
  today: date, week: 8, complete: true,
  events: [{ id: 1, title: '讨论', date, start_time: '14:45', end_time: '14:48' }],
  courses: [
    { name: '制图', weekday: 7, period: 1, djs: 2 },
    { name: '实验', weekday: 1, period: 3, djs: 2, weeks: [9] }
  ]
})
const [today, monday] = days

describe('在七天日程里找自习时间', () => {
  it('从最早的可选节次开始，跨午休、晚饭或课间的私人安排不能连选', () => {
    const now = at(10, 7)
    const grid = studyPeriods(today, [], now)!
    expect(grid.map(p => p.run)).toEqual([0, 0, 3, 3, 5, 6, 6, 6, 9, 9, 9])
    expect(firstStudyPair(grid)).toEqual([3, 4])
    expect(pickStudyPeriods(grid, [3, 4], 3)).toEqual([3])
    expect(pickStudyPeriods(grid, [3], 2)).toEqual([3])
    expect(pickStudyPeriods(grid, [3, 4], 5)).toEqual([5])
    expect(pickStudyPeriods(grid, [5], 6)).toEqual([6])
    expect(pickStudyPeriods(grid, [6], 8)).toEqual([6, 7, 8])
    expect(pickStudyPeriods(grid, [8], 6)).toEqual([6, 7, 8])
    expect(pickStudyPeriods(grid, [8], 9)).toEqual([9])
    expect(studySelection(today, grid, [5, 6], now)).toBeNull()
    expect(studySelection(today, grid, [3, 4], now)).toEqual({ date, week: 8, periods: [3, 4] })
    expect(studySelection(today, grid, [3, 4], at(11, 0))).toBeNull()
  })
  it('避开考试和日程，缺失考试结束时间时保留到当天结束', () => {
    const now = at(7, 0)
    const exam = examWindow(date, '10:14-11:05')!
    const blocked = studyPeriods(today, [exam], now)!
    expect(blocked.map(p => p.state).slice(0, 4)).toEqual(['busy', 'busy', 'busy', 'free'])
    expect(firstStudyPair(blocked)).toEqual([4])
    expect(studySelection(today, blocked, [3, 4], now)).toBeNull()
    expect(firstStudyPair(studyPeriods(today, [examWindow(date, '10:15')!], now)!)).toEqual([])
    expect(firstStudyPair(studyPeriods(today, [examWindow(date, '')!], now)!)).toEqual([])
    expect(firstStudyPair(studyPeriods(monday, [exam], now)!)).toEqual([1, 2])
    expect(studyPeriods(today, [{ ...exam, end: NaN }], now)).toBeNull()
  })
  it('只提供至少还剩 30 分钟的节次，晚间可以找下周一早上的自习', () => {
    const tonight = at(22, 0)
    expect(firstStudyPair(studyPeriods(today, [], at(10, 30))!)).toEqual([3, 4])
    expect(firstStudyPair(studyPeriods(today, [], at(10, 31))!)).toEqual([4])
    expect(firstStudyPair(studyPeriods(today, [], tonight)!)).toEqual([])
    const grid = studyPeriods(monday, [], tonight)!
    expect(grid[2].state).toBe('busy')
    expect(studySelection(monday, grid, [1, 2], tonight)).toEqual({
      date: '2026-03-09', week: 9, periods: [1, 2]
    })
  })
  it('课表或考试不完整时不推断空档，非法日期也不进入查询', () => {
    expect(studyPeriods(today, undefined, at(9, 0))).toBeNull()
    for (const change of [{ complete: false }, { date: '2026-02-29' }, {
      items: [{ ...today.items[0], startMinutes: NaN }]
    }]) expect(studyPeriods({ ...today, ...change } as AgendaDay, [], at(9, 0))).toBeNull()
  })
})
