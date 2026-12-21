// src/utils/widget_bridge.ts
// 门面汇总：封装 Widget 上层 API，供 App 集成层调用
// 对齐 design §9.2 — afterScheduleRefresh / tryWriteSnapshotFromCache / clearWidgetForLogout
//
// 注意：本文件不得从 schedule_prefetch.js 导入，避免循环依赖。
// schedule_prefetch.js 导入了本文件的 afterScheduleRefresh。

import {
  buildTodayCourseSnapshot,
  buildRollingWidgetScheduleIndex,
  resolveWeekIndexFromAnchor
} from './widget_snapshot'
import {
  writeSnapshotWithRetry,
  clearSnapshot,
  writeElectricitySnapshot,
  writeExamSnapshot,
  writeWidgetThemeColor as writeNativeWidgetThemeColor,
  writeThemeMode as writeNativeWidgetThemeMode,
  requestRefresh as requestWidgetRefresh,
  type WidgetThemeMode as NativeWidgetThemeMode
} from '@/platform/capacitor/widget'
import { pushDebugLog } from './debug_logger'
import { getCacheKey } from './api.js'
import { isTauriRuntime, invokeNative } from '@/platform/native'
import { isHarmonyRuntime } from '@/platform/runtime'
import { buildEffectiveSchedule } from './schedule_visibility'
import { isTestAccountSession, isTestAccountStudentId } from './test_account.js'

// ─── 内联的缓存读取逻辑（避免循环依赖 schedule_prefetch ↔ widget_bridge） ───

const SCHEDULE_LOCK_KEY = 'hbu_schedule_lock'
const SCHEDULE_META_KEY = 'hbu_schedule_meta'

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function toSafeText(value: unknown): string {
  return String(value ?? '').trim()
}

/**
 * 读取课表锁定的学期（内联版，不依赖 schedule_prefetch）
 */
function readScheduleLockInline(studentId: string): string {
  const record = readJson(SCHEDULE_LOCK_KEY) as Record<string, unknown> | null
  if (!record) return ''
  const sid = toSafeText(studentId)
  const recordSid = toSafeText(record.student_id)
  if (sid && recordSid && sid !== recordSid) return ''
  return toSafeText(record.semester)
}

/**
 * 从 localStorage 读取课表缓存快照（内联版，不依赖 schedule_prefetch）
 */
function getCachedScheduleSnapshotInline(studentId: string, semester: string): { data: { data?: unknown[] } } | null {
  const sid = toSafeText(studentId)
  if (!sid) return null

  const buildKey = (s: string, sem?: string) => sem ? `schedule:${s}:${sem}` : `schedule:${s}`

  const tryParse = (cacheKey: string) => {
    try {
      const raw = localStorage.getItem(getCacheKey(cacheKey))
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (!parsed?.data) return null
      return { data: parsed.data }
    } catch {
      return null
    }
  }

  const sem = toSafeText(semester)
  if (sem) {
    const scoped = tryParse(buildKey(sid, sem))
    if (scoped) return scoped
  }

  return tryParse(buildKey(sid))
}

/**
 * 从 localStorage 读取自定义课程（内联版）
 * 自定义课程存储在 schedule render snapshot 中的 custom_schedule_data 字段
 */
function readCustomCoursesInline(studentId: string, _semester: string): unknown[] {
  try {
    const sid = toSafeText(studentId)
    if (!sid) return []
    const key = `hbu_schedule_render_snapshot_v1:${sid}`
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (parsed?.custom_schedule_data && Array.isArray(parsed.custom_schedule_data)) {
      return parsed.custom_schedule_data
    }
    return []
  } catch {
    return []
  }
}

// #1029：只在 Android Tauri 构建 14 天以内的课程索引，避免影响桌面和 iOS 的启动。
const shouldUseRollingIndex = () =>
  isTauriRuntime() &&
  typeof navigator !== 'undefined' &&
  /android/i.test(navigator.userAgent)

