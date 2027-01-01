/**
 * 本地提醒调度领域（#610）
 *
 * 职责：把课程/考试这类"已知时间事件"登记为系统 Scheduled Local Notification。
 * 业务模块只负责触发 reconcile，不直接管理平台调度细节。
 *
 * 核心语义：
 * 1. 稳定 Reminder ID：由 student/type/semester/course identity/occurrence/lead 派生，
 *    禁止 Date.now()；相同业务输入重复计算必须得到相同 ID。
 * 2. 7~14 天有限滚动窗口：不一次登记无边界全学期提醒。
 * 3. reconcile（diff）：新计划与本地台账对比，在平台支持时核对系统队列并补建丢失提醒；
 *    旧提醒只在"台账里存在且预期中消失"时取消（namespace 隔离，不误删其他用途通知）。
 * 4. 切账号：scope 切换时先取消旧账号全部提醒再登记新账号。
 *
 * 平台能力通过 LocalReminderPlatform 接口注入（默认 Tauri 实现，见
 * src/platform/adapters/tauri.ts 的 scheduled 分支）；#609 契约落地后可平滑并入
 * PlatformBridge，本模块接口保持不变。
 */
import {
  CLASS_PERIOD_TIME_MAP,
  NotifySettingsFull,
  getCourseMergeSignature,
  getCoursePeriodRange,
  getNotifySettings,
  getSchedulePayloadForReminder,
  normalizeWeeks,
  parseDay,
  readJSON,
  toDayKey,
  toMinutes,
  toPositiveInt,
  toSafeText,
  writeJSON
} from './notify_center_util.js'
import { t, tf } from './app_i18n'
import { isHarmonyRuntime, isIOSLike } from '../platform/runtime'
import { filterVisibleOfficialCourses } from './schedule_visibility'
// #839：个人日程提醒并入本模块的唯一调度管线（见下方 reconcile 的 expected 构建）
import { buildPersonalReminderPlan } from './personal_reminder_plan'
import { listPersonalReminderEvents } from './personal_reminder_store'

/** 默认滚动窗口天数（产品验收窗口 7~14 天，取 14 天兼顾两端课程量） */
export const REMINDER_WINDOW_DAYS = 14
export const MIN_REMINDER_WINDOW_DAYS = 7
export const MAX_REMINDER_WINDOW_DAYS = 14

/** 考试提醒默认提前天数（第一版不做复杂设置） */
export const EXAM_REMINDER_LEAD_DAYS = 1

/** 单账号最多登记的 pending 提醒数（iOS 系统上限 64，留余量） */
export const MAX_PENDING_REMINDERS = 50

/**
 * 提醒类型：class 课程 / exam 考试 / personal 个人日程（#839）。
 * 三种类型共用同一 expected 列表、同一台账与同一配额，不各自开管线。
 */
export type ReminderType = 'class' | 'exam' | 'personal'

export interface ReminderSpec {
  id: number
  type: ReminderType
  studentId: string
  semester: string
  title: string
  body: string
  /** 触发时刻（epoch 毫秒，绝对时间） */
  atEpochMs: number
  /** 触发时刻（epoch 秒，传给 Rust 命令） */
  atEpochSecs: number
  /** 点击通知进入的 target view */
  targetView: string
  /** 内容指纹：时间/文案/目标页任一变化都会产生新指纹，diff 据此识别"旧取消+新创建" */
  fingerprint: string
}

/** 稳定业务键：相同业务提醒重复计算必须得到相同 ID */
export interface StableReminderKey {
  studentId: string
  type: ReminderType
  semester: string
  /** 课程/考试身份（课程 signature 或 课程名|日期|时间） */
  courseIdentity: string
  /** occurrence 日期（YYYY-MM-DD），区分同一课程不同天/不同场次 */
  occurrence: string
  /** 提前量（分钟），纳入 ID：提前量变化 → 旧提醒取消 + 新提醒创建 */
  leadMinutes: number
}

/** 平台调度能力（最小接口，便于单测注入与 #609 契约对接） */
export interface LocalReminderPlatform {
  schedule(input: { id: number; title: string; body: string; atEpochSecs: number; channelId?: string; targetView?: string }): Promise<boolean>
  pending(): Promise<PendingReminderInfo[] | null>
  /** 只有能枚举系统实际队列的平台才能据此认定提醒丢失。 */
  pendingIsAuthoritative?: boolean
  cancel(ids: number[]): Promise<boolean>
  permission(): Promise<string>
}

export interface ReminderWindow {
  startEpochMs: number
  endEpochMs: number
  startKey: string
  endKey: string
}

export interface LedgerEntry {
  id: number
  fingerprint: string
  type: ReminderType
  atEpochMs: number
}

