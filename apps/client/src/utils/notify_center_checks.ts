/**
 * notify_center 通知检查模块：课表刷新、成绩/考试/电费/上课/学校消息检查，
 * 以及通知发送、快照派发、widget 同步等副作用。编排入口在 ./notify_center.ts。
 */
import axios from './axios_adapter.js'
import { setCachedData } from './api.js'
import {
  markScheduleSwitchPending,
  queueScheduleSemesterPopup,
  readScheduleLock,
  updateStoredScheduleMeta
} from './schedule_prefetch.js'
import { readStoredScheduleSemester, semesterIsNewer } from './semester.js'
import { platformBridge } from '../platform'
import { pushDebugLog } from './debug_logger'
import { captureAcademicSession } from '../features/academic/academicSession'
import { examWidgetSnapshot } from '../domain/examAgenda'
import { meterReading } from '../domain/electricity'
import { writeElectricityToWidget, writeExamToWidget } from './widget_bridge'
import {
  buildCrossEndGradeSignature,
  buildLedgerEventKey,
  hasLedgerEntry,
  recordLedgerEntry
} from './notification_event_ledger'
import { hasUnconsumedPresentedEvent } from './background_notification'
import { t, tf } from './app_i18n'
import { filterVisibleOfficialCourses } from './schedule_visibility'
export type { ElectricityCheckResult } from './notify_center_electricity.js'
// E3 #1023：教师身份隔离（学生通知检测的教师安全分支）。
import {
  checkElectricityTeacherSafe,
  isTeacherNotificationContext,
  TEACHER_SCOPE_SKIPPED
} from './notify_teacher_scope.js'
import {
  DEFAULT_CHANNEL_ID,
  NotifySettingsFull,
  buildGradesSignature,
  buildTomorrowExamSignature,
  classReminderStateKeyFor,
  examSigKeyFor,
  getCurrentMinutePrecise,
  getMergedTodayClasses,
  getRequestTimeoutMs,
  getSchedulePayloadForReminder,
  getTodayWeekday,
  gradeSigKeyFor,
  nowIso,
  pickGradePreview,
  pickUpcomingExams,
  readJSON,
  toApiUrl,
  toCourseReminderItems,
  toDayKey,
  toPositiveInt,
  toSafeText,
  writeJSON
} from './notify_center_util.js'

import type { CheckResult, NoticeItem } from './notify_center_types'
export type { CheckResult } from './notify_center_types'
export {
  checkChaoxingInbox,
  checkSchoolInbox,
  isSchoolInboxItemRead,
  readSchoolInboxState,
  type SchoolInboxResult
} from './notify_center_inbox'

// ============================================================
// #615 考试变化/学校消息扩展（纯逻辑在 ./exams_signature.ts，避免 axios 依赖链）
// ------------------------------------------------------------
// - buildCrossEndExamSignature：跨端 ExamSignatureV1 复刻（fixture 单一事实源）；
// - examsChangeBaselineKeyFor/buildExamLedgerEventKey：前台 baseline 与 ledger 去重键。
//   （#706：per-feature 开关 readBgFeatureEnabled/BG_FEATURE_KEY_* 已随独立开关移除。）
// ============================================================

import {
  buildCrossEndExamSignature,
  buildExamLedgerEventKey,
  examsChangeBaselineKeyFor
} from './exams_signature'

export {
  buildCrossEndExamSignature,
  buildExamLedgerEventKey,
  examsChangeBaselineKeyFor
}

export const emitSnapshotUpdate = (snapshot: unknown): void => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('hbu-notify-snapshot-updated', { detail: snapshot }))
}

