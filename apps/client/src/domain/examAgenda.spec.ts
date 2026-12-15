import { describe, expect, it } from 'vitest'
import { examWidgetSnapshot, pickUpcomingExams } from './examAgenda'

const row = (date: string, time = '09:00-11:00', title = 'exam') => ({
  course_name: title, exam_date: date, exam_time: time, seat_number: '12'
})

describe('exam summaries across the page, notification feed and widget', () => {
  it('drops a just-finished exam and orders the remaining times on the same day', () => {
    const now = new Date(2026, 11, 12, 11)
    const exams = [
      row('2026-12-13'), row('2026.12.12', '18:00~20:00', 'evening'),
      row('2026-12-12', '09:00–11:00', 'ended'), row('2026/12/12', '10:30-11:30', 'in progress')
    ]
    expect(pickUpcomingExams(exams, 8, now).map(exam => [exam.course_name, exam.is_tomorrow])).toEqual([
      ['in progress', false], ['evening', false], ['exam', true]
    ])
    const widget = examWidgetSnapshot(exams, now)
    expect(widget?.days_left).toBe(0)
    expect(widget?.exams[0]).toMatchObject({ course_name: 'in progress', exam_date: '2026-12-12', seat_no: '12' })
    expect(widget?.exams.map(exam => exam.course_name)).toEqual(['in progress', 'evening', 'exam'])
  })

  it.each([
    [new Date(2026, 2, 8, 0, 5), '2026-03-09'],
    [new Date(2026, 10, 1, 23, 50), '2026-11-02'],
    [new Date(2026, 11, 31, 23), '2027-01-01']
  ] as const)('counts local days around daylight saving or New Year for %s', (now, day) => {
    const exam = row(day)
    expect(examWidgetSnapshot([exam], now)?.days_left).toBe(1)
    expect(pickUpcomingExams([exam], 8, now)[0].is_tomorrow).toBe(true)
  })

  it('clears a confirmed empty or finished term, never an unparseable response', () => {
    const now = new Date(2026, 11, 12)
    expect(examWidgetSnapshot(null, now)).toBeNull()
    expect(examWidgetSnapshot([null, {}], now)).toBeNull()
    expect(examWidgetSnapshot([row('invalid')], now)).toBeNull()
    expect(examWidgetSnapshot([], now)).toMatchObject({ exams: [], days_left: -1 })
    expect(examWidgetSnapshot([row('2026-12-11')], now)).toMatchObject({ exams: [], days_left: -1 })
  })

  it('limits the widget to three dates and leaves unscheduled exams at the end of the feed', () => {
    const now = new Date(2026, 11, 12)
    const rows = [row(''), ...[17, 16, 15, 14].map(day => row('2026-12-' + day))]
    const next = pickUpcomingExams(rows, 8, now)
    expect(next[4].exam_date).toBe('')
    const widget = examWidgetSnapshot(next, now)
    expect(widget?.exams.map(e => e.exam_date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16'])
    expect(widget?.days_left).toBe(2)
  })
})