export interface LedgerState {
  scope: string
  updatedAt: string
  entries: LedgerEntry[]
}

// ============ 稳定 ID 与窗口（纯逻辑） ============

const stableHash31 = (text: string): number => {
  // 31 位正整数 hash，保证落在 i32 范围内且为正
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  }
  return (hash & 0x7fffffff) || 1
}

/** 由稳定业务键派生稳定 raw key（与 #609 ScheduledReminderInput.reminderKey 同构，可互相换算） */
export const buildReminderKey = (key: StableReminderKey): string => {
  return [
    'mini-hbut',
    'r1',
    toSafeText(key.studentId),
    key.type,
    toSafeText(key.semester),
    toSafeText(key.courseIdentity),
    toSafeText(key.occurrence),
    String(Math.max(0, Math.floor(Number(key.leadMinutes) || 0)))
  ].join('|')
}

/** 由稳定业务键派生 Reminder ID（禁止 Date.now() 参与）；id = stableHash31(reminderKey) */
export const deriveReminderId = (key: StableReminderKey): number => {
  return stableHash31(buildReminderKey(key))
}

const clampWindowDays = (days: number): number => {
  if (!Number.isFinite(days)) return REMINDER_WINDOW_DAYS
  return Math.min(MAX_REMINDER_WINDOW_DAYS, Math.max(MIN_REMINDER_WINDOW_DAYS, Math.floor(days)))
}

/** 计算滚动窗口：[now, now + windowDays]，窗口起点不含已过去时刻 */
export const computeReminderWindow = (now: Date, windowDays = REMINDER_WINDOW_DAYS): ReminderWindow => {
  const days = clampWindowDays(windowDays)
  const start = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000)
  return {
    startEpochMs: start.getTime(),
    endEpochMs: end.getTime(),
    startKey: toDayKey(start),
    endKey: toDayKey(end)
  }
}

/** 计算内容指纹：时间/文案/目标页变化都会改变指纹 */
export const computeFingerprint = (spec: Pick<ReminderSpec, 'title' | 'body' | 'atEpochMs' | 'targetView'>): string =>
  `${spec.title}|${spec.body}|${spec.atEpochMs}|${spec.targetView}`

// ============ 课程计划（纯逻辑） ============

export interface CoursePlanInput {
  studentId: string
  semester: string
  /** 课表课程（含 is_custom 标记的自定义课程），不传则读缓存 */
  courses?: Array<Record<string, unknown>>
  /** 学期开始日期 YYYY-MM-DD（一般落在周一），用于周次→日期推算 */
  startDate?: string
  currentWeek?: number
  leadMinutes?: number
  now?: Date
  window?: ReminderWindow
}

export interface MergedDayCourse extends Record<string, unknown> {
  startPeriod: number
  endPeriod: number
  signature: string
  name: string
  teacher: string
  room: string
  startClock: string
  startMinutes: number
}

/**
 * 按"周 + 星期"合并一天内的课程（与 getMergedTodayClasses 语义一致）：
 * 同一课程身份（多教师同课）且相邻节次 → 合并为一条提醒；普通课程保留原节次。
 */
export const mergeCoursesForDay = (
  courses: unknown,
  week: number,
  weekday: number
): MergedDayCourse[] => {
  const normalized = (Array.isArray(courses) ? courses : [])
    .filter((course) => {
      const raw = course && typeof course === 'object' ? (course as Record<string, unknown>) : {}
      return toPositiveInt(raw.weekday, 0) === weekday
    })
    .filter((course) => {
      const raw = course && typeof course === 'object' ? (course as Record<string, unknown>) : {}
      const weeks = normalizeWeeks(raw.weeks)
      return weeks.length === 0 || weeks.includes(week)
    })
    .map((course) => {
      const raw = course && typeof course === 'object' ? (course as Record<string, unknown>) : {}
      const range = getCoursePeriodRange(raw)
      if (!range) return null
      return {
        ...raw,
        startPeriod: range.startPeriod,
        endPeriod: range.endPeriod,
        signature: getCourseMergeSignature(raw),
        room: toSafeText(raw?.room_code || raw?.room || t('reminder.class.roomFallback')),
        teacher: toSafeText(raw?.teacher || ''),
        name: toSafeText(raw?.name || t('reminder.class.courseFallback'))
      } as MergedDayCourse
    })
    .filter((course): course is MergedDayCourse => course !== null)

  const signatureCount = new Map<string, number>()
  normalized.forEach((course) => {
    signatureCount.set(course.signature, (signatureCount.get(course.signature) || 0) + 1)
  })

  const sorted = normalized
    .map((course) => {
      const rawSpan = Math.max(1, course.endPeriod - course.startPeriod + 1)
      const duplicateCount = Number(signatureCount.get(course.signature) || 0)
      const unitSpan = course.is_custom ? rawSpan : (duplicateCount > 1 ? 1 : rawSpan)
      const endPeriod = Math.min(11, course.startPeriod + unitSpan - 1)
      return { ...course, rawSpan, unitSpan, endPeriod }
    })
    .sort((a, b) => a.startPeriod - b.startPeriod || a.endPeriod - b.endPeriod)

  const merged: MergedDayCourse[] = []
  let i = 0
  while (i < sorted.length) {
    const current = sorted[i]
    const mergedItem: MergedDayCourse = { ...current }
    let j = i + 1
    while (j < sorted.length) {
      const next = sorted[j]
      if (
        mergedItem.unitSpan === 1 &&
        next.unitSpan === 1 &&
        next.signature === mergedItem.signature &&
        next.startPeriod === mergedItem.endPeriod + 1
      ) {
        mergedItem.endPeriod = next.endPeriod
        j += 1
      } else {
        break
      }
    }
    const slot = CLASS_PERIOD_TIME_MAP[mergedItem.startPeriod]
    const startClock = slot?.start || '--:--'
    mergedItem.startClock = startClock
    mergedItem.startMinutes = Number.isFinite(toMinutes(startClock)) ? toMinutes(startClock) : 0
    merged.push(mergedItem)
    i = j
  }
  return merged
}

