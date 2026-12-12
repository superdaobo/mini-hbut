import { describe, expect, it } from 'vitest'
import { studyPlanFrom, studyTimes } from './studyPlan'
import { homeAnswer } from '../features/home/homeAnswers'
import type { HomeSnapshot } from '../features/home/homeSnapshot'

describe('只携带时间的学习计划草稿', () => {
  it('只接受限定长度和类型的时间段，不让附带字段进入草稿', () => {
    const plan = studyPlanFrom({ kind: 'today', slots: [
      { name: 'private', time: '8:20-9:05', student: 'private', day: 'private' },
      { time: '12:00–11:00' }, { time: '99:45' }, { time: '08:00 grade 90' },
      { time: '12:15–13:00' }
    ] })
    expect(plan).toEqual({ kind: 'today', slots: [{ time: '08:20–09:05' }] })
    expect(studyPlanFrom({ kind: 'grades', slots: [{ time: '08:00' }] })).toBeNull()
    expect(studyPlanFrom({ kind: 'week', slots: [{ time: '08:00', day: 9 }] })).toBeNull()
    expect(studyPlanFrom({ kind: 'exams', slots: [{ time: '08:00', day: '2026-02-29' }] })).toBeNull()
    expect(studyPlanFrom({ kind: 'today', slots: [null, {}, undefined] })).toBeNull()
  })

  it('保留周次对应的星期和考试日期', () => {
    const week = studyPlanFrom({ kind: 'week', slots: [{ day: 3, time: '10:00' }] })
    expect(studyTimes(week!, key => key === 'schedule.weekday.3' ? 'Wed' : '?')).toBe('Wed 10:00')
    const plan = studyPlanFrom({ kind: 'exams', slots: [{ day: '2026-12-13', time: '9:00–11:00' }] })
    expect(studyTimes(plan!, k => k)).toBe('2026-12-13 09:00–11:00')
  })

  it('搜索结果只提取展示的时间，不传课程、考场、成绩或输入词，尊重入口可见性', () => {
    const titles = new Map([['exams', 'Exams'], ['schedule', 'Schedule']])
    const data = {
      demo: false, examAt: 0, grades: [],
      exams: [{ name: 'private exam', day: '2026-12-13', time: '09:00–11:00', location: 'private room' }]
    } as unknown as HomeSnapshot
    const request = {
      query: '', titles, snapshot: data, today: [{ name: 'private course', room: 'private room',
        start: '08:20', end: '09:05', endMinutes: 545 }], week: [],
      now: new Date(2026, 11, 12, 7).getTime(), t: (key: string) => key
    }
    expect(homeAnswer(request)?.plan).toBeUndefined()
    titles.set('ai', 'Assistant')
    expect(homeAnswer(request)?.plan).toEqual({ kind: 'today', slots: [{ time: '08:20–09:05' }] })
    const exam = homeAnswer({ ...request, query: '考试', first: { id: 'exams', target: 'exams',
      title: 'Exams', type: 'service', score: 100, subtitle: '', icon: '' } })
    expect(exam?.plan).toEqual({ kind: 'exams', slots: [{ time: '09:00–11:00', day: '2026-12-13' }] })
  })
})
