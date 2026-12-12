import { MAX_PERIOD } from '../../domain/academicPeriods'
import { formatLocalDateKey } from '../../domain/civilDate'
import { dayPart } from '../../domain/classroomSlot'
import type { AgendaDay, AgendaItem } from './agenda'

type Scope = 'next' | 'current' | 'first' | 'last' | 'list' | 'upcoming'
type Part = 'morning' | 'afternoon' | 'evening'
interface Question {
  scope: Scope
  offset?: number
  weekday?: number
  part?: Part
  period?: number
}

const relativeDay = /^(今天|今日|本日|today|明天|明日|tomorrow|后天|明後日|dayaftertomorrow)/
const weekdays = '一二三四五六日'
const nextLesson = /^(?:下一?[节堂]课?|next(?:class|course)|次の授業)/
const nextDetail = /^(?:是?什么课|上什么课?|是?啥课|上啥课?|在哪[里儿]?(?:上课?)?|什么时间|什么时候(?:上课|开始)?|几点(?:开始|上课?)?|教室|どこ|はどこ|は何時)?$/
const currentLesson = /^(?:现在|这节课?|当前|这堂课)(?:有课吗|上什么课?|上啥课?|在哪[里儿]?|是什么课|几点下课|还有多久下课)?$/
const classEnd = /^(?:离|距|距离)?下课还(?:有|要|剩)?(?:多久|多少分钟)$|^(?:还[有要剩]?)?(?:多少分钟|多久|什么时候|几点)下课$/
const parts: [Part, RegExp][] = [
  ['morning', /^(早上|上午|早晨|morning|午前|朝)/],
  ['afternoon', /^(下午|afternoon|午後)/],
  ['evening', /^(晚上|晚间|evening|night|夜)/]
]

