import { describe, expect, it } from 'vitest'
import { examWindow } from '../../domain/examTime'
import { planForDay } from './agendaNow'
import { agendaDate, buildHomeAgenda, mergeAgendaExams } from './agenda'

const base = { today: '2026-03-08', week: 1, complete: true, courses: [], events: [] }
const first = { name: '设计', teacher: '张', room: '一教 101', weekday: 7, period: 1 }
const work = { id: 9, title: '答辩', date: '2026-03-08', start_time: '10:00', end_time: '11:00' }

describe('考试日程', () => {
  const exam = (time: string) => ({ ...examWindow(base.today, time)!, name: '物理', location: '教三' })
  it('只有考试时按分钟显示，切换布局重复计算不改变原数据', () => {
    const days = buildHomeAgenda(base)
    const rows = [exam('09:10-10:50')]
    for (let i = 0; i < 3; i++) {
      const result = mergeAgendaExams(days, rows, true)
      const plan = planForDay(result, '', new Date(2026, 2, 8, 9, 20), rows)
      expect(plan).toMatchObject({ mode: 'during', minutes: 90, gap: null,
        primary: { kind: 'exam', name: '物理', start: '09:10', end: '10:50', room: '教三' } })
      expect(result[0].items).toHaveLength(1)
    }
    expect(days[0].items).toEqual([])
  })
  it('同名不同场、重叠课程和个人事项共存，重复考试去重', () => {
    const days = buildHomeAgenda({ ...base, courses: [first], events: [work] })
    const rows = [exam('13:00-15:00'), exam('08:30-10:30'), exam('08:30-10:30')]
    expect(mergeAgendaExams(days, rows, true)[0].items.map(i => i.kind))
      .toEqual(['course', 'exam', 'event', 'exam'])
  })
  it('残缺记录不抹去已知场次或虚构时间', () => {
    const [day] = mergeAgendaExams(buildHomeAgenda(base), [exam(''), exam('15:00')], false)
    expect(day.complete).toBe(false)
    expect(day.items.map(item => [item.start, item.end])).toEqual([['15:00', ''], ['', '']])
  })
  it('本机无考试缓存时保留课表原有完整性，不污染无课日文案', () => {
    const source = buildHomeAgenda({ ...base, today: '2026-03-09', courses: [first] })
    expect(mergeAgendaExams(source, [], true)).toStrictEqual(source)
    expect(mergeAgendaExams(source, [], false)[1].complete).toBe(false)
  })
})

describe('滚动七天安排', () => {
  it('跨周按各自的单双周过滤，周日不会拿旧周一的课填给明天', () => {
    const days = buildHomeAgenda({
      ...base, courses: [
        { ...first, weeks: [1, 3] },
        { ...first, weekday: 1, weeks: [1] },
        { ...first, weekday: 1, name: '双周实验', weeks: [2] }
      ]
    })
    expect(days).toHaveLength(7)
    expect(days[0]).toMatchObject({ weekday: 7, week: 1, date: '2026-03-08' })
    expect(days[1]).toMatchObject({ weekday: 1, week: 2, date: '2026-03-09' })
    expect(days[1].items.map(item => item.name)).toEqual(['双周实验'])
    expect(days[6].date).toBe('2026-03-14')
  })

  it('节次与个人日程按本地日期、开课时间排列，不引入其他日期的事件', () => {
    const days = buildHomeAgenda({
      ...base, courses: [first, { ...first, name: '英语', period: 5 }],
      events: [work, { ...work, date: '2026-03-09', title: '整理材料' },
        { ...work, end_time: '09:00' }, { ...work, date: '2026-03-16' }, null]
    })
    expect(days[0].items.map(item => item.name)).toEqual(['设计', '答辩', '英语'])
    expect(days[1].items.map(item => item.name)).toEqual(['整理材料'])
    expect(days.flatMap(day => day.items)).toHaveLength(4)
  })

  it('显式的空周次和损坏的周次不能还原为每周上课，周次缺失的旧课表仍可用', () => {
    const days = buildHomeAgenda({
      ...base, courses: [
        { ...first, weeks: [] },
        { ...first, name: '损坏', weeks: [false, '停', -1] },
        { ...first, name: '错周', weeks: '2,4' },
        { ...first, name: '本周', weeks: ['1'] },
        { ...first, name: '旧格式', period: 2 },
        { ...first, weekday: 1, weeks: [2] }
      ]
    })
    expect(days[0].items.map(item => item.name)).toEqual(['本周', '旧格式'])
    expect(days[0].complete).toBe(false)
    expect(days[1].complete).toBe(true)
  })

  it('同名同地点的独立排课按各自编号保留时段，兼容旧课时字段', () => {
    const [day] = buildHomeAgenda({ ...base, courses: [
      { ...first, id: 'a', period: 1, djs: 1 },
      { ...first, id: 'b', period: 2, djs: 2 },
      { ...first, id: 'c', period: 6, periods: 2 }
    ] })
    expect(day.items.map(item => [item.startPeriod, item.endPeriod])).toEqual([[1, 1], [2, 3], [6, 7]])
  })

  it('教务重复报送总节数、跨楼课程、同一课程多时段、自定义课都保留正确时段', () => {
    const [day] = buildHomeAgenda({ ...base, courses: [
      { ...first, djs: 2 }, { ...first, period: 2, djs: 2 },
      { ...first, period: 1, room: '二教 201' }, { ...first, period: 5, end_period: 6 },
      { ...first, period: 8, is_custom: true, duration: 2 },
      { ...first, period: 20 }, { ...first, name: '' }
    ] })
    expect(day.items.map(item => [item.start, item.end])).toEqual([
      ['08:20', '09:05'], ['08:20', '09:55'], ['14:00', '15:35'], ['16:45', '19:15']
    ])
  })

  it('开学前、学期末和假期都不能重复推算课表，独立事件仍展示', () => {
    const source = { ...base, courses: [first, { ...first, weekday: 1 }], events: [work] }
    const next = buildHomeAgenda({ ...source, startDate: '2026-03-09' })
    expect(next[0].items.map(item => item.name)).toEqual(['答辩'])
    expect(next[1].items).toHaveLength(1)
    const end = buildHomeAgenda({ ...source, startDate: '2026-03-02', totalWeeks: 1 })
    expect(end[1].items).toEqual([])
    expect(end[1].complete).toBe(false)
    expect(buildHomeAgenda({ ...source, vacation: true })[0].items.map(item => item.name)).toEqual(['答辩'])
    expect(buildHomeAgenda({ ...source, complete: false })[0].complete).toBe(false)
  })

  it('跨年和闰日按日历进位，损坏的日期不会回退为今天', () => {
    expect(agendaDate('2026-12-31', 1)).toBe('2027-01-01')
    expect(agendaDate('2028-02-28', 1)).toBe('2028-02-29')
    expect(agendaDate('2027-02-29', 1)).toBe('')
    expect(agendaDate('2026-12-31', NaN)).toBe('')
    expect(agendaDate('2026-12-31', Number.MAX_SAFE_INTEGER)).toBe('')
    expect(buildHomeAgenda({ ...base, today: 'oops' })).toEqual([])
  })
})