/** 构建窗口内课程提醒计划（仅未来 occurrence，不对已开始课程补发历史提醒） */
export const buildClassReminderPlan = (input: CoursePlanInput): ReminderSpec[] => {
  const now = input.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date()
  const window = input.window || computeReminderWindow(now)
  const leadMinutes = Math.min(120, Math.max(5, Number(input.leadMinutes ?? 30) || 30))
  const courses = Array.isArray(input.courses) ? input.courses : []
  if (courses.length === 0) return []

  const currentWeek = Math.max(1, toPositiveInt(input.currentWeek, 0) || 1)
  const specs: ReminderSpec[] = []

  // 枚举窗口内每一天：(week, weekday, dateKey)
  const dayCount = Math.ceil((window.endEpochMs - window.startEpochMs) / 86400000)
  const todayWeekday = now.getDay() === 0 ? 7 : now.getDay()
  for (let dayIndex = 0; dayIndex < dayCount; dayIndex += 1) {
    const dayStart = new Date(window.startEpochMs + dayIndex * 86400000)
    dayStart.setHours(0, 0, 0, 0)
    // 当前日期属于第几周：优先用学期开始日期推算
    let week = currentWeek
    if (input.startDate) {
      const base = parseDay(input.startDate)
      if (base) {
        const diffDays = Math.floor((dayStart.getTime() - base.getTime()) / 86400000)
        week = Math.max(1, Math.floor(diffDays / 7) + 1)
      }
    } else {
      // 回退：以当前周为锚
      const anchor = new Date(now.getTime() - (todayWeekday - 1) * 86400000)
      anchor.setHours(0, 0, 0, 0)
      week = Math.max(1, currentWeek + Math.floor((dayStart.getTime() - anchor.getTime()) / (7 * 86400000)))
    }
    const weekday = dayStart.getDay() === 0 ? 7 : dayStart.getDay()

    const merged = mergeCoursesForDay(courses, week, weekday)
    for (const course of merged) {
      const dateKey = toDayKey(dayStart)
      const at = new Date(dayStart.getTime() + course.startMinutes * 60000 - leadMinutes * 60000)
      // 只计划未来提醒；窗口边界过滤
      if (at.getTime() <= now.getTime() || at.getTime() > window.endEpochMs) continue

      const identity = `${course.signature}|${course.startPeriod}|${course.endPeriod}`
      const id = deriveReminderId({
        studentId: input.studentId,
        type: 'class',
        semester: input.semester,
        courseIdentity: identity,
        occurrence: dateKey,
        leadMinutes
      })
      const teacherText = course.teacher ? tf('reminder.class.withTeacher', { teacher: course.teacher }) : ''
      const title = t('reminder.class.title')
      const body = tf('reminder.class.body', {
        clock: course.startClock,
        course: course.name,
        room: course.room,
        teacher: teacherText
      })
      specs.push({
        id,
        type: 'class',
        studentId: input.studentId,
        semester: input.semester,
        title,
        body,
        atEpochMs: at.getTime(),
        atEpochSecs: Math.floor(at.getTime() / 1000),
        targetView: 'schedule',
        fingerprint: computeFingerprint({ title, body, atEpochMs: at.getTime(), targetView: 'schedule' })
      })
    }
  }
  return specs.sort((a, b) => a.atEpochMs - b.atEpochMs)
}

// ============ 考试计划（纯逻辑） ============

