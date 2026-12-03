// src/utils/widget_snapshot.ts
// 纯函数：从 Schedule_Cache 派生 TodayCourseSnapshot，无 I/O、无副作用

import type {
  TodayCourseSnapshot,
  WidgetCourse,
  WidgetScheduleIndex
} from '@mini-hbut/capacitor-plugin-mini-hbut-widget'
// #621：深链生成逻辑统一收敛到 src/platform/deep_link.ts（单一 minihbut:// 入口），此处仅薄委托。
import { buildMiniHbutDeepLink } from '../platform/deep_link'

/**
 * 节次 → 时间映射表（与 Dashboard / notify_center 保持一致）
 * 用于当 cache 条目缺少 time_start/time_end 时，从 period 推导
 */
const PERIOD_TIME_MAP: Record<number, { start: string; end: string }> = {
  1: { start: '08:20', end: '09:05' },
  2: { start: '09:10', end: '09:55' },
  3: { start: '10:15', end: '11:00' },
  4: { start: '11:05', end: '11:50' },
  5: { start: '14:00', end: '14:45' },
  6: { start: '14:50', end: '15:35' },
  7: { start: '15:55', end: '16:40' },
  8: { start: '16:45', end: '17:30' },
  9: { start: '18:30', end: '19:15' },
  10: { start: '19:20', end: '20:05' },
  11: { start: '20:10', end: '20:55' },
  12: { start: '21:00', end: '21:45' },
  13: { start: '21:50', end: '22:35' },
  14: { start: '22:40', end: '23:25' },
}

// ─── 辅助工具 ───────────────────────────────────────────────────────────────

const toSafeString = (v: unknown): string => String(v ?? '').trim()

const toPositiveInt = (v: unknown, fallback: number): number => {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

/**
 * 判断字符串是否为合法 HH:mm 格式
 */
const isValidTimeStr = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{2}:\d{2}$/.test(s)

// ─── 导出的纯函数 ─────────────────────────────────────────────────────────────

/**
 * 返回 Asia/Shanghai 时区下的 "YYYY-MM-DD" 日期字符串
 * 使用 Intl.DateTimeFormat 固定时区，避免设备本地时区差异
 */
export function formatLocalDate(now: Date): string {
  const formatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  // zh-CN 格式为 "2024/01/15"，需要转换为 "2024-01-15"
  const parts = formatter.formatToParts(now)
  const year = parts.find(p => p.type === 'year')?.value ?? '1970'
  const month = parts.find(p => p.type === 'month')?.value ?? '01'
  const day = parts.find(p => p.type === 'day')?.value ?? '01'
  return `${year}-${month}-${day}`
}

/**
 * 返回 Asia/Shanghai 时区下的 ISO weekday（1=周一 ... 7=周日）
 */
export function getIsoWeekday(now: Date): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
  })
  const weekdayStr = formatter.format(now)
  // en-US short weekday: Sun, Mon, Tue, Wed, Thu, Fri, Sat
  const map: Record<string, number> = {
    Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7,
  }
  return map[weekdayStr] ?? 1
}

/**
 * 解析 "YYYY-MM-DD" 为 UTC 午夜毫秒时间戳（非法输入返回 null）
 * 统一用 UTC 午夜对齐，避免时区/夏令时对「天数差」计算的干扰
 */
