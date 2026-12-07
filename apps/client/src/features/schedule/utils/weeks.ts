/**
 * 周次纯函数：周次归一化、周次文本、卡片样式归一化。
 * 原内联于 ScheduleView.vue，拆分后保持行为一致。
 */

import type { ScheduleCourseCardStyle } from '../../../config/ui_settings'

/**
 * 归一化周次数组：过滤非法值、去重、升序排序。
 * 与原始 normalizeWeeks 完全一致。
 */
export const normalizeWeeks = (weeks: any): number[] => {
  if (!Array.isArray(weeks)) return []
  const normalized = weeks
    .map((w) => Number(w))
    .filter((w) => Number.isFinite(w) && w > 0)
  return Array.from(new Set(normalized)).sort((a, b) => a - b)
}

/**
 * 周次文本：连续周合并为区间，如 [1,2,3,5] -> "1-3,5"。
 * 与原始 formatWeeksText 完全一致。
 */
export const formatWeeksText = (weeks: any): string => {
  const values = normalizeWeeks(weeks)
  if (!values.length) return ''
  const ranges: string[] = []
  let start = values[0]
  let prev = values[0]
  for (let i = 1; i < values.length; i += 1) {
    const current = values[i]
    if (current === prev + 1) {
      prev = current
      continue
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = current
    prev = current
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`)
  return ranges.join(',')
}

/**
 * 归一化课表卡片样式 key：仅接受 modern/traditional/class，否则回退 modern。
 * 与原始 normalizeCourseCardStyle 完全一致。
 */
export const normalizeCourseCardStyle = (value: any): ScheduleCourseCardStyle => {
  const key = String(value || '').trim().toLowerCase()
  return ['modern', 'traditional', 'class'].includes(key)
    ? (key as ScheduleCourseCardStyle)
    : 'modern'
}

export interface ScheduleWeekMetaLike {
  semester?: string
  start_date?: string
  total_weeks?: number | string
  current_week?: number | string
}

/** 将 Date 格式化为本地时区 YYYY-MM-DD */
export const formatLocalDateKey = (date: Date = new Date()): string => {
  const safe = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  const yyyy = String(safe.getFullYear())
  const mm = String(safe.getMonth() + 1).padStart(2, '0')
  const dd = String(safe.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/** 按本地时区解析 YYYY-MM-DD，避免 new Date('YYYY-MM-DD') 按 UTC 午夜解析在负时区偏移一天 */
export const parseLocalIsoDate = (dateText: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText ?? '').trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const parsed = new Date(year, month - 1, day)
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null
  }
  return parsed
}

/**
 * 今天在指定学期中的教学周次（1..totalWeeks）。
 * 今天早于开学日、晚于学期最后一天、或开学日/总周数非法时返回 0。
 * #1322：供「回到当前周」按钮门控——往期学期/未开学/已结束时返回 0。
 */
export const resolveWeekOfToday = (
  startDate: string,
  totalWeeks: number,
  today: Date = new Date()
): number => {
  const start = parseLocalIsoDate(startDate)
  if (!start) return 0

  const safeTotal = Number(totalWeeks)
  if (!Number.isFinite(safeTotal) || safeTotal <= 0) return 0

  const safeToday = today instanceof Date && !Number.isNaN(today.getTime()) ? today : new Date()
  // 归一化到「当地 00:00」再按天差计算；Math.round 抵御夏令时切换导致的天差 ±1 小时
  const normalizedToday = new Date(safeToday.getFullYear(), safeToday.getMonth(), safeToday.getDate())
  const diffDays = Math.round((normalizedToday.getTime() - start.getTime()) / 86400000)
  if (diffDays < 0) return 0
  const week = Math.floor(diffDays / 7) + 1
  return week >= 1 && week <= safeTotal ? week : 0
}

/**
 * 结合开学日期与今日实时日期推算当前教学周：
 * 优先按 start_date + total_weeks 实时计算，避免跨周后继续沿用缓存里静态的 current_week；
 * 仅当开学日缺失或今天不在学期区间内时，依次回退 meta.current_week / fallbackMeta.current_week / 1。
 */
export const resolveEffectiveCurrentWeek = (
  meta?: ScheduleWeekMetaLike | null,
  fallbackMeta?: ScheduleWeekMetaLike | null,
  today: Date = new Date()
): number => {
  const metaSemester = String(meta?.semester || '').trim()
  const fallbackSemester = String(fallbackMeta?.semester || '').trim()
  // 不同学期不得借用旧学期的 start_date / total_weeks / current_week，避免新学期缺开学日时误算周次。
  const safeFallback =
    metaSemester && fallbackSemester && metaSemester !== fallbackSemester
      ? null
      : fallbackMeta

  const startDate = String(meta?.start_date || safeFallback?.start_date || '').trim()
  const rawTotal = Number(meta?.total_weeks || safeFallback?.total_weeks || 0)
  const totalWeeks = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.floor(rawTotal) : 25
  const liveWeek = resolveWeekOfToday(startDate, totalWeeks, today)
  if (liveWeek > 0) return liveWeek

  const metaWeek = Number(meta?.current_week || 0)
  if (Number.isFinite(metaWeek) && metaWeek > 0) {
    return Math.min(Math.floor(metaWeek), totalWeeks)
  }
  const fallbackWeek = Number(safeFallback?.current_week || 0)
  if (Number.isFinite(fallbackWeek) && fallbackWeek > 0) {
    return Math.min(Math.floor(fallbackWeek), totalWeeks)
  }
  return 1
}

/** 全局唯一 ID 生成（轻量，避免引入依赖） */
let uidSeed = 0
export const nextUid = (): number => {
  uidSeed += 1
  return uidSeed
}