export interface ExamPlanInput {
  studentId: string
  semester: string
  /** 考试原始记录（含 exam_date/exam_time/course_name 等） */
  exams?: Array<Record<string, unknown>>
  leadDays?: number
  now?: Date
  window?: ReminderWindow
}

/** 构建窗口内考试提醒计划：提醒时刻 = 考试开始时刻 - leadDays；无明确时间时默认 09:00 */
export const buildExamReminderPlan = (input: ExamPlanInput): ReminderSpec[] => {
  const now = input.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date()
  const window = input.window || computeReminderWindow(now)
  const leadDays = Math.max(0, Math.floor(Number(input.leadDays ?? EXAM_REMINDER_LEAD_DAYS) || EXAM_REMINDER_LEAD_DAYS))
  const exams = Array.isArray(input.exams) ? input.exams : []
  if (exams.length === 0) return []

  const specs: ReminderSpec[] = []
  for (const raw of exams) {
    const exam = raw && typeof raw === 'object' ? raw : {}
    const date = parseDay(exam.exam_date || exam.date)
    if (!date) continue // 无明确日期无法生成确定性提醒
    const courseName = toSafeText(exam.course_name) || t('reminder.exam.courseFallback')
    const timeText = toSafeText(exam.exam_time || exam.start_time)
    const clock = timeText.split('-')[0].trim() || '09:00' // 无时间默认 09:00
    const [h, m] = clock.split(':').map((item) => Number(item))
    const startAt = new Date(date.getTime())
    startAt.setHours(Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0, 0, 0)
    const at = new Date(startAt.getTime() - leadDays * 86400000)
    if (at.getTime() <= now.getTime() || at.getTime() > window.endEpochMs) continue

    const dateKey = toDayKey(date)
    const identity = `${courseName}|${dateKey}|${timeText}`
    const id = deriveReminderId({
      studentId: input.studentId,
      type: 'exam',
      semester: input.semester,
      courseIdentity: identity,
      occurrence: dateKey,
      leadMinutes: leadDays * 24 * 60
    })
    const title = t('reminder.exam.title')
    const body = leadDays > 0
      ? tf('reminder.exam.bodyWithLead', { course: courseName, days: leadDays, date: dateKey, time: timeText ? ` ${timeText}` : '' })
      : tf('reminder.exam.body', { course: courseName, date: dateKey, time: timeText ? ` ${timeText}` : '' })
    specs.push({
      id,
      type: 'exam',
      studentId: input.studentId,
      semester: input.semester,
      title,
      body,
      atEpochMs: at.getTime(),
      atEpochSecs: Math.floor(at.getTime() / 1000),
      targetView: 'exams',
      fingerprint: computeFingerprint({ title, body, atEpochMs: at.getTime(), targetView: 'exams' })
    })
  }
  return specs.sort((a, b) => a.atEpochMs - b.atEpochMs)
}

// ============ 台账与 diff（纯逻辑） ============

export const ledgerKeyFor = (studentId: string): string => `hbu_local_reminder_ledger:${toSafeText(studentId)}`
const ACTIVE_SCOPE_KEY = 'hbu_local_reminder_active_scope'

export const readLedger = (studentId: string): LedgerState => {
  const sid = toSafeText(studentId)
  const state = readJSON<LedgerState>(ledgerKeyFor(sid), null)
  return {
    scope: state?.scope || sid,
    updatedAt: state?.updatedAt || '',
    entries: Array.isArray(state?.entries) ? state.entries : []
  }
}

export const writeLedger = (studentId: string, state: LedgerState): void => {
  writeJSON(ledgerKeyFor(studentId), state)
}

export const clearLedger = (studentId: string): void => {
  try {
    localStorage.removeItem(ledgerKeyFor(toSafeText(studentId)))
  } catch {
    // ignore
  }
}

export const readActiveScope = (): string => {
  try {
    return toSafeText(localStorage.getItem(ACTIVE_SCOPE_KEY))
  } catch {
    return ''
  }
}

export const writeActiveScope = (studentId: string): void => {
  try {
    localStorage.setItem(ACTIVE_SCOPE_KEY, toSafeText(studentId))
  } catch {
    // ignore
  }
}

export const clearActiveScope = (): void => {
  try {
    localStorage.removeItem(ACTIVE_SCOPE_KEY)
  } catch {
    // ignore
  }
}

export interface ReminderDiff {
  /** 需要新建/更新的提醒（稳定 id 保证系统侧幂等替换，不重复创建） */
  toSchedule: ReminderSpec[]
  /** 需要取消的 id（台账中有但预期中消失，且只限本 scope 台账） */
  toCancel: number[]
  /** 内容完全一致的提醒（无需任何系统调用） */
  toKeep: number[]
}

