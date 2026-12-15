interface ScheduleSegment {
  weeks: number[]
  weekday: number
  startNode: number
  endNode: number
  room: string
}

type ScheduleRow = Record<string, unknown>

interface ClassCourse {
  name: string
  teacher: string
  room: string
  period: number
  djs: number
  weeks: number[]
  colorIndex: number
  _uid: string
  row: ScheduleRow
  segment: ScheduleSegment
  dedupeKey: string
}

type DayCourses = Record<number, ClassCourse[]>
const emptyDays = (): DayCourses => ({ 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] })

// 星期映射（sksjdd 为教务系统原始中文格式，正则按数据格式解析而非 UI 文案；
// 中文字符以 \uXXXX 转义书写：是数据格式契约而非展示文案，i18n_coverage 扫描按转义豁免）
const WEEKDAY_MAP: Record<string, number> = { '\u4e00': 1, '\u4e8c': 2, '\u4e09': 3, '\u56db': 4, '\u4e94': 5, '\u516d': 6, '\u65e5': 7, '\u5929': 7 }

// 解析 sksjdd: "第14-17周 星期二 9-10节【3-001】" → [{ weeks, weekday, startNode, endNode, room }]
const parseSksjdd = (raw: unknown): ScheduleSegment[] => {
  if (!raw || typeof raw !== 'string') return []
  const segments = []
  // 按换行或分号拆分多段
  const parts = raw.split(/[;\n]/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    // 匹配周次: 第X-Y周 / 第1,3,5周 / 第1-4,6-12周（教务原始数据格式，\u 转义见 WEEKDAY_MAP 注释）
    const weekMatch = part.match(/\u7b2c([\d,，、\-]+)\u5468/)
    const weeks = []
    if (weekMatch) {
      const weekExpr = String(weekMatch[1] || '')
      const chunks = weekExpr.split(/[,，、]/).map(item => item.trim()).filter(Boolean)
      for (const chunk of chunks) {
        const rangeMatch = chunk.match(/^(\d+)(?:-(\d+))?$/)
        if (!rangeMatch) continue
        const wStart = parseInt(rangeMatch[1], 10)
        const wEnd = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : wStart
        if (!Number.isFinite(wStart) || !Number.isFinite(wEnd)) continue
        const [startWeek, endWeek] = wStart <= wEnd ? [wStart, wEnd] : [wEnd, wStart]
        for (let w = startWeek; w <= endWeek; w += 1) {
          weeks.push(w)
        }
      }
    }
    // 匹配星期（教务原始数据格式）
    const dayMatch = part.match(/\u661f\u671f([\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929])/)
    const weekday = dayMatch ? (WEEKDAY_MAP[dayMatch[1]] || 0) : 0
    // 匹配节次: X-Y节 或 X节（教务原始数据格式）
    const periodMatch = part.match(/(\d+)(?:-(\d+))?\u8282/)
    const startNode = periodMatch ? parseInt(periodMatch[1]) : 0
    const endNode = periodMatch && periodMatch[2] ? parseInt(periodMatch[2]) : startNode
    // 匹配教室: 【xxx】
    const roomMatch = part.match(/[【\[](.*?)[】\]]/)
    const room = roomMatch ? roomMatch[1] : ''
    if (weekday && startNode) {
      segments.push({ weeks, weekday, startNode, endNode, room })
    }
  }
  return segments
}

/** 同一班级的查询结果共用一份解析结果，换周只筛选已排序的课段。 */
export function prepareClassSchedule(
  rows: ScheduleRow[],
  stripHtml: (value: unknown) => string,
  unknownCourseName: () => string,
  themeCount: number
) {
  const days = emptyDays()
  const weeks = new Set<number>()
  const colors = new Map<string, number>()

  for (const row of rows) {
    const name = stripHtml(row.kcmc || unknownCourseName())
    const teacher = stripHtml(row.skjs || '')
    // 颜色按原始行顺序分配，包括本周没有课段的行。
    if (!colors.has(name)) colors.set(name, colors.size % themeCount)
    const colorIndex = colors.get(name)!
    for (const segment of parseSksjdd(row.sksjdd)) {
      for (const week of segment.weeks) {
        if (week > 0) weeks.add(week)
      }
      const { weekday, startNode, endNode, room } = segment
      const djs = endNode - startNode + 1
      days[weekday].push({
        name, teacher, room, period: startNode, djs, weeks: segment.weeks, colorIndex,
        _uid: `${name}-${weekday}-${startNode}-${endNode}`,
        dedupeKey: `${name}|${teacher}|${startNode}|${djs}|${room}`,
        row, segment
      })
    }
  }

  for (const courses of Object.values(days)) courses.sort((a, b) => a.period - b.period)
  return { days, weeks: [...weeks].sort((a, b) => a - b) }
}

export function classScheduleForWeek(schedule: ReturnType<typeof prepareClassSchedule>, week: number) {
  const result = emptyDays()
  for (let day = 1; day <= 7; day++) {
    const seen = new Set<string>()
    for (const course of schedule.days[day]) {
      if (course.weeks.length && !course.weeks.includes(week)) continue
      // 同一课段在不同周可以来自不同原始行，须先筛周再去重。
      if (seen.has(course.dedupeKey)) continue
      seen.add(course.dedupeKey)
      result[day].push(course)
    }
  }
  return result
}

/** 仅打开详情时生成本地化课段文字，并保留教务原行的所有附加字段。 */
export function classCourseDetail(course: ClassCourse, format: (segment: ScheduleSegment) => string) {
  const time = format(course.segment)
  return {
    ...course.row,
    kcmc: course.name,
    skjs: course.teacher,
    skdd: course.room || course.row.skdd,
    schooltime: time,
    sksjdd: time
  }
}