const resolveRoomLabel = (): string => {
  // 优先使用 ElectricityView 保存的标签文本
  const savedLabel = localStorage.getItem('last_dorm_selection_label')
  if (savedLabel && savedLabel.trim()) return savedLabel.trim()

  // 降级：从宿舍数据缓存中查找标签
  try {
    const selection = readJSON<unknown[]>('last_dorm_selection', [])
    if (!Array.isArray(selection) || selection.length !== 4) return ''

    const cacheRaw = localStorage.getItem('cache:static_resource:dormitory_data')
    if (!cacheRaw) return selection.join(' / ')
    const cached = JSON.parse(cacheRaw)
    const dormData = cached?.data?.data || cached?.data
    if (!Array.isArray(dormData)) return selection.join(' / ')

    const [areaId, buildingId, layerId] = selection
    const labels: string[] = []

    const area = dormData.find((a: Record<string, unknown>) => String(a?.value) === String(areaId))
    labels.push(area?.label || String(areaId))

    const building = area?.children?.find(
      (b: Record<string, unknown>) => String(b?.value) === String(buildingId)
    )
    labels.push(building?.label || String(buildingId))

    // 楼层：处理 merged_ 前缀
    let layer = building?.children?.find(
      (l: Record<string, unknown>) => String(l?.value) === String(layerId)
    )
    if (!layer && String(layerId).startsWith('merged_')) {
      const parts = String(layerId).split('_')
      const lightId = parts[2]
      layer = building?.children?.find(
        (l: Record<string, unknown>) => String(l?.value) === lightId
      )
    }
    const layerLabel = layer?.label || ''
    const floorMatch = String(layerLabel).match(/(\d+)/)
    labels.push(floorMatch ? tf('notify.room.floor', { n: floorMatch[0] }) : String(layerLabel || '?'))

    return labels.join(' ')
  } catch {
    const selection = readJSON<unknown[]>('last_dorm_selection', [])
    return Array.isArray(selection) ? selection.join('/') : ''
  }
}

/**
 * 将通知中心的电费和考试数据同步到 Android 小组件
 */
const syncWidgetData = async (
  snapshot: Record<string, unknown> | null | undefined,
  isCurrent = () => true
): Promise<void> => {
  if (!isCurrent()) return
  // 电费数据
  const elec = snapshot?.electricity as Record<string, unknown> | undefined
  const widgetQuantity = meterReading(elec?.quantity)
  const acQuantity = meterReading(elec?.acQuantity)
  if (elec?.success && elec?.configured && elec?.offline !== true &&
      widgetQuantity !== null && widgetQuantity >= 0) {
    const roomLabel = resolveRoomLabel()
    await writeElectricityToWidget({
      quantity: widgetQuantity,
      room: roomLabel,
      ...(acQuantity !== null && acQuantity >= 0 ? { acQuantity } : {}),
      isLow: !!elec.isLow,
      updated_at: new Date().toISOString()
    })
  }

  // 考试数据
  const exams = snapshot?.exams as Record<string, unknown> | undefined
  // 只有当前学期检查成功才写入；若无未来考试，写空列表清除旧值。
  if (isCurrent() && exams?.success && !exams.offline) {
    const next = examWidgetSnapshot(exams.upcoming)
    if (next) await writeExamToWidget(next)
  }
}

const ensureNotifyReady = async (allowPrompt = false): Promise<boolean> => {
  let permission = 'prompt'
  try {
    permission = await platformBridge.getNotificationPermission()
  } catch {
    return false
  }
  if (permission !== 'granted' && allowPrompt) {
    try {
      permission = await platformBridge.requestNotificationPermission()
    } catch {
      permission = 'denied'
    }
  }
  if (permission !== 'granted') return false
  try {
    await platformBridge.ensureNotificationChannel(DEFAULT_CHANNEL_ID)
  } catch {
    // ignore
  }
  return true
}

/** #614：由成绩数据派生统一 ledger 去重 key（跨端 GradeSignatureV1 语义）。 */
const buildGradeLedgerEventKey = async (grades: unknown): Promise<string> => {
  const signature = await buildCrossEndGradeSignature(grades)
  return signature ? buildLedgerEventKey('grades', signature) : ''
}