/** 对照计划、台账与可选的系统队列，按稳定 id 识别新增、更新、丢失和取消。 */
export const diffReminders = (
  expected: ReminderSpec[],
  ledger: LedgerState,
  pendingIds?: ReadonlySet<number>
): ReminderDiff => {
  const ledgerById = new Map<number, LedgerEntry>()
  ledger.entries.forEach((entry) => ledgerById.set(entry.id, entry))
  const expectedIds = new Set<number>()

  const toSchedule: ReminderSpec[] = []
  const toKeep: number[] = []
  for (const spec of expected) {
    expectedIds.add(spec.id)
    const old = ledgerById.get(spec.id)
    if (!old || old.fingerprint !== spec.fingerprint || (pendingIds && !pendingIds.has(spec.id))) {
      toSchedule.push(spec)
    } else {
      toKeep.push(spec.id)
    }
  }
  const toCancel = ledger.entries
    .filter((entry) => !expectedIds.has(entry.id))
    .map((entry) => entry.id)
  return { toSchedule, toCancel, toKeep }
}

/** 窗口内预期提醒总数超限时按触发时间升序截断（保留最近的），返回截断结果 */
export const applyReminderCap = (specs: ReminderSpec[], cap = MAX_PENDING_REMINDERS): ReminderSpec[] => {
  if (specs.length <= cap) return specs.slice()
  return specs
    .slice()
    .sort((a, b) => a.atEpochMs - b.atEpochMs)
    .slice(0, cap)
}

// ============ 平台注入 ============

let injectedPlatform: LocalReminderPlatform | null = null

/** 测试注入专用：替换平台实现后，reconcile 走 fake 平台 */
export const setLocalReminderPlatform = (platform: LocalReminderPlatform | null): void => {
  injectedPlatform = platform
}

const getPlatform = (): LocalReminderPlatform => {
  if (injectedPlatform) return injectedPlatform
  if (isHarmonyRuntime()) {
    return {
      // HarmonyOS reminderAgentManager.getValidReminders 可权威读取系统代理提醒队列
      pendingIsAuthoritative: true,
      async schedule(input) {
        const mod = await import('../platform/adapters/harmony')
        return mod.scheduleHarmonyLocalReminder(input)
      },
      async pending() {
        const mod = await import('../platform/adapters/harmony')
        return mod.readHarmonyPendingReminders()
      },
      async cancel(ids) {
        const mod = await import('../platform/adapters/harmony')
        return mod.cancelHarmonyLocalReminders(ids)
      },
      async permission() {
        const mod = await import('../platform')
        return mod.platformBridge.getNotificationPermission()
      }
    }
  }
  return {
    // iOS 可读系统队列。Android 插件 2.3.3 的单条 show 不写 getPending 的存储，
    // 桌面实现则固定返回空，不能据此反复补建。
    pendingIsAuthoritative: isIOSLike(),
    async schedule(input) {
      const mod = await import('../platform/adapters/tauri')
      return mod.scheduleLocalNotification(input)
    },
    async pending() {
      const mod = await import('../platform/adapters/tauri')
      return mod.readPendingLocalNotifications()
    },
    async cancel(ids) {
      const mod = await import('../platform/adapters/tauri')
      return mod.cancelLocalNotifications(ids)
    },
    async permission() {
      const mod = await import('../platform')
      return mod.platformBridge.getNotificationPermission()
    }
  }
}

const isSupportedRuntime = async (): Promise<boolean> => {
  if (isHarmonyRuntime()) return true
  try {
    const native = await import('../platform/native')
    return native.isTauriRuntime()
  } catch {
    return false
  }
}

// ============ reconcile 编排 ============

export interface ReconcileInput {
  studentId: string
  /** 显式传入最新数据时优先使用（如 sync_schedule/fetch_exams 成功现场），否则读缓存 */
  courses?: Array<Record<string, unknown>> | null
  scheduleMeta?: Record<string, unknown> | null
  exams?: Array<Record<string, unknown>> | null
  settings?: NotifySettingsFull
  semesterHint?: string
  now?: Date
  windowDays?: number
  reason?: string
  skipPermissionCheck?: boolean
  platform?: LocalReminderPlatform
}

export interface ReconcileResult {
  success: boolean
  reason?: string
  skipped?: string
  expected: number
  scheduled: number
  canceled: number
  kept: number
  failed: number
  errors: string[]
  windowDays: number
  windowStart?: string
  windowEnd?: string
  ledgerCount: number
  pendingQueried: boolean
}

/** 登录账号与系统提醒队列由各账号共享，登记、切号与登出按到达顺序执行。 */
let mutationTail = Promise.resolve()
const queueReminderMutation = <T>(action: () => Promise<T>): Promise<T> => {
  const operation = mutationTail.then(action)
  mutationTail = operation.then(() => undefined, () => undefined)
  return operation
}

