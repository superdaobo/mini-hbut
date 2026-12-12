/** 校园助手只接收用户当前可见的时间段。禁止把课程对象、搜索词或个人资料作为提示词传递。 */
export type StudyKind = 'today' | 'week' | 'exams'
export type StudySlot = { time: string; day?: string | number }
export interface StudyPlan {
  kind: StudyKind
  slots: StudySlot[]
}

const clock = (text: string) => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text)
  return match ? match[1].padStart(2, '0') + ':' + match[2] : ''
}

function dayKey(value: unknown): string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return ''
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : ''
}

export function studyPlanFrom(input: unknown): StudyPlan | null {
  if (!input || typeof input !== 'object') return null
  const { kind, slots } = input as Record<string, unknown>
  if (kind !== 'today' && kind !== 'week' && kind !== 'exams') return null
  if (!Array.isArray(slots)) return null
  const result: StudySlot[] = []
  for (const slot of slots.slice(0, kind === 'exams' ? 2 : 4)) {
    if (typeof slot?.time !== 'string' || slot.time.length > 11) continue
    const [start, end, extra] = slot.time.split(/[–-]/)
    const from = clock(start)
    const to = clock(end ?? '')
    if (!from || extra !== undefined || (end !== undefined && (!to || to <= from))) continue
    const time = to ? from + '–' + to : from
    if (kind === 'exams') {
      const day = dayKey(slot.day)
      if (day) result.push({ day, time })
    } else if (kind === 'week') {
      if (Number.isInteger(slot.day) && slot.day >= 1 && slot.day <= 7) result.push({ day: slot.day, time })
    } else {
      result.push({ time })
    }
  }
  return result.length ? { kind, slots: result } : null
}

export function studyTimes(plan: StudyPlan, t: (key: string) => string) {
  return plan.slots.map(({ day, time }) => {
    if (typeof day === 'number') return t('schedule.weekday.' + day) + ' ' + time
    return day ? day + ' ' + time : time
  }).join(' / ')
}
