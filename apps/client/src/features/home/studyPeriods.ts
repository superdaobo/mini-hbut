import { periodMinutes } from '../../domain/academicPeriods'
import { classroomSlotFrom, dayPart, type ClassroomSlot } from '../../domain/classroomSlot'
import { parseLocalIsoDate } from '../../domain/civilDate'
import type { ExamTime } from '../../domain/examTime'
import type { AgendaDay } from './agenda'

export interface StudyPeriod {
  period: number
  state: 'past' | 'busy' | 'free'
  /** First period of the uninterrupted run. Zero denotes an unavailable period. */
  run: number
}

// This answers only "when am I free?". Only the user can start a classroom
// lookup, and only a matching school response can confirm an available room.
export function studyPeriods(day: AgendaDay, exams: readonly ExamTime[] | undefined, now: Date): StudyPeriod[] | null {
  const midnight = parseLocalIsoDate(day.date)
  if (!midnight || !day.complete || !exams || !Number.isFinite(now.getTime())) return null
  const at = (minute: number) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate(), 0, minute).getTime()
  const occupied = day.items.map(item => ({ start: at(item.startMinutes), end: at(item.endMinutes) }))
  for (const exam of exams) {
    if (exam.day === day.date) occupied.push({ start: exam.start, end: exam.end })
  }
  if (occupied.some(item => !Number.isFinite(item.start) || !Number.isFinite(item.end) || item.end <= item.start)) return null
  const overlaps = (start: number, end: number) => occupied.some(item => item.start < end && item.end > start)

  const result: StudyPeriod[] = []
  for (const { period, start, end } of periodMinutes) {
    const from = at(start)
    const until = at(end)
    // Do not suggest the last few minutes of a period as a study session.
    const state = until - now.getTime() < 30 * 60000 ? 'past' : overlaps(from, until) ? 'busy' : 'free'
    const previous = result[result.length - 1]
    // A meeting in the recess can split two otherwise free periods.
    const joined = previous?.run && dayPart(previous.period) === dayPart(period) &&
      !overlaps(at(periodMinutes[previous.period - 1].end), from)
    result.push({ period, state, run: state !== 'free' ? 0 : joined ? previous.run : period })
  }
  return result
}

export function firstStudyPair(periods: readonly StudyPeriod[]) {
  const first = periods.find(p => p.run)
  if (!first) return []
  return periods.filter(p => p.run === first.run).slice(0, 2).map(p => p.period)
}

export function pickStudyPeriods(periods: readonly StudyPeriod[], selected: number[], tap: number): number[] {
  const run = periods[tap - 1]?.run
  if (!run) return selected
  // Tap inside a range to keep just that period. Another free period in
  // the same run extends the range. Crossing a break starts a new selection.
  if (!selected.length || selected.includes(tap) || selected.some(p => periods[p - 1]?.run !== run)) return [tap]
  const start = Math.min(selected[0], tap)
  const end = Math.max(selected[selected.length - 1], tap)
  return periods.slice(start - 1, end).map(p => p.period)
}

export function studySelection(day: AgendaDay, periods: readonly StudyPeriod[], selected: number[], now: Date): ClassroomSlot | null {
  const slot = classroomSlotFrom({ date: day.date, week: day.week, periods: selected }, now)
  if (!slot) return null
  const run = periods[selected[0] - 1]?.run
  return run && selected.every(p => periods[p - 1]?.run === run) ? slot : null
}