// #1106（#1104 的发送侧）：收件箱类通知单轮最多真实发送条数，其余合并为 1 条摘要。
// 旧实现逐条发送、无上限：一次差异 50 条就弹 50 个系统通知（刷屏观感的主因之一）。
const MAX_INBOX_NOTIFY_PER_ROUND = 3
/** 参与「收件箱节流」的业务域；成绩/考试/上课提醒等时效性通知不受影响。 */
const INBOX_NOTICE_DOMAINS = new Set(['school-message', 'chaoxing-inbox'])

const isInboxNotice = (notice: NoticeItem): boolean =>
  INBOX_NOTICE_DOMAINS.has(toSafeText(notice?.domain))

/** 发送单条本地通知；成功且提供 eventKey 时写「已通知」账本。 */
const sendNoticeItem = async (
  notice: NoticeItem,
  index: number,
  studentId: string
): Promise<boolean> => {
  if (!notice?.title) return false
  try {
    const ok = await platformBridge.sendLocalNotification({
      channelId: DEFAULT_CHANNEL_ID,
      title: String(notice.title),
      body: String(notice.body || ''),
      id: Math.floor(Date.now() / 1000) + index,
      targetView: String(notice.targetView || 'notifications')
    })
    if (!ok) return false
    // #614：发送成功后记录「已通知」账本（跨后台/前台去重共享语义；
    // 发送失败不记录——下次检查仍有机会补通知）
    if (studentId && notice.eventKey) {
      recordLedgerEntry(
        toSafeText(studentId),
        toSafeText(notice.eventKey),
        toSafeText(notice.domain) || 'unknown'
      )
    }
    return true
  } catch {
    // ignore single notification error
    return false
  }
}

const sendQueuedNotifications = async (
  queue: NoticeItem[],
  allowPrompt = false,
  studentId = '',
  isCurrent = () => true
): Promise<NoticeItem[]> => {
  if (!isCurrent() || !Array.isArray(queue) || queue.length === 0) return []
  const canNotify = await ensureNotifyReady(allowPrompt)
  if (!canNotify || !isCurrent()) return []

  const sent: NoticeItem[] = []
  let index = 0

  // 非收件箱类（成绩/考试/上课提醒/电费）保持原有逐条发送语义 ——
  // 这些是时效性提醒，不能被收件箱的突发量挤进摘要。
  for (const notice of queue) {
    if (isInboxNotice(notice)) continue
    if (!isCurrent()) return sent
    if (await sendNoticeItem(notice, index, studentId)) sent.push(notice)
    index += 1
  }

  // 收件箱类：最多 MAX_INBOX_NOTIFY_PER_ROUND 条，其余合并为 1 条摘要。
  // 摘要刻意不带 eventKey：这些 id 已在检查阶段并入去重快照，不会被再次判新，
  // 写 ledger 只会白占容量。
  const inboxNotices = queue.filter(isInboxNotice)
  for (const notice of inboxNotices.slice(0, MAX_INBOX_NOTIFY_PER_ROUND)) {
    if (!isCurrent()) return sent
    if (await sendNoticeItem(notice, index, studentId)) sent.push(notice)
    index += 1
  }
  const restCount = inboxNotices.length - MAX_INBOX_NOTIFY_PER_ROUND
  if (restCount > 0) {
    const digest: NoticeItem = {
      title: t('notify.notice.inboxDigestTitle'),
      body: tf('notify.notice.inboxDigestBody', { n: restCount }),
      targetView: 'notifications',
      domain: 'inbox-digest'
    }
    if (!isCurrent()) return sent
    if (await sendNoticeItem(digest, index, '')) sent.push(digest)
  }
  return sent
}

export interface ScheduleRefreshResult extends CheckResult {
  total?: number
  semester?: string
  current_week?: number
  locked_semester?: string | null
  pending_switch?: boolean
  error?: string
}