function parseUtcMidnightMs(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (!m) return null
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`)
  return Number.isFinite(ms) ? ms : null
}

/**
 * #759：按开学日期锚点推算「当前真实周次」（Asia/Shanghai 日期语义）
 * - 第 1 周 = start_date 起始的 7 天（与课表 week_index 契约语义一致）
 * - 今天早于开学日（未开学）→ 返回 0，由调用方回退到缓存周次
 * - 结果钳制到 [1, totalWeeks]；start_date 非法/解析失败 → 返回 0
 */
export function resolveWeekIndexFromAnchor(
  startDate: string,
  now: Date,
  totalWeeks = 25,
): number {
  const startMs = parseUtcMidnightMs(startDate)
  if (startMs == null) return 0
  const todayMs = parseUtcMidnightMs(formatLocalDate(now))
  if (todayMs == null) return 0
  const DAY_MS = 24 * 60 * 60 * 1000
  const days = Math.floor((todayMs - startMs) / DAY_MS)
  if (days < 0) return 0
  const maxWeek = Number.isFinite(totalWeeks) && totalWeeks >= 1 ? Math.floor(totalWeeks) : 25
  return Math.min(Math.floor(days / 7) + 1, maxWeek)
}

/**
 * 从 cache 数组中提取指定 weekIndex + weekday 的课程
 * - 按 week_index（或 weeks 数组）+ weekday 过滤
 * - 跨周重复实例去重（按 name+period_start+period_end+location 组合）
 * - 排序：time_start 升序，平局按 period_start 升序
 */
export function extractCoursesOfDay(
  cache: unknown[],
  weekIndex: number,
  weekday: number,
): WidgetCourse[] {
  if (!Array.isArray(cache) || cache.length === 0) return []

  const results: WidgetCourse[] = []

  for (const item of cache) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>

    // ── 匹配 weekday ──
    const itemWeekday = toPositiveInt(entry.weekday ?? entry.day, 0)
    if (itemWeekday !== weekday) continue

    // ── 匹配 week_index ──
    // 支持两种格式：
    //   1) entry.week_index === weekIndex（单值）
    //   2) entry.weeks 数组包含 weekIndex
    const hasWeekIndex = 'week_index' in entry
    const hasWeeks = 'weeks' in entry && Array.isArray(entry.weeks)

    if (hasWeekIndex) {
      if (toPositiveInt(entry.week_index, 0) !== weekIndex) continue
    } else if (hasWeeks) {
      const weeks = (entry.weeks as unknown[])
        .map(w => Number(w))
        .filter(w => Number.isFinite(w) && w > 0)
      if (!weeks.includes(weekIndex)) continue
    }
    // 如果既没有 week_index 也没有 weeks，仍然包含（防御性：可能是自定义课程无周次限制）

    // ── 提取字段 ──
    const name = toSafeString(entry.name)
    if (!name) continue // 无课程名则跳过

    const periodStart = toPositiveInt(
      entry.period_start ?? entry.period ?? entry.start_period,
      0,
    )
    if (periodStart < 1 || periodStart > 14) continue

    const periodEnd = resolvePeriodEnd(entry, periodStart)

    const timeStart = resolveTimeStart(entry, periodStart)
    const timeEnd = resolveTimeEnd(entry, periodEnd)

    const location = toSafeString(entry.location ?? entry.room_code ?? entry.room)
    const teacher = toSafeString(entry.teacher)
    const color = typeof entry.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(entry.color)
      ? entry.color
      : undefined

    // ── 去重：同名同地点的课程，如果节次有重叠或相邻则合并 ──
    const trimmedName = name.slice(0, 80)
    const trimmedLocation = location.slice(0, 80)
    const existingIdx = results.findIndex(r =>
      r.name === trimmedName &&
      r.location === trimmedLocation &&
      // 节次有重叠或相邻（periodStart <= existing.period_end + 1）
      periodStart <= r.period_end + 1 && periodEnd >= r.period_start - 1
    )
    if (existingIdx >= 0) {
      // 合并：扩展已有条目的范围
      const existing = results[existingIdx]
      const newStart = Math.min(existing.period_start, periodStart)
      const newEnd = Math.max(existing.period_end, periodEnd)
      results[existingIdx] = {
        ...existing,
        period_start: newStart,
        period_end: newEnd,
        time_start: newStart < existing.period_start ? timeStart : existing.time_start,
        time_end: newEnd > existing.period_end ? timeEnd : existing.time_end,
      }
      continue
    }

    const course: WidgetCourse = {
      period_start: periodStart,
      period_end: periodEnd,
      time_start: timeStart,
      time_end: timeEnd,
      name: name.slice(0, 80),
      location: location.slice(0, 80),
      teacher: teacher.slice(0, 80),
    }
    if (color) course.color = color

    results.push(course)
  }

  // 排序：time_start 升序，平局按 period_start 升序
  results.sort((a, b) =>
    a.time_start.localeCompare(b.time_start) || a.period_start - b.period_start,
  )

  return results
}

/**
 * #881：把 App 已经合并完成的“最终有效课表”预计算为整学期 week/day 索引。
 *
 * Android Widget 只需要根据本地日期算 week_index + weekday，然后从 days 中取课程；
 * 教务课程删除、自定义课程、单双周等规则仍全部复用 extractCoursesOfDay，不在原生端
 * 再实现第二套业务规则。
 */
export function buildWidgetScheduleIndex(params: {
  cache: unknown[]
  baseWeekIndex: number
  startDate?: string
  totalWeeks?: number
  now?: Date
}): WidgetScheduleIndex {
  const now = params.now ?? new Date()
  const cache = Array.isArray(params.cache) ? params.cache : []
  let inferredMaxWeek = 0
  for (const item of cache) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const singleWeek = Number(entry.week_index)
    if (Number.isFinite(singleWeek) && singleWeek >= 1) {
      inferredMaxWeek = Math.max(inferredMaxWeek, Math.floor(singleWeek))
    }
    if (Array.isArray(entry.weeks)) {
      for (const value of entry.weeks) {
        const week = Number(value)
        if (Number.isFinite(week) && week >= 1) {
          inferredMaxWeek = Math.max(inferredMaxWeek, Math.floor(week))
        }
      }
    }
  }
  const configuredTotalWeeks =
    Number.isFinite(params.totalWeeks) && Number(params.totalWeeks) >= 1
      ? Math.floor(Number(params.totalWeeks))
      : 25
  const totalWeeks = Math.min(Math.max(configuredTotalWeeks, inferredMaxWeek, 1), 60)
  const baseWeekIndex = Math.min(
    Math.max(Number.isFinite(params.baseWeekIndex) ? Math.floor(params.baseWeekIndex) : 1, 1),
    60,
  )
  const startDate = toSafeString(params.startDate)
  const days: WidgetScheduleIndex['days'] = []

  for (let weekIndex = 1; weekIndex <= totalWeeks; weekIndex += 1) {
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      const courses = extractCoursesOfDay(cache, weekIndex, weekday)
      if (courses.length === 0) continue
      days.push({ week_index: weekIndex, weekday, courses })
    }
  }

  const index: WidgetScheduleIndex = {
    version: 1,
    base_date: formatLocalDate(now),
    base_week_index: baseWeekIndex,
    total_weeks: totalWeeks,
    covered_from_week: 1,
    covered_through_week: totalWeeks,
    days,
  }
  if (parseUtcMidnightMs(startDate) != null) index.start_date = startDate
  return index
}

/**
 * #1029：仅预计算“本周 + 下周”，供 Android 在进程死亡或跨午夜后自行换日。
 * 之前 #881 展开 25 周 × 7 天，导致启动阶段快照过大；这里严格最多 14 天，
 * 不复制整个学期，也不在原生端重复一套复杂的教务课程过滤规则。
 * 后台联网更新仍依赖 App；若缓存久未更新，原生端必须展示陈旧提示。
 */
export function buildRollingWidgetScheduleIndex(params: {
  cache: unknown[]
  baseWeekIndex: number
  startDate?: string
  totalWeeks?: number
  now?: Date
}): WidgetScheduleIndex {
  const now = params.now ?? new Date()
  const baseWeekIndex = Math.min(Math.max(Math.floor(params.baseWeekIndex) || 1, 1), 60)
  const totalWeeks = Math.min(Math.max(Math.floor(params.totalWeeks ?? 25) || 25, baseWeekIndex, 1), 60)
  const lastCoveredWeek = Math.min(baseWeekIndex + 1, totalWeeks)
  const days: WidgetScheduleIndex['days'] = []

  for (let week = baseWeekIndex; week <= lastCoveredWeek; week += 1) {
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      const courses = extractCoursesOfDay(params.cache, week, weekday)
      if (courses.length) days.push({ week_index: week, weekday, courses })
    }
  }

  const index: WidgetScheduleIndex = {
    version: 1,
    base_date: formatLocalDate(now),
    base_week_index: baseWeekIndex,
    total_weeks: totalWeeks,
    covered_from_week: baseWeekIndex,
    covered_through_week: lastCoveredWeek,
    days,
  }
  const startDate = toSafeString(params.startDate)
  if (parseUtcMidnightMs(startDate) != null) index.start_date = startDate
  return index
}

/**
 * 无开学日期时，以“某天属于第几周”为回退锚点计算教学周。
 * 以周一为周边界，确保周日→周一会准确 +1。
 */
export function resolveWeekIndexFromBase(
  baseDate: string,
  baseWeekIndex: number,
  now: Date,
  totalWeeks = 25,
): number {
  const baseMs = parseUtcMidnightMs(baseDate)
  const todayMs = parseUtcMidnightMs(formatLocalDate(now))
  if (baseMs == null || todayMs == null || !Number.isFinite(baseWeekIndex) || baseWeekIndex < 1) {
    return 0
  }
  const DAY_MS = 24 * 60 * 60 * 1000
  const WEEK_MS = 7 * DAY_MS
  const isoWeekdayForUtcMs = (ms: number) => {
    const jsDay = new Date(ms).getUTCDay() // 0=Sunday
    return jsDay === 0 ? 7 : jsDay
  }
  const baseMonday = baseMs - (isoWeekdayForUtcMs(baseMs) - 1) * DAY_MS
  const todayMonday = todayMs - (isoWeekdayForUtcMs(todayMs) - 1) * DAY_MS
  const deltaWeeks = Math.floor((todayMonday - baseMonday) / WEEK_MS)
  const maxWeek = Number.isFinite(totalWeeks) && totalWeeks >= 1 ? Math.min(Math.floor(totalWeeks), 60) : 25
  const week = Math.floor(baseWeekIndex) + deltaWeeks
  return week >= 1 && week <= maxWeek ? week : 0
}

function isWeekCovered(index: WidgetScheduleIndex, week: number): boolean {
  const first = index.covered_from_week
  const last = index.covered_through_week
  if (typeof first === 'number' && typeof last === 'number' && first >= 1 && last >= first && last <= index.total_weeks) {
    return week >= first && week <= last
  }

  // 旧索引没有范围。发现本周、下周之外的课程，说明它是旧版整学期索引。
  const base = index.base_week_index
  const next = Math.min(base + 1, index.total_weeks)
  return (base >= 1 && week >= base && week <= next) ||
    index.days.some(({ week_index: indexedWeek }) =>
      indexedWeek >= 1 && indexedWeek <= index.total_weeks && (indexedWeek < base || indexedWeek > next)
    )
}

/**
 * Web 侧的原生解析镜像，供回归测试和非 Android 渲染契约使用。
 * 老快照没有 schedule_index 时保持原样。
 */
export function resolveTodaySnapshotFromScheduleIndex(
  snapshot: TodayCourseSnapshot,
  now: Date = new Date(),
): TodayCourseSnapshot {
  const index = snapshot.schedule_index
  if (!index || index.version !== 1 || !Array.isArray(index.days)) return snapshot

  const todayDate = formatLocalDate(now)
  const todayMs = parseUtcMidnightMs(todayDate)
  const startMs = index.start_date ? parseUtcMidnightMs(index.start_date) : null
  let weekIndex = 0

  if (startMs != null && todayMs != null) {
    const DAY_MS = 24 * 60 * 60 * 1000
    const daysSinceStart = Math.floor((todayMs - startMs) / DAY_MS)
    const rawWeekIndex = daysSinceStart >= 0 ? Math.floor(daysSinceStart / 7) + 1 : 0
    weekIndex = rawWeekIndex >= 1 && rawWeekIndex <= index.total_weeks ? rawWeekIndex : 0
  } else {
    weekIndex = resolveWeekIndexFromBase(
      index.base_date,
      index.base_week_index,
      now,
      index.total_weeks,
    )
  }
  const weekday = getIsoWeekday(now)
  const coverageMissing = weekIndex > 0 ? !isWeekCovered(index, weekIndex) : startMs == null
  const day = coverageMissing ? undefined : index.days.find(
    (item) => item.week_index === weekIndex && item.weekday === weekday,
  )
  return {
    ...snapshot,
    date: todayDate,
    week_index: weekIndex,
    weekday,
    coverage_missing: coverageMissing,
    courses: day?.courses ? day.courses.slice() : [],
  }
}

/**
 * 主入口：构建 TodayCourseSnapshot 纯函数
 * - 不碰 I/O，不访问 localStorage / 网络
 * - cache 为空或缺失时返回 courses=[] 的合法 snapshot（R4.5）
 */
export function buildTodayCourseSnapshot(params: {
  cache: unknown[]
  studentId: string
  weekIndex: number
  now?: Date
}): TodayCourseSnapshot {
  const now = params.now ?? new Date()
  const cache = Array.isArray(params.cache) ? params.cache : []

  const date = formatLocalDate(now)
  const weekday = getIsoWeekday(now)
  const courses = extractCoursesOfDay(cache, params.weekIndex, weekday)

  return {
    version: 1,
    generated_at: now.toISOString(),
    date,
    student_id: params.studentId,
    week_index: params.weekIndex,
    weekday,
    courses,
  }
}

// ─── RenderKind 决策表 ─────────────────────────────────────────────────────

/**
 * Widget 渲染分支类型
 * - login：未登录或无快照
 * - dataError：快照数据异常（版本非法、关键字段缺失、反序列化失败）
 * - refreshRequired：当天课表不在索引覆盖范围内
 * - weekend：当日无课且为周末
 * - noCourse：当日无课且为工作日
 * - normal：正常渲染课程列表，staleHint 表示数据可能过期
 */
export type RenderKind =
  | { kind: 'login' }
  | { kind: 'dataError' }
  | { kind: 'refreshRequired' }
  | { kind: 'weekend' }
  | { kind: 'noCourse' }
  | { kind: 'normal'; staleHint?: boolean }

/** 24 小时毫秒数 */
const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000

/**
 * 根据 snapshot 状态与当前时间，决定 Widget 应渲染哪个分支
 * 纯函数，无 I/O、无副作用
 *
 * 优先级（从高到低）：
 * 1. snapshot 为空 / student_id 为空 → login
 * 2. 版本非法 / 关键字段缺失 → dataError
 * 3. 当天超出缓存覆盖范围 → refreshRequired
 * 4. courses 为空 → weekend 或 noCourse
 * 5. 正常 → normal（附带 staleHint 如果 generated_at 超过 24h）
 */
export function resolveRenderKind(
  snapshot: TodayCourseSnapshot | null | undefined,
  now: Date,
): RenderKind {
  // ── 1. 无快照或 student_id 为空 → login ──
  if (!snapshot || !snapshot.student_id || snapshot.student_id.trim() === '') {
    return { kind: 'login' }
  }

  // ── 2. 基本合法性校验 → dataError ──
  if (!isSnapshotSane(snapshot)) {
    return { kind: 'dataError' }
  }

  if (snapshot.coverage_missing) return { kind: 'refreshRequired' }

  // ── 4. courses 为空时按 weekday 区分 ──
  if (!Array.isArray(snapshot.courses) || snapshot.courses.length === 0) {
    if (snapshot.weekday === 6 || snapshot.weekday === 7) {
      return { kind: 'weekend' }
    }
    return { kind: 'noCourse' }
  }

  // ── 5. 正常分支，计算 staleHint ──
  const stale = isStale(snapshot.generated_at, now)
  if (stale) {
    return { kind: 'normal', staleHint: true }
  }
  return { kind: 'normal' }
}

/**
 * 快照基本合法性检查（不含 student_id，已在上层处理）
 * - version 必须 >= 1
 * - 必须有 date（非空字符串）
 * - 必须有 generated_at（非空字符串）
 * - weekday 必须在 1..7
 * - courses 必须是数组（可为空）
 */
function isSnapshotSane(s: TodayCourseSnapshot): boolean {
  if (typeof s.version !== 'number' || s.version < 1) return false
  if (typeof s.date !== 'string' || s.date.trim() === '') return false
  if (typeof s.generated_at !== 'string' || s.generated_at.trim() === '') return false
  if (typeof s.weekday !== 'number' || s.weekday < 1 || s.weekday > 7) return false
  if (!Array.isArray(s.courses)) return false
  return true
}

/**
 * 判断 generated_at 是否超过 24 小时
 * 防御性处理：无法解析时视为不过期（避免误报）
 */
function isStale(generatedAt: string, now: Date): boolean {
  const ts = Date.parse(generatedAt)
  if (!Number.isFinite(ts)) return false // 无法解析时不标记过期
  return now.getTime() - ts > STALE_THRESHOLD_MS
}

// ─── pickRows ─────────────────────────────────────────────────────────────────

/**
 * 从 snapshot 中按容量截取课程行，并计算溢出角标数字
 * - 纯函数，无副作用，幂等
 * - capacity === Infinity 或 capacity >= courses.length 时返回全部，overflowBadge = 0
 * - 否则返回前 capacity 条（已按 time_start 排序），overflowBadge = total - capacity
 */
export function pickRows(
  snapshot: TodayCourseSnapshot,
  capacity: number,
): { rows: WidgetCourse[]; overflowBadge: number } {
  const courses = snapshot.courses
  if (courses.length === 0) {
    return { rows: [], overflowBadge: 0 }
  }
  if (!Number.isFinite(capacity) || capacity >= courses.length) {
    return { rows: courses.slice(), overflowBadge: 0 }
  }
  const cap = Math.max(0, Math.floor(capacity))
  return { rows: courses.slice(0, cap), overflowBadge: courses.length - cap }
}

// ─── maskStudentId & a11yLabel ─────────────────────────────────────────────────

/**
 * 学号脱敏：保留前 2 位与后 2 位，中间用 ** 替代
 * - 长度 <= 4 时全部用 * 替代
 * - 空字符串返回空字符串
 * - 非字符串输入返回空字符串
 */
export function maskStudentId(s: string): string {
  if (typeof s !== 'string' || s === '') return ''
  if (s.length <= 4) return '*'.repeat(s.length)
  return s.slice(0, 2) + '**' + s.slice(-2)
}

/**
 * 生成课程行的无障碍标签
 * 格式："第 {period_start} 节 {time_start} 到 {time_end} {name} {location}"
 * 用于 Android contentDescription / iOS accessibilityLabel
 */
export function a11yLabel(course: WidgetCourse): string {
  const label = `第 ${course.period_start} 节 ${course.time_start} 到 ${course.time_end} ${course.name} ${course.location}`
  return label.trimEnd()
}

// ─── buildDeepLink ─────────────────────────────────────────────────────────────

// #621：深链生成逻辑已统一迁移到 src/platform/deep_link.ts（单一 minihbut:// 入口）。
// 此处保留薄委托，保持原导出签名与行为，避免影响既有调用方。

/**
 * 构造 Widget 点击跳转的 deep link URL
 * - 基础：minihbut://schedule?date=YYYY-MM-DD&source=widget
 * - 若提供 row（具体课程行），追加 &period={period_start}
 * 纯字符串拼接，无 URL 编码（所有值均为简单字母数字/日期）
 */
export function buildDeepLink(
  snapshot: TodayCourseSnapshot,
  row?: WidgetCourse,
): string {
  return buildMiniHbutDeepLink({
    date: snapshot.date,
    period: row != null && typeof row.period_start === 'number' ? row.period_start : undefined
  })
}

// ─── renderFromBytes ──────────────────────────────────────────────────────────

/**
 * 从原始字节串（JSON 字符串）容错反序列化 snapshot，然后调用 resolveRenderKind
 * - 捕获一切异常（JSON.parse 失败、类型错误等），返回 { kind: 'dataError' }
 * - 空串/null/undefined 视为无快照，返回 { kind: 'login' }（通过 resolveRenderKind(null, now)）
 */
export function renderFromBytes(raw: string | null | undefined, now: Date): RenderKind {
  try {
    if (raw == null || raw === '') {
      return resolveRenderKind(null, now)
    }
    const parsed = JSON.parse(raw) as TodayCourseSnapshot
    return resolveRenderKind(parsed, now)
  } catch {
    return { kind: 'dataError' }
  }
}

// ─── 内部辅助 ─────────────────────────────────────────────────────────────────

/**
 * 解析 period_end：
 * - 如果有明确的 period_end/end_period 字段且合理，使用它
 * - 否则默认 period_end = period_start（每条记录代表单节课）
 * - 不使用 djs 推导，因为 djs 是整门课的总节数，不是从当前 period_start 的跨度
 */
function resolvePeriodEnd(entry: Record<string, unknown>, periodStart: number): number {
  const explicit = toPositiveInt(entry.period_end ?? entry.end_period, 0)
  if (explicit >= periodStart && explicit <= 14) return explicit
  // 默认：每条记录代表单节课
  return periodStart
}

/**
 * 解析 time_start：优先使用条目自带值，否则从 PERIOD_TIME_MAP 推导
 */
function resolveTimeStart(entry: Record<string, unknown>, periodStart: number): string {
  if (isValidTimeStr(entry.time_start)) return entry.time_start
  return PERIOD_TIME_MAP[periodStart]?.start ?? '00:00'
}

/**
 * 解析 time_end：优先使用条目自带值，否则从 PERIOD_TIME_MAP 推导
 */
function resolveTimeEnd(entry: Record<string, unknown>, periodEnd: number): string {
  if (isValidTimeStr(entry.time_end)) return entry.time_end
  return PERIOD_TIME_MAP[periodEnd]?.end ?? '23:59'
}