export const reconcileLocalReminders = async (input: ReconcileInput): Promise<ReconcileResult> => {
  const sid = toSafeText(input.studentId)
  if (!sid) {
    return { success: false, reason: input.reason, skipped: 'missing-student-id', expected: 0, scheduled: 0, canceled: 0, kept: 0, failed: 0, errors: [], windowDays: REMINDER_WINDOW_DAYS, ledgerCount: 0, pendingQueried: false }
  }
  return queueReminderMutation(async (): Promise<ReconcileResult> => {
    const errors: string[] = []
    const fail = (skipped: string): ReconcileResult => ({
      success: false,
      reason: input.reason,
      skipped,
      expected: 0,
      scheduled: 0,
      canceled: 0,
      kept: 0,
      failed: 0,
      errors,
      windowDays: REMINDER_WINDOW_DAYS,
      ledgerCount: 0,
      pendingQueried: false
    })

    // 仅 Tauri 运行时支持系统预调度；Web/Capacitor 明确跳过
    if (import.meta.env.VITE_WEBSITE_DEMO === '1' || !(await isSupportedRuntime())) {
      return fail('unsupported-runtime')
    }

    const platform = input.platform || getPlatform()

    // 权限未授权：不崩溃、不动台账，授权后可重新补建
    if (!input.skipPermissionCheck) {
      let permission = 'denied'
      try {
        permission = await platform.permission()
      } catch {
        permission = 'denied'
      }
      if (permission !== 'granted') return fail('permission-denied')
    }

    // scope 切换：先取消旧账号全部提醒并清旧台账，旧账号计划不得污染新账号
    const activeScope = readActiveScope()
    if (activeScope && activeScope !== sid) {
      const cancelResult = await cancelScope(activeScope, platform)
      if (!cancelResult.success) {
        errors.push(`cancel old scope(${activeScope}) reminders failed`)
        return fail('previous-scope-cancel-failed')
      }
    }
    writeActiveScope(sid)

    const now = input.now instanceof Date && !Number.isNaN(input.now.getTime()) ? input.now : new Date()
    const window = computeReminderWindow(now, input.windowDays)
    // 生效窗口天数（computeReminderWindow 已做 7~14 天夹取）；日程取数与计划共用同一窗口
    const windowDays = Math.round((window.endEpochMs - window.startEpochMs) / 86400000)
    const settings = input.settings || getNotifySettings()

    // —— 数据源：显式传入优先，否则读缓存 ——
    let courses: Array<Record<string, unknown>> = []
    let semester = toSafeText(input.semesterHint)
    let startDate = ''
    let currentWeek = 1

    if (Array.isArray(input.courses)) {
      courses = input.courses
      semester = toSafeText(input.scheduleMeta?.semester || input.semesterHint || semester)
      startDate = toSafeText(input.scheduleMeta?.start_date || input.scheduleMeta?.startDate)
      currentWeek = toPositiveInt(input.scheduleMeta?.current_week, 0) || 1
    } else {
      const payload = getSchedulePayloadForReminder(sid, input.semesterHint)
      if (payload?.data && Array.isArray(payload.data)) {
        courses = payload.data as Array<Record<string, unknown>>
      }
      const meta = payload?.meta || input.scheduleMeta
      semester = toSafeText(meta?.semester || input.semesterHint || semester)
      startDate = toSafeText(meta?.start_date || meta?.startDate)
      currentWeek = toPositiveInt(meta?.current_week, 0) || 1
    }

    // Issue #867：先过滤用户已从 Mini-HBUT 隐藏的教务课程。
    // 不修改原始缓存；提醒调度只消费“有效课表”。
    courses = filterVisibleOfficialCourses(sid, semester, courses)

    // 自定义课程：与正常课表同一调度规则（本地 DB 读取，失败不阻塞）
    try {
      const native = await import('../platform/native')
      // #930：学期未知（登录后课表缓存尚未写入）时原生命令会以
      // 「semester 不能为空」直接拒绝，这里跳过本轮读取，避免无效调用与失败日志。
      // 注：跳过的效果等价于「本轮 expected 不含自定义课程」，与修复前 invoke 报错
      // 被吞掉一致；自定义课提醒会在学期就绪后的下一轮重建。
      if ((native.isTauriRuntime() || isHarmonyRuntime()) && semester) {
        const customRes = await native.invokeNative('list_custom_schedule_courses', {
          studentId: sid,
          semester
        })
        const customData = customRes && typeof customRes === 'object'
          ? (customRes as Record<string, unknown>)
          : {}
        if (customData.success !== false && Array.isArray(customData.data)) {
          courses = [
            ...courses,
            ...(customData.data as Array<Record<string, unknown>>).map((item) => ({
              ...item,
              is_custom: true
            }))
          ]
        }
      }
    } catch {
      // 自定义课程拉取失败不阻塞主流程
    }

    // 考试：显式传入优先，否则读缓存
    let exams: Array<Record<string, unknown>> = []
    if (Array.isArray(input.exams)) {
      exams = input.exams
    } else {
      try {
        const cachedRaw = await import('./api.js').then((api) =>
          api.getCachedData(`exams:${sid}:current`, 3 * 24 * 60 * 60 * 1000)
        )
        const cached = cachedRaw as unknown as { data?: { data?: unknown } } | null
        if (cached?.data && Array.isArray(cached.data.data)) {
          exams = cached.data.data as Array<Record<string, unknown>>
        }
      } catch {
        // 读缓存失败忽略
      }
    }

    // —— 构建预期 set ——
    let expected: ReminderSpec[] = []
    if (settings.enableClassReminder) {
      expected = expected.concat(
        buildClassReminderPlan({
          studentId: sid,
          semester,
          courses,
          startDate,
          currentWeek,
          leadMinutes: settings.classLeadMinutes,
          now,
          window
        })
      )
    }
    if (settings.enableExamReminder) {
      expected = expected.concat(
        buildExamReminderPlan({
          studentId: sid,
          semester,
          exams,
          now,
          window
        })
      )
    }
    // 个人日程（#839）：并入同一 expected 列表，与课程/考试共用台账、diff 与配额。
    // 取数失败静默返回空数组（提醒失败绝不阻断日程 CRUD，也不影响课程/考试提醒）。
    const personalEvents = await listPersonalReminderEvents({ studentId: sid, now, windowDays })
    if (personalEvents.length > 0) {
      expected = expected.concat(
        buildPersonalReminderPlan(personalEvents, { studentId: sid, nowMs: now.getTime(), windowDays })
      )
    }

    // 配额（MAX_PENDING_REMINDERS = 50，iOS 系统上限 64 留余量）由课程/考试/日程共享：
    // 这里按触发时间升序保留最近的 50 条，不给任何类型单独配额——个人日程是用户显式
    // 设置的提醒，与课程/考试同等重要，按时间先后截断是最直观且无歧义的策略。
    expected = applyReminderCap(expected)

    // —— diff 与执行 ——
    const ledger = readLedger(sid)
    let pendingIds: Set<number> | undefined
    if (platform.pendingIsAuthoritative) {
      try {
        const pending = await platform.pending()
        if (pending) pendingIds = new Set(pending.map((item) => item.id))
      } catch {
        // 查询失败沿用台账，下次同步再核对。
      }
    }
    const diff = diffReminders(expected, ledger, pendingIds)

    const scheduledIds: number[] = []
    const failedIds: number[] = []
    for (const spec of diff.toSchedule) {
      try {
        const ok = await platform.schedule({
          id: spec.id,
          title: spec.title,
          body: spec.body,
          atEpochSecs: spec.atEpochSecs,
          channelId: 'hbut-default',
          targetView: spec.targetView
        })
        if (ok) {
          scheduledIds.push(spec.id)
        } else {
          failedIds.push(spec.id)
          errors.push(`schedule reminder failed id=${spec.id}`)
        }
      } catch {
        failedIds.push(spec.id)
        errors.push(`schedule reminder error id=${spec.id}`)
      }
    }

    let canceledIds: number[] = []
    if (diff.toCancel.length > 0) {
      try {
        const ok = await platform.cancel(diff.toCancel)
        if (ok) canceledIds = diff.toCancel
        else errors.push(`cancel reminders failed ids=${diff.toCancel.join(',')}`)
      } catch {
        errors.push(`cancel reminders error ids=${diff.toCancel.join(',')}`)
      }
    }

    // 只记录系统确认的变更；更新或撤销失败保留旧指纹，以便重试。
    const entriesById = new Map(ledger.entries.map((entry) => [entry.id, entry]))
    for (const id of canceledIds) entriesById.delete(id)
    for (const id of failedIds) {
      if (pendingIds && !pendingIds.has(id)) entriesById.delete(id)
    }
    const scheduledSet = new Set(scheduledIds)
    for (const spec of diff.toSchedule) {
      if (scheduledSet.has(spec.id)) {
        entriesById.set(spec.id, { id: spec.id, fingerprint: spec.fingerprint, type: spec.type, atEpochMs: spec.atEpochMs })
      }
    }
    const nextEntries = [...entriesById.values()]
    writeLedger(sid, { scope: sid, updatedAt: new Date().toISOString(), entries: nextEntries })

    return {
      success: errors.length === 0,
      reason: input.reason,
      expected: expected.length,
      scheduled: scheduledIds.length,
      canceled: canceledIds.length,
      kept: diff.toKeep.length,
      failed: failedIds.length,
      errors,
      windowDays,
      windowStart: new Date(window.startEpochMs).toISOString(),
      windowEnd: new Date(window.endEpochMs).toISOString(),
      ledgerCount: nextEntries.length,
      pendingQueried: pendingIds !== undefined
    }
  })
}