// ─── 公开 API ───

/**
 * 从 schedule meta（localStorage）读取 current_week
 * 防御性：解析失败返回 1
 */
function readCurrentWeekFromMeta(): number {
  try {
    const raw = localStorage.getItem(SCHEDULE_META_KEY)
    if (!raw) return 1
    const parsed = JSON.parse(raw)
    const week = Number(parsed?.current_week)
    return Number.isFinite(week) && week >= 1 ? Math.floor(week) : 1
  } catch {
    return 1
  }
}

/**
 * 从 schedule meta（localStorage）读取 current_week，缺失/非法时返回 0
 * 用于区分「meta 没有 current_week」与「真实周次 = 1」
 */
function readMetaCurrentWeek(): number {
  try {
    const raw = localStorage.getItem(SCHEDULE_META_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    const week = Number(parsed?.current_week)
    return Number.isFinite(week) && week >= 1 ? Math.floor(week) : 0
  } catch {
    return 0
  }
}

/** #759：meta.current_week 可用则用真实周，否则退回给定的回退值 */
function readMetaCurrentWeekOr(fallback: number): number {
  const week = readMetaCurrentWeek()
  return week >= 1 ? week : fallback
}

/**
 * 从 localStorage 读取课表 meta（内联版）：
 * 结构 { semester, start_date, current_week, total_weeks, vacation_notice }
 */
function readScheduleMetaInline(): Record<string, unknown> | null {
  const raw = readJson(SCHEDULE_META_KEY)
  if (!raw || typeof raw !== 'object') return null
  return raw as Record<string, unknown>
}

/**
 * #759：解析写入 Widget 快照应使用的「当前真实周次」。
 * 优先级：meta.start_date 开学锚点推算（跨天后依然正确，修复周一凌晨写错周次）
 * → meta.current_week 缓存（无锚点时回退，此时周次可能滞后一天，已写入提交说明限制）
 * → 1（readCurrentWeekFromMeta 的兜底语义）。
 */
export function resolveWeekIndexForSnapshot(now: Date = new Date()): number {
  const meta = readScheduleMetaInline()
  const startDate = toSafeText(meta?.start_date)
  const totalWeeksRaw = Number(meta?.total_weeks)
  const totalWeeks = Number.isFinite(totalWeeksRaw) && totalWeeksRaw >= 1 ? Math.floor(totalWeeksRaw) : 25
  const anchorWeek = startDate ? resolveWeekIndexFromAnchor(startDate, now, totalWeeks) : 0
  if (anchorWeek >= 1) return anchorWeek
  return readCurrentWeekFromMeta()
}

/**
 * 课表刷新成功后写入 Widget 快照
 * - 由 schedule_prefetch / ScheduleView 手动刷新成功分支调用
 * - 内部构建 snapshot + 带重试写入
 *
 * @param sid 学号
 * @param payload 课表 API 返回的完整 payload（含 data 数组）
 * @param opts.selectedWeek 当前选中周次
 */
export async function afterScheduleRefresh(
  sid: string,
  payload: unknown,
  opts: { selectedWeek: number }
): Promise<void> {
  if (isTestAccountStudentId(sid) || isTestAccountSession()) return
  try {
    const remoteCourses = (payload as { data?: unknown[] })?.data
    if (!Array.isArray(remoteCourses)) return

    // 合并自定义课程
    const lockedSemester = readScheduleLockInline(sid)
    const payloadMeta = (payload as { meta?: Record<string, unknown> })?.meta
    const payloadSemester = toSafeText(payloadMeta?.semester)
    const effectiveSemester = lockedSemester || payloadSemester
    const customCourses = readCustomCoursesInline(sid, effectiveSemester)
    const allCourses = buildEffectiveSchedule(sid, effectiveSemester, remoteCourses, customCourses)
    const baseWeekIndex = readMetaCurrentWeekOr(opts.selectedWeek)
    const now = new Date()
    const isAndroidWidget = shouldUseRollingIndex()
    const meta = isAndroidWidget ? readScheduleMetaInline() : null
    const startDate = toSafeText(payloadMeta?.start_date || meta?.start_date)
    const totalWeeks = Number(payloadMeta?.total_weeks || meta?.total_weeks || 25)
    const weekIndex = isAndroidWidget && startDate
      ? resolveWeekIndexFromAnchor(startDate, now, totalWeeks) || baseWeekIndex
      : baseWeekIndex

    const snapshot = buildTodayCourseSnapshot({
      cache: allCourses,
      studentId: sid,
      // #759：避免用户手动翻周污染小组件快照；有开学锚点时按真实日期重算。
      weekIndex,
      now
    })
    if (isAndroidWidget) {
      // 仅预计算本周与下周，避免 #881 全学期的 CPU/IPC 放大问题。
      snapshot.schedule_index = buildRollingWidgetScheduleIndex({
        cache: allCourses,
        baseWeekIndex: weekIndex,
        startDate,
        totalWeeks,
        now
      })
    }

    await writeSnapshotWithRetry(snapshot)
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? 'UNKNOWN'
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[widget] afterScheduleRefresh failed: ${message}`)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { code, source: 'afterScheduleRefresh' })
  }
}

/**
 * 从现有缓存构建并写入 Widget 快照
 * - 启动恢复 / 跨天触发时调用
 * - 读取 localStorage 中的课表缓存 + meta，构建 snapshot 后写入
 *
 * @param sid 学号
 */
export async function tryWriteSnapshotFromCache(sid: string): Promise<void> {
  if (isTestAccountStudentId(sid) || isTestAccountSession()) return
  try {
    if (!sid) return

    const lockedSemester = readScheduleLockInline(sid)
    const cached = getCachedScheduleSnapshotInline(sid, lockedSemester)
    const remoteCourses = cached?.data?.data
    if (!Array.isArray(remoteCourses)) return

    // 合并自定义课程
    const customCourses = readCustomCoursesInline(sid, lockedSemester)
    const allCourses = buildEffectiveSchedule(sid, lockedSemester, remoteCourses, customCourses)

    // #759：跨天定时器/回前台触发时重算当前真实周次（优先开学锚点推算），
    // 不再直接信任前一天缓存写入的 current_week；date/weekday 由
    // buildTodayCourseSnapshot 用当下时间计算，天然正确
    const weekIndex = resolveWeekIndexForSnapshot()
    const now = new Date()

    const snapshot = buildTodayCourseSnapshot({
      cache: allCourses,
      studentId: sid,
      weekIndex,
      now
    })
    if (shouldUseRollingIndex()) {
      const meta = readScheduleMetaInline()
      snapshot.schedule_index = buildRollingWidgetScheduleIndex({
        cache: allCourses,
        baseWeekIndex: weekIndex,
        startDate: toSafeText(meta?.start_date),
        totalWeeks: Number(meta?.total_weeks || 25),
        now
      })
    }

    await writeSnapshotWithRetry(snapshot)
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? 'UNKNOWN'
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[widget] tryWriteSnapshotFromCache failed: ${message}`)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { code, source: 'tryWriteSnapshotFromCache' })
  }
}