const refreshScheduleSilently = async (studentId: string, isCurrent = () => true): Promise<ScheduleRefreshResult> => {
  // E3 #1023：教师身份不刷新学生课表（教师课表走教师只读链路）。
  if (isTeacherNotificationContext()) {
    return { success: false, error: TEACHER_SCOPE_SKIPPED }
  }
  const timeoutMs = getRequestTimeoutMs()
  try {
    const res = await axios.post(
      toApiUrl('/v2/schedule/query'),
      { student_id: studentId },
      { timeout: timeoutMs }
    )
    const data = res?.data as {
      success?: boolean
      offline?: boolean
      error?: unknown
      meta?: Record<string, unknown>
      data?: unknown
    } | null
    if (!isCurrent()) return { success: false, error: 'session-changed' }
    if (!data?.success || data.offline || !Array.isArray(data.data)) {
      return {
        success: false,
        error: toSafeText(data?.error || t('notify.error.scheduleRefresh'))
      }
    }
    const incomingSemester = toSafeText(data?.meta?.semester)
    const total = data.data.length
    const lockedSemester = readScheduleLock(studentId)
    const active = lockedSemester || readStoredScheduleSemester()
    const differs = !!active && incomingSemester !== active
    const newerPublished = total > 0 && semesterIsNewer(incomingSemester, active)
    const hasSwitchableNewSemester = !!lockedSemester && differs && newerPublished
    const keepActive = differs && (!!lockedSemester || !newerPublished)

    if (incomingSemester) setCachedData(`schedule:${studentId}:${incomingSemester}`, data)
    if (!keepActive) {
      setCachedData(`schedule:${studentId}`, data)
      if (data.meta) updateStoredScheduleMeta(data.meta, incomingSemester)
    }
    if (hasSwitchableNewSemester) {
      // Only a published, newer term can queue a switch. Reminders still belong to the active term.
      markScheduleSwitchPending(studentId, incomingSemester, 'notify-background')
      queueScheduleSemesterPopup(studentId, incomingSemester, 'new-semester')
    }

    return {
      success: true,
      total,
      semester: keepActive ? active : incomingSemester,
      current_week: keepActive ? undefined : Number(data.meta?.current_week || 0),
      locked_semester: lockedSemester,
      pending_switch: hasSwitchableNewSemester
    }
  } catch (error) {
    return {
      success: false,
      error: toSafeText((error as Error | undefined)?.message || error || t('notify.error.scheduleRefresh'))
    }
  }
}

export interface GradesCheckResult extends CheckResult {
  total: number
  changed: boolean
  latestItems: Array<Record<string, string>>
  signature?: string
  error?: string
}

const checkGrades = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[],
  isCurrent = () => true
): Promise<GradesCheckResult> => {
  const sid = toSafeText(studentId)
  // E3 #1023：教师身份绝不请求学生成绩（不走 /v2/quick_fetch 学生分支）。
  if (isTeacherNotificationContext()) {
    return { success: false, total: 0, changed: false, latestItems: [], error: TEACHER_SCOPE_SKIPPED }
  }
  const timeoutMs = getRequestTimeoutMs()
  try {
    const res = await axios.post(
      toApiUrl('/v2/quick_fetch'),
      { student_id: studentId },
      { timeout: timeoutMs }
    )
    const data = res?.data as { success?: boolean; error?: unknown; data?: unknown; offline?: boolean } | null
    if (!isCurrent() || !data?.success || data.offline || !Array.isArray(data.data)) {
      return {
        success: false,
        total: 0,
        changed: false,
        latestItems: [],
        error: toSafeText(data?.error || t('notify.error.gradesCheck'))
      }
    }

    setCachedData(`grades:${studentId}`, data)
    const grades = Array.isArray(data.data) ? data.data : []
    const signature = buildGradesSignature(grades)
    const sigKey = gradeSigKeyFor(studentId)
    const prevSignature = toSafeText(localStorage.getItem(sigKey))
    const changed = !!prevSignature && prevSignature !== signature

    localStorage.setItem(sigKey, signature)

    if (changed && settings.enableGradeNotice) {
      // #614：发送通知前必须查询统一 ledger / inbox 事件状态：
      // - ledger 已有「同 eventKey 已通知」记录（后台或前台此前已弹过）→ 只同步不重复弹；
      // - inbox 存在同账号未消费的「已展示」grades 事件（时序兜底）→ 同样抑制。
      const ledgerKey = await buildGradeLedgerEventKey(grades)
      const alreadyNotified = !!ledgerKey && hasLedgerEntry(sid, ledgerKey)
      const nativePending = !alreadyNotified && (await hasUnconsumedPresentedEvent(sid, 'grades'))
      if (!alreadyNotified && !nativePending) {
        queue.push({
          title: t('notify.notice.gradesChanged'),
          body: tf('notify.notice.gradesChangedBody', { total: grades.length }),
          targetView: 'grades',
          eventKey: ledgerKey || undefined,
          domain: 'grades'
        })
      }
    }

    return {
      success: true,
      total: grades.length,
      changed,
      latestItems: pickGradePreview(grades, 6),
      signature
    }
  } catch (error) {
    return {
      success: false,
      total: 0,
      changed: false,
      latestItems: [],
      error: toSafeText((error as Error | undefined)?.message || error || t('notify.error.gradesCheck'))
    }
  }
}

