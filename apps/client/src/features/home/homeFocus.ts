import { daysToExam } from '../../domain/examTime'
import { POWER_ALERT_THRESHOLD } from '../../utils/notify_center_util'
import { fresh, type HomeSnapshot } from './homeSnapshot'
import { deadlineDetail, deadlineLabel } from './homeTime'
import type { StudyDeadline } from '../../utils/study_deadlines'

const hour = 3600000
export const focusKinds = ['exams', 'electricity', 'chaoxing_hub', 'grades'] as const
export type FocusKind = typeof focusKinds[number]
export type FocusAction = 'dismiss' | 'later' | 'mute'
export interface HomeFocus {
  taskList?: StudyDeadline['kind']
  kind: FocusKind
  key: string
  until: number
  title: string
  detail: string
}

interface Suppression {
  muted?: boolean
  until?: number
  key?: string
}

export type FocusPreferences = Partial<Record<FocusKind, Suppression>>

export function readFocusPreferences(storageKey: string, now: number): FocusPreferences {
  const result: FocusPreferences = {}
  if (!storageKey) return result
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '{}')
    for (const kind of focusKinds) {
      const item = data?.[kind]
      if (item?.muted === true) result[kind] = { muted: true }
      else if (Number.isFinite(item?.until) && item.until > now && item.until <= now + 48 * hour) {
        result[kind] = { until: item.until, key: typeof item.key === 'string' ? item.key : undefined }
      }
    }
  } catch { /* 首次使用或数据损坏 */ }
  return result
}

export function suppressFocus(previous: FocusPreferences, item: HomeFocus, action: FocusAction, now: number) {
  // 仅保留类别、时间和事件编号。列表有界，不保存成绩、教室或电表读数。
  const change: Suppression = action === 'mute' ? { muted: true }
    : action === 'later' ? { until: Math.min(item.until, now + hour) }
    : { key: item.key, until: item.until }
  return { ...previous, [item.kind]: change }
}

export function selectHomeFocus(snapshot: HomeSnapshot, prefs: FocusPreferences, now: number,
                                t: (key: string) => string): HomeFocus[] {
  const items: HomeFocus[] = []
  const add = (item: HomeFocus) => {
    const rule = prefs[item.kind]
    if (rule?.muted || item.until <= now || items.length >= 2) return
    if (rule?.until && rule.until > now && (!rule.key || rule.key === item.key)) return
    items.push(item)
  }

  // 只提示有明确起止时刻的当日及次日考试，结束即消隐。每类最多占一个位置。
  const exam = snapshot.exams.find(item => item.time.includes('–') && item.end > now)
  if (exam && fresh(snapshot.examAt, now, 24 * hour)) {
    const days = daysToExam(exam.day, new Date(now))
    if (days === 0 || days === 1) {
      add({ kind: 'exams', key: String(exam.start), until: exam.end,
        title: t(days === 0 ? 'home.focus.examToday' : 'home.focus.examTomorrow') + ' · ' + exam.name,
        detail: [exam.time, exam.location].filter(Boolean).join(' · ') })
    }
  }

  const low = snapshot.meters.filter(item => fresh(item.timestamp, now, 6 * hour) &&
    item.quantity !== null && item.quantity < POWER_ALERT_THRESHOLD)
  if (low.length) {
    add({ kind: 'electricity', key: low.map(m => m.kind).join('-'),
      until: Math.min(...low.map(m => m.timestamp)) + 6 * hour,
      title: t('home.focus.lowPower'),
      detail: low.map(m => t(m.kind === 'ac' ? 'home.answer.ac' : 'home.answer.power') +
        ' ' + m.quantity?.toFixed(2) + ' kWh').join(' · ') })
  }

  const due = snapshot.deadlines[0]
  if (due && fresh(due.sampledAt, now, 10 * 60000)) {
    add({ kind: 'chaoxing_hub', taskList: due.kind, key: due.kind + '-' + due.nearest, until: due.nearest,
      title: deadlineLabel(due, t), detail: deadlineDetail(due, t) })
  }

  if (!low.length) {
    const soon = snapshot.meters.find(meter => meter.estimate && meter.estimate.until > now && meter.estimate.days < 2)
    if (soon?.estimate) {
      add({ kind: 'electricity', key: 'estimate-' + soon.kind, until: soon.estimate.until,
        title: t('home.focus.powerEstimate'),
        detail: t(soon.kind === 'ac' ? 'home.answer.ac' : 'home.answer.power') + ' · ' + soon.quantity?.toFixed(2) + ' kWh' })
    }
  }

  if (fresh(snapshot.gradeUpdateAt, now, 24 * hour)) {
    add({ kind: 'grades', key: String(snapshot.gradeUpdateAt), until: snapshot.gradeUpdateAt + 24 * hour,
      title: t('notify.notice.gradesChanged'), detail: t('home.focus.gradeHint') })
  }
  return items
}