/**
 * 登出时清空 Widget 快照
 * - 在登出流程的 finally 块调用
 * - 静默捕获所有错误，确保不影响登出流程
 */
export async function clearWidgetForLogout(): Promise<void> {
  try {
    await clearSnapshot()
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? 'UNKNOWN'
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[widget] clearWidgetForLogout failed: ${message}`)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { code, source: 'clearWidgetForLogout' })
  }
}

/**
 * 调试：获取 widget 路径信息（仅 Tauri Android 可用）
 */
export async function debugWidgetPaths(): Promise<unknown> {
  try {
    if (!isTauriRuntime()) return { error: 'not tauri runtime' }
    return await invokeNative('debug_widget_paths')
  } catch (err: unknown) {
    return { error: String(err) }
  }
}

/**
 * 写入电费数据到小组件
 */
export async function writeElectricityToWidget(data: {
  quantity: number
  room?: string
  acQuantity?: number
  isLow?: boolean
  updated_at?: string
}): Promise<void> {
  if (isTestAccountSession() || !Number.isFinite(data.quantity) || data.quantity < 0) return
  try {
    await writeElectricitySnapshot(data)
  } catch (err: unknown) {
    console.warn('[widget] writeElectricityToWidget failed:', err)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { source: 'writeElectricityToWidget' })
    throw err
  }
}

/**
 * 写入考试数据到小组件
 */
export async function writeExamToWidget(data: {
  exams: Array<{ course_name: string; exam_date: string; exam_time: string; location: string; seat_no?: string }>
  days_left?: number
  updated_at?: string
}): Promise<void> {
  if (isTestAccountSession()) return
  try {
    await writeExamSnapshot(data)
  } catch (err: unknown) {
    console.warn('[widget] writeExamToWidget failed:', err)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { source: 'writeExamToWidget' })
    throw err
  }
}

/**
 * #1029：把「今日日程」同步到桌面小组件（独立于课程快照存储）。
 * - 只发日期字段，原生端渲染时按今天过滤，跨天自动不再显示昨天日程；
 * - 非 Tauri 运行时直接跳过；写入失败只降级为「无日程」。
 */
export async function writeTodayEventsToWidget(
  events: Array<{
    title?: string
    date?: string
    startTime?: string
    endTime?: string
    location?: string
  }>
): Promise<void> {
  if (isTestAccountSession() || (!isTauriRuntime() && !isHarmonyRuntime())) return
  try {
    const payload = (Array.isArray(events) ? events : [])
      .map((event) => ({
        title: String(event?.title || '').slice(0, 40),
        date: String(event?.date || ''),
        start: String(event?.startTime || ''),
        end: String(event?.endTime || ''),
        location: String(event?.location || '').slice(0, 40)
      }))
      .filter((event) => event.title.length > 0 && event.date.length > 0)
      .slice(0, 8)
    await invokeNative('write_widget_events', { eventsJson: JSON.stringify(payload) })
  } catch (err: unknown) {
    console.warn('[widget] writeTodayEventsToWidget failed:', err)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { source: 'writeTodayEventsToWidget' })
  }
}

/**
 * 将当前主题色写入小组件 SharedPreferences
 * 在主题切换时调用
 */
export async function writeWidgetThemeColor(color: string): Promise<void> {
  try {
    await writeNativeWidgetThemeColor(color)
    await requestWidgetRefresh()
  } catch (err: unknown) {
    console.warn('[widget] writeWidgetThemeColor failed:', err)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { source: 'writeWidgetThemeColor' })
  }
}

/**
 * #758：将应用当前主题模式（system/light/dark）写入小组件，Kotlin 渲染时据此
 * 覆盖深浅色资源（system = 维持 values-night / Material You 机制）。
 *
 * 接入时机（待线A #757 三态合并后接入）：主题初始化与应用内深浅色切换处调用
 * `writeWidgetThemeMode(resolvedMode)`，与 writeWidgetThemeColor 同点触发。
 * 当前不自动接入的原因：现有 night_mode 信号只有二态（html.dark），无法区分
 * system 与 light，误写会破坏「跟随系统」用户。
 *
 * 失败静默：写入通路未就绪（Tauri 原生命令 / Capacitor 插件方法尚未实现）时
 * Kotlin 端按 "system" 渲染，与旧版行为完全一致。
 */
export async function writeWidgetThemeMode(mode: NativeWidgetThemeMode): Promise<void> {
  try {
    await writeNativeWidgetThemeMode(mode)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[widget] writeWidgetThemeMode(${mode}) unavailable: ${message}`)
    pushDebugLog('widget', 'widget_write_failed', 'warn', { source: 'writeWidgetThemeMode' })
  }
}
