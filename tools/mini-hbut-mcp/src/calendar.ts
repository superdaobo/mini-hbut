import { z } from 'zod'
import { formatLocalDateKey } from '../../../apps/client/src/domain/civilDate'
import { examWindow } from '../../../apps/client/src/domain/examTime'
import { agendaDate, buildHomeAgenda } from '../../../apps/client/src/features/home/agenda'
import { date, Problem, type Options, type Snapshot } from './model'

type Query = { date?: string, days?: number }
export type View = { options: Options, now: Date, cache: Snapshot }

function header({ options, now, cache }: View, from: string, days: number) {
  const warnings: string[] = []
  const semester = cache.meta?.semester
  if (options.mode === 'demo') {
    warnings.push('这是模拟数据，请勿当作实际安排。')
  } else {
    warnings.push('仅来自本机教务缓存，未实时刷新，不含个人增删、调课备注或日程。')
    const age = now.getTime() - Date.parse(cache.sync_time ?? '')
    if (!Number.isFinite(age) || age < -300_000) warnings.push('上次同步时间不可靠，请先在 App 中刷新。')
    else if (age > 7 * 86_400_000) warnings.push('缓存已超过七天，请在 App 中核对变更。')
  }
  return {
    source: options.mode === 'demo' ? 'demo' as const : 'local_cache' as const,
    timezone: 'Asia/Shanghai' as const,
    semester: typeof semester === 'string' && /^\d{4}-\d{4}-[12]$/.test(semester) ? semester : null,
    syncedAt: cache.sync_time ?? null,
    locationsIncluded: options.locations,
    from,
    through: agendaDate(from, days - 1),
    warnings,
  }
}

function label(value: unknown) {
  if (typeof value !== 'string') return ''
  // 教务文本只作为数据。去掉换行、控制字符和双向控制符，限制工具上下文大小。
  return value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 120)
}

function room(view: View, value: unknown) {
  const location = view.options.locations && label(value)
  return location ? { location } : {}
}

const totalWeeks = z.union([z.number(), z.string().regex(/^\d{1,2}$/)])
function termDates({ meta }: Snapshot) {
  const start = date.safeParse(meta?.start_date).data
  const end = date.safeParse(meta?.end_date).data
  const weeks = Number(totalWeeks.safeParse(meta?.total_weeks).data)
  if (!start || !Number.isInteger(weeks) || weeks < 1 || weeks > 53 ||
    (meta?.end_date && (!end || end < start))) throw new Problem('MISSING_CALENDAR')
  const lastDay = agendaDate(start, weeks * 7 - 1)
  return { start, weeks, end: end && end < lastDay ? end : lastDay }
}

function readDays(view: View, term: ReturnType<typeof termDates>, from: string, days: number) {
  const agenda = buildHomeAgenda({
    today: from, week: 0, startDate: term.start, totalWeeks: term.weeks, complete: true,
    courses: view.cache.data, events: [],
  }).slice(0, days)
  return agenda.map(day => {
    const covered = day.week > 0 && day.date <= term.end
    let incomplete = covered && !day.complete
    const classes = covered ? day.items.flatMap(item => {
      const name = label(item.name)
      if (!name || !item.startPeriod || !item.endPeriod) {
        incomplete = true
        return []
      }
      // 不展开原始条目，连堂分组用的 key 也可能包含教师、班级、地点。
      return [{
        name, start: item.start, end: item.end,
        startPeriod: item.startPeriod, endPeriod: item.endPeriod, ...room(view, item.room),
      }]
    }) : []
    return { date: day.date, weekday: day.weekday, week: covered ? day.week : null, classes, incomplete }
  })
}

const incompleteWarning = '部分课程的周次或节次不完整，结果可能有遗漏。'
export function schedule(view: View, { date: from = formatLocalDateKey(view.now), days = 1 }: Query) {
  const result = header(view, from, days)
  const range = readDays(view, termDates(view.cache), from, days)
  if (range.some(day => !day.week)) result.warnings.push('教学周为空的日期超出这份课表的范围，不能据此判断没课。')
  if (range.some(day => day.incomplete)) result.warnings.push(incompleteWarning)
  return { ...result, days: range.map(({ incomplete: _, ...day }) => day) }
}

export function nextClass(view: View) {
  const result = header(view, formatLocalDateKey(view.now), 1)
  const term = termDates(view.cache)
  const clock = [view.now.getHours(), view.now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
  type Dated = ReturnType<typeof readDays>[number]['classes'][number] & { date: string }
  const ongoing: Dated[] = []
  const next: Dated[] = []
  if (result.from < term.start || result.from > term.end) {
    result.warnings.push('今天不在缓存学期内，仅能查询这份课表覆盖的日期。')
  }
  // 单双周或长假可能让下一节课晚于七天。逐周查找，找到首个时段就停止，不再请求 Bridge。
  let cursor = result.from < term.start ? term.start : result.from
  while (cursor <= term.end) {
    for (const day of readDays(view, term, cursor, 7)) {
      if (day.date > term.end) break
      result.through = day.date
      if (day.incomplete && !result.warnings.includes(incompleteWarning)) result.warnings.push(incompleteWarning)
      for (const item of day.classes) {
        if (day.date === result.from && item.start <= clock) {
          if (item.end > clock) ongoing.push({ date: day.date, ...item })
        } else if (!next.length || next[0].start === item.start) {
          next.push({ date: day.date, ...item })
        }
      }
      if (next.length) return { ...result, ongoing, next }
    }
    cursor = agendaDate(cursor, 7)
  }
  return { ...result, ongoing, next }
}

const examSchema = z.object({
  course_name: z.string(), date: z.string(),
  start_time: z.string().nullish(), end_time: z.string().nullish(), location: z.string().nullish(),
})
export function exams(view: View, query: Query) {
  const result = header(view, query.date ?? formatLocalDateKey(view.now), query.days ?? 30)
  let incomplete = false
  let timeMissing = false
  const entries = view.cache.data.flatMap(row => {
    const exam = examSchema.safeParse(row).data
    const name = label(exam?.course_name)
    if (!exam || !name) { incomplete = true; return [] }
    const range = exam.start_time?.trim() ? [exam.start_time, exam.end_time].filter(Boolean)
      .map(value => value?.trim().replace(/^(\d{1,2}:\d\d):\d\d$/, '$1')).join('-') : ''
    const time = examWindow(exam.date, range)
    if (!time) { incomplete = true; return [] }
    if (time.day < result.from || time.day > result.through || (!query.date && time.end <= view.now.getTime())) return []
    if (!time.time.includes('–')) timeMissing = true
    return [{ name, date: time.day, time: time.time || null, ...room(view, exam.location) }]
  })
  entries.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'))
  if (!result.semester && view.options.mode === 'local') result.warnings.push('这份排考缓存未标明学期，仅按已知日期筛选。')
  if (incomplete) result.warnings.push('部分排考缺少有效日期或课程名，未计入结果。')
  if (timeMissing) result.warnings.push('部分考试缺少开始或结束时刻，请以教务通知为准。')
  return { ...result, exams: entries }
}