export interface ExamsCheckResult extends CheckResult {
  total: number
  upcoming: unknown[]
  tomorrowCount: number
  error?: string
}

const checkExams = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[],
  isCurrent = () => true
): Promise<ExamsCheckResult> => {
  const timeoutMs = getRequestTimeoutMs()
  const sid = toSafeText(studentId)
  const session = captureAcademicSession(sid)
  const inactive = { success: false, total: 0, upcoming: [], tomorrowCount: 0, error: 'session-changed' }
  // E3 #1023：教师身份不请求学生考试（监考提醒由 E6 数据源接入后另行处理）。
  if (isTeacherNotificationContext()) {
    return { success: false, total: 0, upcoming: [], tomorrowCount: 0, error: TEACHER_SCOPE_SKIPPED }
  }
  try {
    const res = await axios.post(
      toApiUrl('/v2/exams'),
      { student_id: studentId, semester: '' },
      { timeout: timeoutMs }
    )
    const data = res?.data as { success?: boolean; error?: unknown; data?: unknown; offline?: boolean } | null
    if (!isCurrent()) return inactive
    if (!data?.success || data.offline || !Array.isArray(data.data)) {
      return {
        success: false,
        total: 0,
        upcoming: [],
        tomorrowCount: 0,
        error: toSafeText(data?.error || t('notify.error.examsCheck'))
      }
    }

    setCachedData(`exams:${studentId}:current`, data)

    const exams = data.data
    const upcoming = pickUpcomingExams(exams, 8)
    const tomorrow = upcoming.filter((item) => item.is_tomorrow)
    const tomorrowKey = getTomorrowKeyForState()
    const tomorrowSignature = buildTomorrowExamSignature(tomorrow)
    const persisted = readJSON<{ day?: string; signature?: string }>(examSigKeyFor(studentId), {})
    const shouldNotify =
      settings.enableExamReminder &&
      tomorrow.length > 0 &&
      (
        toSafeText(persisted?.day) !== tomorrowKey ||
        toSafeText(persisted?.signature) !== tomorrowSignature
      )

    if (shouldNotify) {
      queue.push({
        title: t('reminder.exam.title'),
        body:
          tomorrow.length === 1
            ? tf('notify.notice.examTomorrowOne', { course: toSafeText(tomorrow[0].course_name) })
            : tf('notify.notice.examTomorrowMany', { total: tomorrow.length }),
        targetView: 'exams'
      })
    }

    writeJSON(examSigKeyFor(studentId), {
      day: tomorrowKey,
      signature: tomorrowSignature,
      updated_at: nowIso()
    })

    // #615/#706：考试安排变化前台 diff（与后台 native exams_changed 共用跨端 signature）。
    // 语义：首次成功只建立 baseline（不推历史）；后续发现可感知变化（增删/日期/时间/地点）
    // 通知一次；ledger 去重保证后台已弹过的不再重复弹。原 per-feature 独立开关已移除，
    // 检测是否运行由上方通知类型开关（enableExamReminder）经 runNotificationCheck 链路统一控制。
    {
      const changeSig = await buildCrossEndExamSignature(exams)
      if (!isCurrent()) return inactive
      const baselineKey = examsChangeBaselineKeyFor(sid)
      const prevBaseline = toSafeText(localStorage.getItem(baselineKey))
      if (changeSig && prevBaseline && prevBaseline !== changeSig) {
        const ledgerKey = await buildExamLedgerEventKey(exams)
        const alreadyNotified = !!ledgerKey && hasLedgerEntry(sid, ledgerKey)
        const nativePending = !alreadyNotified && (await hasUnconsumedPresentedEvent(sid, 'exams'))
        if (!isCurrent()) return inactive
        if (!alreadyNotified && !nativePending) {
          queue.push({
            title: t('notify.notice.examsUpdated'),
            body: t('notify.notice.examsUpdatedBody'),
            targetView: 'exams',
            eventKey: ledgerKey || undefined,
            domain: 'exams'
          })
        }
      }
      if (changeSig) {
        localStorage.setItem(baselineKey, changeSig)
      }
    }

    // #610 联动：完整考试同步成功后触发未来考试提醒 reconcile（幂等 diff，无变化零系统调用）。
    void import('./local_reminder_scheduler').then(async mod => {
      if (!session.current()) return
      await mod.reconcileLocalReminders({
        studentId: sid,
        exams,
        reason: 'notify-exams-refresh'
      })
    }).catch(() => {})

    return {
      success: true,
      total: exams.length,
      upcoming,
      tomorrowCount: tomorrow.length
    }
  } catch (error) {
    return {
      success: false,
      total: 0,
      upcoming: [],
      tomorrowCount: 0,
      error: toSafeText((error as Error | undefined)?.message || error || t('notify.error.examsCheck'))
    }
  }
}