// Only whole, short questions qualify. A course title, room search, teacher,
// exam or grade query must remain available to its own search provider.
export function parseAgendaQuestion(input: string): Question | null {
  if (!input.trim()) return { scope: 'upcoming' }
  if (input.length > 80) return null
  let text = input.normalize('NFKC').toLowerCase().replace(/[\s?？。.！!]/g, '')
    .replace(/^(请问|帮我查一下|查一下|看看|查查)/, '').replace(/^(我的|我|my)/, '')
  if ((nextLesson.test(text) && nextDetail.test(text.replace(nextLesson, ''))) ||
      /^(when|where|what)(is|'s|’s)(my)?nextclass$/.test(text)) return { scope: 'next' }
  if (currentLesson.test(text) || classEnd.test(text) ||
      /^(currentclass|whendoes(my|this)?classend|今の授業|何時に終わる)$/.test(text)) {
    return { scope: 'current' }
  }

  text = text.replace(/^(今|明)(早|晚)/, (_, day, part) => day + '天' + (part === '早' ? '早上' : '晚上'))
    .replace(/^tonight/, 'todayevening')
    .replace(/^(classes|firstclass|lastclass|schedule)(today|tomorrow)(morning|afternoon|evening)?$/, '$2$3$1')
  const result: Question = { scope: 'list' }
  const date = relativeDay.exec(text)?.[0]
  const week = /^(?:周|星期|礼拜)([一二三四五六日天])/.exec(text)
  if (date) {
    result.offset = /^(明天|明日|tomorrow)$/.test(date) ? 1 : /^(后天|明後日|dayaftertomorrow)$/.test(date) ? 2 : 0
    text = text.slice(date.length)
  } else if (week) {
    result.weekday = weekdays.indexOf(week[1].replace('天', '日')) + 1
    text = text.slice(week[0].length)
  }
  text = text.replace(/^(我的|我|的|の)/, '')
  for (const [part, pattern] of parts) {
    if (pattern.test(text)) {
      result.part = part
      text = text.replace(pattern, '').replace(/^(的|の)/, '')
      break
    }
  }
  if (/^(有(没有)?)?早[八8](课)?(吗|么)?$/.test(text)) {
    if (result.part && result.part !== 'morning') return null
    return { ...result, period: 1 }
  }
  const period = /^第([1-9]\d?)节(?:课)?(?:上什么课?|在哪[里儿]?|有课吗)?$/.exec(text)
  if (period && Number(period[1]) <= MAX_PERIOD && !result.part) return { ...result, period: Number(period[1]) }
  const edge = /^(第一[节门堂]|最早[一的]?[节门]?|最后一[节门堂]|firstclass|lastclass|最初の授業|最後の授業)课?(?:是什么课?|上什么课?|几点(?:上课?|开始|下课)?|在哪[里儿]?上?|什么时候)?$/.exec(text)
  if (edge) return { ...result, scope: /^(最后|last|最後)/.test(edge[1]) ? 'last' : 'first' }
  if (result.offset === undefined && !result.part && !result.weekday) return null
  return /^(课表|课程|课|有(没有|什么|哪些|几节|啥)?课(吗|么)?|上什么课|上啥课|要上课吗|要上课么|classes|schedule|class|時間割|授業(ある)?|授業はある)?$/.test(text)
    ? result : null
}

export interface AgendaReply {
  day: AgendaDay
  items: AgendaItem[]
  heading: string
  period: number
  empty: string
  partial: boolean
}

const byPeriod = (item: AgendaItem, query: Question) => {
  if (item.kind !== 'course') return false
  const start = item.startPeriod ?? 0
  const end = item.endPeriod ?? start
  if (query.period) return start <= query.period && query.period <= end
  if (query.part) {
    const part = parts.findIndex(([key]) => key === query.part)
    return start > 0 && dayPart(start) <= part && part <= dayPart(end)
  }
  return true
}

export function agendaReply(query: Question, days: readonly AgendaDay[], now: Date, t: (key: string) => string): AgendaReply | null {
  const today = days[0]
  if (!today || today.date !== formatLocalDateKey(now)) return null
  const minute = now.getHours() * 60 + now.getMinutes()
  const { scope, part, weekday, period } = query
  const requested = weekday ? days.find(item => item.weekday === weekday) : days[query.offset ?? 0]
  if (!requested) return null
  let day = requested
  let items: AgendaItem[]
  let partial = !day.complete
  let heading = ''
  let empty = 'home.answer.noClass'
  if (scope === 'next' || scope === 'upcoming') {
    // Explicit “next class” never means a class already in progress. The
    // empty search box still shows what is happening right now, including events.
    const match = (item: AgendaItem, candidate: AgendaDay) => scope === 'next'
      ? item.kind === 'course' && (candidate !== today || item.startMinutes > minute)
      : candidate !== today || item.endMinutes > minute
    const index = days.findIndex(candidate => candidate.items.some(item => match(item, candidate)))
    if (index < 0) {
      if (scope === 'upcoming') return null
      const uncertain = days.length < 7 || days.some(candidate => !candidate.complete)
      return { day: today, items: [], period: 0, partial: uncertain,
        heading: t('home.answer.nextClass'),
        empty: uncertain ? t('home.answer.incomplete') : t('home.answer.noUpcoming').replace('{date}', days[6].date) }
    }
    day = days[index]
    const eligible = day.items.filter(item => match(item, day))
    items = eligible.filter(item => item.startMinutes === eligible[0].startMinutes)
    partial = days.slice(0, index + 1).some(candidate => !candidate.complete)
    heading = t(scope === 'next' ? 'home.answer.nextClass' : 'home.answer.next')
  } else {
    const courses = day.items.filter(item => byPeriod(item, query))
    if (scope === 'current') {
      items = courses.filter(item => item.startMinutes <= minute && minute < item.endMinutes)
      heading = items.length ? t('home.answer.currentClass') : ''
      empty = 'home.answer.noCurrent'
    } else if (scope === 'first' || scope === 'last') {
      const start = courses[scope === 'first' ? 0 : courses.length - 1]?.startMinutes
      items = courses.filter(item => item.startMinutes === start)
      heading = t(scope === 'first' ? 'home.agenda.first' : 'home.answer.lastClass')
    } else {
      items = courses
      if (period) heading = t('classroom.period.title').replace('{n}', String(period))
    }
  }
  const date = day === today ? t('home.agenda.today') : day === days[1] ? t('home.agenda.tomorrow')
    : day.date.slice(5) + ' ' + t('schedule.weekday.' + day.weekday)
  return {
    day, items, partial, period: period || items[0]?.startPeriod || 0,
    heading: [date, part && t('classroom.time.' + part), heading].filter(Boolean).join(' · '),
    empty: t(partial ? 'home.answer.incomplete' : empty)
  }
}