// ============ 查询与 scope 清理 ============

export interface PendingReminderInfo {
  id: number
  title?: string | null
  body?: string | null
  atEpochSecs?: number | null
}

/** 查询系统当前 pending 提醒（全部应用 pending；调用方按台账筛选自己 namespace） */
export const queryPendingLocalReminders = async (platform?: LocalReminderPlatform): Promise<PendingReminderInfo[]> => {
  try {
    const active = platform || getPlatform()
    const items = await active.pending()
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

export interface CancelScopeResult {
  success: boolean
  canceled: number
  studentId: string
}

/**
 * 取消某账号 scope 的全部提醒并清除台账（切账号/手动登出时调用）。
 * 只取消台账里登记过的 id，不误删应用外或其他用途的通知。
 */
const cancelScope = async (
  studentId: string,
  platform?: LocalReminderPlatform
): Promise<CancelScopeResult> => {
  const sid = toSafeText(studentId)
  if (!sid) return { success: true, canceled: 0, studentId: '' }
  const ledger = readLedger(sid)
  const ids = ledger.entries.map((entry) => entry.id)
  if (ids.length === 0) {
    clearLedger(sid)
    return { success: true, canceled: 0, studentId: sid }
  }
  try {
    const active = platform || getPlatform()
    const ok = await active.cancel(ids)
    if (ok) {
      clearLedger(sid)
      return { success: true, canceled: ids.length, studentId: sid }
    }
    return { success: false, canceled: 0, studentId: sid }
  } catch {
    return { success: false, canceled: 0, studentId: sid }
  }
}

export const cancelLocalRemindersForScope = (studentId: string, platform?: LocalReminderPlatform): Promise<CancelScopeResult> =>
  queueReminderMutation(() => cancelScope(studentId, platform))

/** 手动登出：取消当前账号提醒并清台账与 active scope */
export const clearRemindersForLogout = (studentId: string): Promise<CancelScopeResult> =>
  queueReminderMutation(async () => {
    const result = await cancelScope(studentId)
    if (result.success && readActiveScope() === toSafeText(studentId)) clearActiveScope()
    return result
  })

// ============ 教师分支（E3 #1023）：作用域完全隔离 ============
//
// 教师授课提醒使用 `teacher:{accountId}:{semester}` 作用域：
//   - 提醒 ID 由教师作用域字符串派生 → 永不等于学生 ID（严禁复用学生 studentId 去重键）；
//   - 台账 / 快照均为教师专属键，与学生域互不串扰；
//   - reconcile 编排在 `features/teacher/utils/teacher_reminders.ts`，
//     只消费显式传入的教师课程，不读学生课表 / 考试 / 电费。
//
// 学期缺失时退化为占位 `_`，绝不回落到学生域。

/** 教师提醒作用域前缀（与学生域前缀 `student:` 永不相等）。 */
export const TEACHER_REMINDER_SCOPE_PREFIX = 'teacher'

/** 构造教师提醒作用域：`teacher:{accountId}:{semester}`。 */
export const buildTeacherReminderScope = (accountId: unknown, semester: unknown): string => {
  const account = toSafeText(accountId) || '_'
  const term = toSafeText(semester) || '_'
  return `${TEACHER_REMINDER_SCOPE_PREFIX}:${account}:${term}`
}

/** 教师提醒台账键（与学生 `ledgerKeyFor` 完全不同命名空间）。 */
export const teacherReminderLedgerKeyFor = (accountId: unknown, semester: unknown): string =>
  `hbu_local_reminder_ledger:${buildTeacherReminderScope(accountId, semester)}`

/** 教师提醒快照键（供只读视图展示「教学提醒」）。 */
export const teacherReminderSnapshotKeyFor = (accountId: unknown, semester: unknown): string =>
  `hbu_teacher_reminder_snapshot:${buildTeacherReminderScope(accountId, semester)}`

/** 教师提醒事件（只读视图消费）。 */
export interface TeacherReminderEvent {
  id: number
  type: ReminderType
  title: string
  body: string
  atEpochSecs: number
  targetView: string
}

/** 供教师提醒分支复用：解析平台实现（默认 Tauri 适配器）。 */
export const resolveLocalReminderPlatform = (
  platform?: LocalReminderPlatform
): LocalReminderPlatform => platform || getPlatform()

/** 供教师提醒分支复用：当前运行时是否支持系统预调度。 */
export const isLocalReminderRuntimeSupported = (): Promise<boolean> => isSupportedRuntime()