const getTomorrowKeyForState = (): string => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() + 1)
  return toDayKey(date)
}

export interface ClassReminderResult extends CheckResult {
  enabled: boolean
  totalToday: number
  triggered: number
  leadMinutes?: number
  currentWeek?: number
  nextCourse?: unknown
  reason?: string
}

const checkClassReminder = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[],
  scheduleResult: ScheduleRefreshResult | null,
  isCurrent = () => true
): Promise<ClassReminderResult> => {
  const sid = toSafeText(studentId)
  // E3 #1023：教师课前提醒走 local_reminder_scheduler 的教师分支，不消费学生课表。
  if (isTeacherNotificationContext()) {
    return { success: true, enabled: false, totalToday: 0, triggered: 0, reason: 'teacher-scope' }
  }
  if (!sid) {
    return {
      success: false,
      enabled: false,
      totalToday: 0,
      triggered: 0,
      reason: 'missing-student-id'
    }
  }

  if (!settings.enableClassReminder) {
    return {
      success: true,
      enabled: false,
      totalToday: 0,
      triggered: 0
    }
  }

  const semesterHint = toSafeText(scheduleResult?.semester)
  const payload = getSchedulePayloadForReminder(sid, semesterHint)
  const courses: Array<Record<string, unknown>> = Array.isArray(payload?.data)
    ? (payload.data as Array<Record<string, unknown>>).slice()
    : []
  const semesterForCustom = toSafeText(payload?.meta?.semester || semesterHint)
  if (semesterForCustom) {
    try {
      const customRes = await axios.post(
        toApiUrl('/v2/schedule/custom/list'),
        { student_id: sid, semester: semesterForCustom },
        { timeout: getRequestTimeoutMs() }
      )
      const customData = (customRes?.data ?? null) as {
        success?: boolean
        data?: unknown
      } | null
      if (customData?.success && Array.isArray(customData?.data)) {
        courses.push(
          ...(customData.data as Array<Record<string, unknown>>).map((item) => ({
            ...item,
            is_custom: true
          }))
        )
      }
    } catch {
      // ignore custom fetch error
    }
  }
  if (!isCurrent()) return { success: false, enabled: false, totalToday: 0, triggered: 0, reason: 'session-changed' }
  const currentWeek =
    toPositiveInt(payload?.meta?.current_week, 0) ||
    toPositiveInt(readJSON<{ current_week?: number }>('hbu_schedule_meta', {})?.current_week, 1) ||
    1
  // Issue #871：通知中心课前提醒与课表页消费同一份有效课表——
  // 已移除（整学期/按周）的教务课程不再触发提醒；自定义课程不受可见性影响。
  const visibleCourses = filterVisibleOfficialCourses(sid, semesterForCustom, courses)
  const weekday = getTodayWeekday()
  const leadMinutes = Math.min(120, Math.max(5, Number(settings.classLeadMinutes || 30)))
  const todayKey = toDayKey(new Date())
  const todayClasses = getMergedTodayClasses(visibleCourses, currentWeek, weekday)
  const candidates = toCourseReminderItems(todayClasses, leadMinutes)
  const nowMinute = getCurrentMinutePrecise()
  const nextUpcomingCourse =
    todayClasses
      .filter((course) => Number.isFinite(course?.startMinutes) && (course?.startMinutes || 0) >= nowMinute)
      .sort((a, b) => a.startPeriod - b.startPeriod)[0] || null

  const stateKey = classReminderStateKeyFor(sid)
  const state = readJSON<{ day?: string; sent_ids?: unknown[] }>(stateKey, {})
  const sentIds = state?.day === todayKey && Array.isArray(state?.sent_ids)
    ? state.sent_ids.map((item) => toSafeText(item)).filter(Boolean)
    : []
  const sentSet = new Set(sentIds)
  const toNotify = candidates.filter((item) => !sentSet.has(item.id))

  toNotify.forEach((item) => {
    const suffix = item.teacher ? tf('reminder.class.withTeacher', { teacher: item.teacher }) : ''
    const leadText = item.minsUntilStart > 0 ? tf('notify.class.inMinutes', { n: item.minsUntilStart }) : t('notify.class.soon')
    queue.push({
      title: t('reminder.class.title'),
      body: tf('notify.class.foregroundBody', {
        lead: leadText,
        course: item.name,
        clock: item.startClock,
        room: item.room,
        teacher: suffix
      }),
      targetView: 'schedule'
    })
  })

  const nextCourse = candidates[0] || null
  const nextIds = [...sentSet, ...toNotify.map((item) => item.id)]
  writeJSON(stateKey, {
    day: todayKey,
    sent_ids: nextIds.slice(-120),
    updated_at: nowIso()
  })

  pushDebugLog(
    'Notify',
    `class reminder check done total=${todayClasses.length} trigger=${toNotify.length} lead=${leadMinutes}min`,
    'debug',
    {
      semester: semesterHint,
      currentWeek,
      weekday
    }
  )

  const nextCourseItem = nextUpcomingCourse || nextCourse
  return {
    success: true,
    enabled: true,
    totalToday: todayClasses.length,
    triggered: toNotify.length,
    leadMinutes,
    currentWeek,
    nextCourse: nextCourseItem
      ? {
          name: toSafeText(nextCourseItem?.name || ''),
          room: toSafeText(nextCourseItem?.room || ''),
          teacher: toSafeText(nextCourseItem?.teacher || ''),
          startClock: toSafeText(nextCourseItem?.startClock || ''),
          minsUntilStart: Number.isFinite(Number(nextCourseItem?.minsUntilStart))
            ? Number(nextCourseItem?.minsUntilStart)
            : Math.max(0, Math.floor(Number(nextCourseItem?.startMinutes || nowMinute) - nowMinute))
        }
      : null
  }
}

export {
  syncWidgetData,
  refreshScheduleSilently,
  checkGrades,
  checkExams,
  checkElectricityTeacherSafe as checkElectricity,
  checkClassReminder,
  sendQueuedNotifications
}
