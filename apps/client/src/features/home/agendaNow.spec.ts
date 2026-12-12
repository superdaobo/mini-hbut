import { describe, expect, it } from 'vitest'
import { classroomSlotFrom, filtersForSlot, matchesClassroomSlot } from '../../domain/classroomSlot'
import { examWindow } from '../../domain/examTime'
import { buildHomeAgenda } from './agenda'
import { planForDay } from './agendaNow'

const today = '2026-12-11'
const at = (time: string) => new Date(today + 'T' + time + ':00')
const classAt = (period: number) => ({ name: '课程' + period, period, weekday: 5 })
const sample = {
  today, week: 8, complete: true,
  courses: [classAt(1), classAt(3), classAt(8), { ...classAt(2), weekday: 6 }], events: []
}
const days = buildHomeAgenda(sample)
const plan = (time: string) => planForDay(days, today, at(time), [])!

describe('当前安排与日期选择', () => {
  it('凌晨没有数小时的出发倒计时，临近开课显示分钟数，开课后切为剩余时间', () => {
    expect(plan('00:10').mode).toBe('later')
    expect(plan('08:00')).toMatchObject({ mode: 'soon', minutes: 20 })
    expect(plan('08:20')).toMatchObject({ mode: 'during', minutes: 45, completed: 0 })
    expect(plan('09:05')).toMatchObject({ completed: 1, primary: { name: '课程3' } })
  })

  it('当天最后一件事完成后预告下一天，手动选中的日期不会被当前时间替换', () => {
    expect(plan('19:00')).toMatchObject({
      mode: 'preview', day: { date: today }, target: { date: '2026-12-12' }, primary: { name: '课程2' }
    })
    expect(planForDay(days, '2026-12-12', at('19:00'), [])?.mode).toBe('future')
    expect(planForDay(days, '2026-12-13', at('19:00'), [])?.mode).toBe('empty')
    expect(planForDay(days, today, new Date('2026-12-12T00:00:00'), [])).toBeNull()
  })

  it('按日期和节次传递空档，午间不推荐隔几个小时才开始的节次', () => {
    expect(plan('09:05').gap).toEqual({ date: today, periods: [2] })
    expect(plan('09:25').gap?.periods).toEqual([2])
    expect(plan('09:26').gap).toBeNull()
    expect(plan('12:10').gap).toBeNull()
    expect(plan('13:50').gap?.periods).toEqual([5, 6, 7])
    expect(plan('18:30').gap).toBeNull()
  })

  it('缺失日程、课程重叠、考试冲突或有其他活动时不能建议教室', () => {
    const activities = [
      buildHomeAgenda({ ...sample, complete: false }),
      buildHomeAgenda({ ...sample, courses: [...sample.courses, { ...classAt(1), name: '自定义', end_period: 2 }] }),
      buildHomeAgenda({ ...sample, events: [
        { id: 'a', title: '开会', date: today, start_time: '09:45', end_time: '11:00' }
      ] })
    ]
    for (const agenda of activities) expect(planForDay(agenda, today, at('09:05'), [])?.gap).toBeNull()
    for (const time of ['09:30-10:30', '时间待定']) {
      expect(planForDay(days, today, at('09:05'), [examWindow(today, time)!])?.gap).toBeNull()
    }
  })

  it('损坏的课程或个人日程不能让未确认时段被当成空档', () => {
    const course = classAt(2)
    const event = { id: 'a', title: '待办', date: today, start_time: '09:30', end_time: '09:50' }
    for (const source of [
      { ...sample, courses: [...sample.courses, { ...course, name: '' }] },
      { ...sample, courses: [...sample.courses, { ...course, period: 0 }] },
      { ...sample, events: [{ ...event, title: '' }] },
      { ...sample, events: [{ ...event, start_time: '待定' }] },
      { ...sample, events: [{ ...event, date: '' }] },
      { ...sample, courses: [...sample.courses, { ...course, weekday: 9 }] },
      { ...sample, courses: [{ ...classAt(1), djs: '损坏' }, classAt(3)] },
      { ...sample, totalWeeks: -1 },
      { ...sample, startDate: '2026-02-30' }
    ]) {
      const agenda = buildHomeAgenda(source)
      expect(planForDay(agenda, today, at('09:05'), [])).toMatchObject({ primary: { name: '课程3' }, gap: null })
    }
    const future = buildHomeAgenda({ ...sample, events: [{ ...event, date: '2026-12-12', title: '' }] })
    expect(planForDay(future, today, at('09:05'), [])?.gap?.periods).toEqual([2])
    expect(future[1].complete).toBe(false)
  })
})

describe('从首页带入的空教室筛选', () => {
  const slot = { date: today, periods: [2] }
  it('过滤无关字段，返回空白周次交给教务按本周计算，只认日期和节次完全对应的响应', () => {
    const actual = classroomSlotFrom({ ...slot, building: '旧教学楼' }, at('09:05'))
    expect(actual).toEqual(slot)
    expect(filtersForSlot(actual!)).toEqual({ week: '', weekday: 5, periods: [2], building: '', minSeats: '', maxSeats: '' })
    expect(matchesClassroomSlot(slot, { date_iso: today, periods: ['2'] })).toBe(true)
    expect(matchesClassroomSlot(slot, { date_iso: today, periods: [3] })).toBe(false)
    expect(matchesClassroomSlot(slot, { date_iso: '2026-12-04', periods: [2] })).toBe(false)
    expect(matchesClassroomSlot(slot, null)).toBe(false)
  })
  it('跨日、过期、跨午休、不连续或越界的跳转参数全部拒绝', () => {
    expect(classroomSlotFrom(slot, at('09:55'))).toBeNull()
    expect(classroomSlotFrom({ ...slot, date: '2026-12-12' }, at('08:00'))).toBeNull()
    for (const periods of [[2, 4], [4, 5], [2, 2], [], [0], [11.5], [12], ['1'], new Array(1)]) {
      expect(classroomSlotFrom({ date: today, periods }, at('08:00'))).toBeNull()
    }
  })
})
