import { describe, expect, it } from 'vitest'
import { buildHomeAgenda, type AgendaDay } from './agenda'
import { agendaReply, parseAgendaQuestion } from './agendaQuestion'
import { homeAnswer } from './homeAnswers'
import type { HomeSnapshot } from './homeSnapshot'

const course = { name: '画法几何', weekday: 7, teacher: '任课教师', room: '一教 101' }
const create = () => buildHomeAgenda({
  today: '2026-03-08', week: 1, complete: true,
  events: [{ id: 1, title: '小组讨论', date: '2026-03-08', start_time: '10:05', end_time: '10:25' }],
  courses: [
    { ...course, period: 1 }, { ...course, period: 2 }, { ...course, name: '晚课', period: 9 },
    { ...course, name: '单周课', weekday: 1, weeks: [1], period: 1 },
    { ...course, name: '双周实验', weekday: 1, weeks: [2], period: 3 },
    { ...course, name: '冲突项', weekday: 1, weeks: [2], period: 3, room: '二教 202' },
    { ...course, name: '实训', weekday: 1, weeks: [2], period: 6 }
  ]
})
const t = (key: string) => key === 'home.course.remaining' ? '还剩 {n} 分钟' : key
const at = (h: number, m: number) => new Date(2026, 2, 8, h, m)
const sample = { demo: true, deadlines: [], exams: [], meters: [], grades: [], gradeUpdateAt: 0,
  gradeAt: 0, examAt: 0, rooms: null } satisfies HomeSnapshot
function ask(query: string, now = at(8, 55), days: AgendaDay[] = create(), allow = true) {
  return homeAnswer({
    query, snapshot: sample, now: now.getTime(), t, today: days[0]?.items ?? [], week: [], days,
    titles: new Map(allow ? [['schedule', '课表'], ['ai', '学习计划']] : [])
  })
}

describe('local schedule questions', () => {
  it('separates ongoing classes, the next class, and a personal event', () => {
    expect(ask('')?.rows[0].label).toBe('画法几何')
    expect(ask('')?.scheduleTarget).toEqual({ date: '2026-03-08', period: 1 })
    expect(ask('还有多久下课？')?.rows).toEqual([{ label: '画法几何', detail: '08:20–09:55 · 一教 101 · 还剩 60 分钟' }])
    expect(ask('现在上什么课', at(9, 55))?.rows[0].label).toBe('home.answer.noCurrent')
    expect(ask('下一节在哪')?.scheduleTarget).toEqual({ date: '2026-03-08', period: 9 })
    expect(ask('下一节上什么课')?.rows[0].label).toBe('晚课')
    expect(ask('距离下课还有多久')?.rows[0].detail).toContain('60 分钟')
    expect(ask('下节课几点')?.rows[0].detail).toContain('18:30')
    expect(ask('下节课在哪上？', at(10, 15))?.rows[0].label).toBe('晚课')
    expect(ask('', at(10, 15))?.rows[0].label).toBe('小组讨论')
    expect(ask('今天的课表')?.rows).toHaveLength(2)
    expect(ask('几点下课', at(8, 20))?.rows[0].detail).toContain('95 分钟')
  })

  it.each(['明天第一节课在哪？', '周一上午有什么课', '明早有课吗', '明天第3节课',
    'tomorrow morning', 'First class tomorrow', '明日の午前'])('resolves %s across the teaching week boundary', query => {
    const result = ask(query)
    expect(result?.rows.map(row => row.label).sort()).toEqual(['双周实验', '冲突项'].sort())
    expect(result?.scheduleTarget).toEqual({ date: '2026-03-09', period: 3 })
    expect(result?.plan).toBeUndefined()
  })

  it('uses the requested period, including a period inside a merged class', () => {
    expect(ask('今天第２节')?.scheduleTarget?.period).toBe(2)
    expect(ask('今晚有课吗')?.scheduleTarget?.period).toBe(9)
    expect(ask('明天下午')?.scheduleTarget?.period).toBe(6)
    expect(ask('明天最后一节课几点下课')?.scheduleTarget?.period).toBe(6)
    expect(ask('明天有早八吗')?.rows[0].label).toBe('home.answer.noClass')
    expect(ask('明天有早八吗')?.scheduleTarget?.period).toBe(1)
    expect(ask('When does my class end?')?.rows[0].label).toBe('画法几何')
    expect(ask('Where is my next class?')?.rows[0].label).toBe('晚课')
    expect(ask('次の授業')?.rows[0].label).toBe('晚课')
  })

  it('does not fall back to today or infer availability from a different account, date, or incomplete timetable', () => {
    const days = create()
    days[1].complete = false
    expect(ask('明天有早八吗', at(10, 30), days)?.rows[0].label).toBe('home.answer.incomplete')
    expect(ask('明早有课吗', at(10, 30), days)?.stamp).toContain('home.layout.unconfirmed')
    expect(ask('明天第一节', at(10, 0), days, false)).toBeNull()
    expect(ask('明天第一节', at(10, 0), [])).toBeNull()
    expect(ask('明天的课表', new Date(2026, 2, 9), days)).toBeNull()
    const empty = create().map(day => ({ ...day, items: [] }))
    expect(ask('下一节课', at(11, 0), empty)?.rows[0].label).toBe('home.answer.noUpcoming')
    empty[3].complete = false
    expect(ask('下一节课', at(11, 0), empty)?.rows[0].label).toBe('home.answer.incomplete')
  })

  it('shares only visible time slots with a user-initiated plan and keeps future dates out of today', () => {
    const result = ask('下一节在哪')
    expect(result?.plan).toEqual({ kind: 'today', slots: [{ time: '18:30–19:15' }] })
    const afterHours = ask('下一节课', at(22, 5))
    expect(afterHours?.plan).toBeUndefined()
    expect(afterHours?.scheduleTarget?.date).toBe('2026-03-09')
    expect(agendaReply({ scope: 'next' }, [], at(7, 5), t)).toBeNull()
  })

  it.each(['查电费', '周一考试', '明天有空教室吗', '课程中心', '明天的成绩', '下周课表', '教室', '第12节',
    'my grades', 'classroom', 'this week', '宿題', '考試', '明天' + '课'.repeat(100)])('does not reinterpret %s', input => {
    expect(parseAgendaQuestion(input)).toBeNull()
  })
})
