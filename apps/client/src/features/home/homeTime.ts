import type { StudyDeadline } from '../../utils/study_deadlines'

export const formatTime = (timestamp: number) => {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' +
    pad(date.getHours()) + ':' + pad(date.getMinutes())
}

export const deadlineLabel = (item: StudyDeadline, t: (key: string) => string) =>
  t(item.kind === 'work' ? 'home.focus.workDue' : 'home.focus.examDue')

export const deadlineDetail = (item: StudyDeadline, t: (key: string) => string) =>
  formatTime(item.nearest) + (item.count > 1 ? ' · ' + t('home.focus.dueCount').replace('{n}', String(item.count)) : '')
