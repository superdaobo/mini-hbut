import { studyPlanFrom, type StudyPlan, type StudySlot } from '../../domain/studyPlan'
import type { HomeSearchItem } from '../../utils/home_search.js'
import type { HomeSnapshot } from './homeSnapshot'
import { deadlineDetail, deadlineLabel, formatTime } from './homeTime'
import type { StudyDeadline } from '../../utils/study_deadlines'
import type { ScheduleTarget } from '../../domain/scheduleTarget'
import { formatLocalDateKey } from '../../domain/civilDate'
import type { AgendaDay } from './agenda'
import { agendaReply, parseAgendaQuestion } from './agendaQuestion'

export interface AnswerLine {
  label: string
  detail: string
  /** 私密值单独分离，隐藏时不写入页面或无障碍树。 */
  score?: string
}

export interface HomeAnswer {
  taskList?: StudyDeadline['kind']
  scheduleTarget?: ScheduleTarget
  plan?: StudyPlan
  target: string
  title: string
  stamp: string
  rows: AnswerLine[]
}

export interface HomeCourse {
  name: string
  start: string
  end: string
  room?: string
  weekday?: number
  startPeriod?: number
  endMinutes?: number
}

interface AnswerRequest {
  query: string
  first?: HomeSearchItem
  titles: ReadonlyMap<string, string>
  snapshot: HomeSnapshot
  today: readonly HomeCourse[]
  days?: readonly AgendaDay[]
  week: readonly HomeCourse[]
  now: number
  t: (key: string) => string
}

const join = (...items: (string | undefined)[]) => items.filter(Boolean).join(' · ')
const plain = (value: string) => value.toLowerCase().replace(/[\s（）()]/g, '')

function subjectQuery(input: string) {
  const normalized = plain(input)
  // 只有明确询问分数时才做科目匹配，普通课名优先用于找课。
  const subject = normalized.replace(/成绩|得分|分数|绩点|多少分|grades?|scores?|gpa|成績|点数/g, '')
  if (subject === normalized) return ''
  return subject.replace(/^(查一下|查询|我的|查)|的$|是多少$|多少$|[?？]/g, '').trim()
}

