import { daysToExam, examWindow } from './examTime'

const toSafeText = (value: unknown) => String(value ?? '').trim()

export interface NormalizedExam {
  course_name: string
  exam_type: string
  exam_date: string
  exam_time: string
  location: string
  seat_no: string
  is_tomorrow?: boolean
}

export const normalizeExam = (item: unknown): NormalizedExam => {
  const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
  const dateText = toSafeText(raw.exam_date || raw.date)
  const timeText = toSafeText(raw.exam_time || raw.start_time)
  return {
    course_name: toSafeText(raw.course_name),
    exam_type: toSafeText(raw.exam_type),
    exam_date: dateText,
    exam_time: timeText,
    location: toSafeText(raw.location),
    seat_no: toSafeText(raw.seat_no || raw.seat_number)
  }
}

function ordered(exams: unknown[]) {
  return exams.map(normalizeExam)
    .filter(exam => exam.course_name || exam.exam_date || exam.exam_time)
    .map(exam => ({ exam, when: examWindow(exam.exam_date, exam.exam_time) }))
    .sort((a, b) => (a.when?.start ?? Infinity) - (b.when?.start ?? Infinity))
}

/** The signature uses the original school date/time text, including its separators. */
export function pickUpcomingExams(exams: unknown, limit = 8, now = new Date()): NormalizedExam[] {
  if (!Array.isArray(exams)) return []
  return ordered(exams)
    .filter(entry => !entry.when || entry.when.end > now.getTime())
    .slice(0, Math.max(0, limit))
    .map(({ exam, when }) => ({
      ...exam,
      is_tomorrow: when != null && daysToExam(when.day, now) === 1
    }))
}

/** Ignore unverified data. Only a valid, successful empty result may clear the widget. */
export function examWidgetSnapshot(rows: unknown, now = new Date()) {
  if (!Array.isArray(rows)) return null
  const dated = ordered(rows).flatMap(({ exam, when }) => when ? [{ exam, when }] : [])
  if (rows.length && !dated.length) return null
  const exams = dated
    .filter(({ when }) => when.end > now.getTime())
    .slice(0, 3)
    .map(({ exam, when }) => ({
      course_name: exam.course_name,
      exam_date: when.day,
      exam_time: exam.exam_time,
      location: exam.location,
      seat_no: exam.seat_no
    }))
  return {
    exams,
    days_left: daysToExam(exams[0]?.exam_date, now) ?? -1,
    updated_at: now.toISOString()
  }
}
