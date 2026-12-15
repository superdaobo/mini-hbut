/** 教学校历使用本地民用时间。首页、课表、空教室、通知和小组件共用这份节次表。 */
export const timeSchedule = [
  { p: 1, start: '08:20', end: '09:05' },
  { p: 2, start: '09:10', end: '09:55' },
  { p: 3, start: '10:15', end: '11:00' },
  { p: 4, start: '11:05', end: '11:50' },
  { p: 5, start: '14:00', end: '14:45' },
  { p: 6, start: '14:50', end: '15:35' },
  { p: 7, start: '15:55', end: '16:40' },
  { p: 8, start: '16:45', end: '17:30' },
  { p: 9, start: '18:30', end: '19:15' },
  { p: 10, start: '19:20', end: '20:05' },
  { p: 11, start: '20:10', end: '20:55' }
]

export const MAX_PERIOD = timeSchedule.length

export const periodTimeMap: Record<number, { start: string; end: string }> = Object.fromEntries(
  timeSchedule.map(({ p, start, end }) => [p, { start, end }])
)

export const periodClocks = timeSchedule.map(({ start, end }) =>
  [...start.split(':'), ...end.split(':')].map(Number)
)

export const periodMinutes = periodClocks.map(([h, m, endHour, endMinute], index) => ({
  period: timeSchedule[index].p,
  start: h * 60 + m,
  end: endHour * 60 + endMinute
}))