export function homeAnswer(request: AnswerRequest): HomeAnswer | null {
  const { query, first, snapshot, today, week, titles, now, t } = request
  const input = query.trim()
  const subject = subjectQuery(input)
  let target = first?.type === 'service' && Number(first.score) >= 95 ? first.target : ''
  const question = request.days && parseAgendaQuestion(input)
  if (question) target = 'schedule'
  const weekQuery = /本周|这周|今週|this\s*week|weekly/i.test(input)
  const grades = subject ? snapshot.grades.filter(item => plain(item.name).includes(subject)) : []
  if (subject && grades.length && !target) target = 'grades'
  if (weekQuery && (!target || target === 'schedule')) target = 'schedule'
  if (!input) target = 'schedule'
  if (!target || !titles.has(target)) return null

  let title = titles.get(target) || ''
  let at = 0
  let taskList: HomeAnswer['taskList']
  let scheduleTarget: ScheduleTarget | undefined
  let note = ''
  const rows: AnswerLine[] = []
  const slots: StudySlot[] = []
  switch (target) {
    case 'chaoxing_hub': {
      if (/签到|簽到|check[- ]?in/i.test(input)) return null
      const onlyWork = /作业|作業|課題|assignment|homework/i.test(input)
      const onlyExam = /考试|試験|exam/i.test(input)
      for (const due of snapshot.deadlines) {
        if ((onlyWork && due.kind !== 'work') || (onlyExam && due.kind !== 'exam')) continue
        if (onlyWork || onlyExam) taskList = due.kind
        at = at ? Math.min(at, due.sampledAt) : due.sampledAt
        rows.push({ label: deadlineLabel(due, t), detail: deadlineDetail(due, t) })
      }
      break
    }
    case 'electricity': {
      for (const meter of snapshot.meters) {
        const name = meter.kind === 'ac' ? t('home.answer.ac') : t('home.answer.power')
        const energy = meter.quantity !== null ? `${meter.quantity.toFixed(2)} kWh` : ''
        const price = meter.balance !== null ? `¥${meter.balance.toFixed(2)}` : ''
        const estimate = meter.estimate && meter.estimate.until > now ? meter.estimate : null
        const remaining = !estimate ? '' : estimate.days < 1
          ? t('electricity.usage.underDay')
          : t('electricity.usage.daysLeft').replace('{n}', String(Number(estimate.days.toFixed(1))))
        rows.push({ label: name, detail: join(energy, price, remaining) })
        // 摘要标明两只表中较早的一个时间，避免把另一只表也暗示为刚刚更新。
        at = at ? Math.min(at, meter.timestamp) : meter.timestamp
      }
      break
    }
    case 'exams':
      at = snapshot.examAt
      for (const exam of snapshot.exams.slice(0, 2)) {
        slots.push({ day: exam.day, time: exam.time })
        rows.push({ label: exam.name, detail: join(exam.day.slice(5), exam.time, exam.location) })
      }
      break
    case 'grades': {
      at = snapshot.gradeAt
      const list = grades.length ? grades : snapshot.grades
      for (const grade of list.slice(0, 3)) {
        rows.push({ label: grade.name, detail: grade.term,
          score: join(grade.score, grade.point ? t('home.answer.point') + ' ' + grade.point : '') })
      }
      break
    }
    case 'classroom': {
      const rooms = snapshot.rooms
      if (!rooms) break
      at = rooms.timestamp
      rows.push({ label: rooms.names.join(' · '), detail: join(rooms.day, rooms.periods) })
      break
    }
    case 'schedule': {
      const date = new Date(now)
      const minute = date.getHours() * 60 + date.getMinutes()
      if (question && request.days) {
        const reply = agendaReply(question, request.days, date, t)
        if (!reply) return null
        const isToday = reply.day === request.days[0]
        title = reply.heading
        scheduleTarget = { date: reply.day.date, period: reply.period }
        const selected = reply.items.slice(0, 4)
        if (!selected.length) rows.push({ label: reply.empty, detail: '' })
        else if (reply.partial) note = t('home.layout.unconfirmed')
        else if (reply.items.length > selected.length) {
          note = t('home.answer.more').replace('{n}', String(reply.items.length - selected.length))
        }
        for (const item of selected) {
          const time = item.start + '–' + item.end
          const left = isToday && item.startMinutes <= minute && item.endMinutes > minute
            ? t('home.course.remaining').replace('{n}', String(item.endMinutes - minute)) : ''
          rows.push({ label: item.name, detail: join(time, item.room !== '-' ? item.room : '', left) })
          // A future date cannot be represented by a "today" study plan.
          if (isToday) slots.push({ time })
        }
        break
      }
      const nextOnly = !input || /下一节|next\s*(course|class)|次の授業/i.test(input)
      const courses = weekQuery ? week : today.filter(item => !nextOnly || Number(item.endMinutes) > minute)
      // “课表” and the default next-class card also have a real destination.
      // Preserve a generic service launch when no answer was selected.
      const upcoming = courses.find(course => Number(course.endMinutes) > minute) ?? courses[0]
      scheduleTarget = {
        date: request.days?.[0]?.date || formatLocalDateKey(date),
        period: weekQuery ? 0 : upcoming?.startPeriod || 0
      }
      title = t(weekQuery ? 'home.search.courses' : nextOnly ? 'home.answer.next' : 'home.answer.today')
      for (const course of courses.slice(0, nextOnly ? 1 : 4)) {
        const weekday = weekQuery && course.weekday ? t('schedule.weekday.' + course.weekday) : ''
        const time = [course.start, course.end].filter(Boolean).join('–')
        slots.push({ day: course.weekday, time })
        rows.push({ label: course.name, detail: join(weekday, time, course.room) })
      }
      break
    }
  }
  if (!rows.length) return null
  const stamp = join(snapshot.demo ? t('home.answer.demo') : at ? join(t('home.answer.saved'), formatTime(at)) : '', note)
  const kind = target === 'exams' ? 'exams' : weekQuery ? 'week' : 'today'
  const plan = titles.has('ai') && slots.length ? studyPlanFrom({ kind, slots }) : null
  return { target, title, stamp, rows, ...(taskList ? { taskList } : {}), ...(plan ? { plan } : {}),
    ...(scheduleTarget ? { scheduleTarget } : {}) }
}
