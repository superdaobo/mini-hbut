/**
 * cloud_sync：云同步编排的真实 TypeScript 实现。
 * 配置在 ./cloud_sync_config.ts，状态在 ./cloud_sync_state.ts，
 * 传输在 ./cloud_sync_transport.ts，负载在 ./cloud_sync_payload.ts，
 * 云端应用在 ./cloud_sync_apply.ts，存储/工具在 ./cloud_sync_storage.ts，
 * 学业快照在 ./cloud_sync_snapshot.ts。
 */
import {
  applyAcademicFromCloud,
  applySettingsFromCloud,
  replaceCustomCourses,
  replacePersonalEvents
} from './cloud_sync_apply.js'
import type { AcademicApplyResult } from './cloud_sync_apply.js'
import { getCloudSyncRuntimeConfig } from './cloud_sync_config.js'
import { mergePersonalEventsForLogin, recordSyncedPersonalEvents } from './cloud_sync_events.js'
import { mergeCustomCourseSemesters } from './cloud_sync_snapshot.js'
import {
  buildAutoUploadSignature,
  buildSyncPayload,
  primeAcademicCaches,
  resolveAutoUploadReason
} from './cloud_sync_payload.js'
import {
  commitCloudSyncResult,
  getCloudSyncCooldownState
} from './cloud_sync_state.js'
import type { CloudSyncResult } from './cloud_sync_state.js'
import {
  CLOUD_SYNC_BOOTSTRAP_PREFIX,
  ensureDeviceId,
  fetchPersonalEventSnapshot,
  isValidStudentId,
  makeStudentKey,
  normalizePersonalEventSnapshot,
  readAutoUploadMeta,
  setLastSuccessTs,
  toSafeText,
  writeAutoUploadMeta
} from './cloud_sync_storage.js'
import { asRecord, requestCloudSync } from './cloud_sync_transport.js'
import { pushDebugLog } from './debug_logger'
import { capturePrivacySession, onPrivacyChange, setPrivacyAccount } from './privacy_options'
import { NOTIFY_SNAPSHOT_EVENT } from './notify_center'
import {
  SCHEDULE_EVENT_CHANGED_EVENT,
  type ScheduleEventChangedDetail
} from './schedule_event_signal'
import { replaceScheduleVisibilityFromCloud } from './schedule_visibility'

export interface CloudSyncUploadInput {
  studentId?: string | null
  reason?: string
  force?: boolean
  latestGrades?: unknown[]
  includeCustomCourses?: boolean
  includePersonalEvents?: boolean
  includeAcademic?: boolean
  includeSettings?: boolean
  skipCooldownRecord?: boolean
}

export interface CloudSyncDownloadInput {
  studentId?: string | null
  reason?: string
  force?: boolean
  applySettings?: boolean
  applyCustomCourses?: boolean
  applyPersonalEvents?: boolean
  applyAcademic?: boolean
  skipCooldownRecord?: boolean
  reconcilePersonalEvents?: boolean
}

export interface AutoCloudSyncInput {
  studentId?: string | null
  latestGrades?: unknown[]
  reason?: string
  skipDownload?: boolean
}

const extractCloudData = (response: unknown): Record<string, unknown> | null => {
  if (!response || typeof response !== 'object') return null
  const raw = response as Record<string, unknown>
  if (raw?.data && typeof raw.data === 'object') return raw.data as Record<string, unknown>
  return raw
}

// 运行时以同步 watch 切换账号，包括登出、恢复和 A → B → A。
export const setCloudSyncActiveAccount = setPrivacyAccount

const disabledSyncResult = (): CloudSyncResult => ({
  success: false, reason: 'privacy-disabled', error: '云同步未开启，请先在隐私与数据中开启'
})

const inactiveSyncResult = (): CloudSyncResult => ({ success: false, reason: 'session-changed' })

export const runCloudSyncUpload = async (
  input: CloudSyncUploadInput = {}
): Promise<CloudSyncResult> => {
  const {
    studentId,
    reason = 'manual',
    force = false,
    latestGrades = [],
    includeCustomCourses = true,
    includePersonalEvents = true,
    includeAcademic = true,
    includeSettings = true,
    skipCooldownRecord = false
  } = input || {}
  const sid = toSafeText(studentId)
  const safeReason = toSafeText(reason) || 'manual'
  if (!sid) {
    const output: CloudSyncResult = { success: false, error: '学号为空，无法上传云同步' }
    commitCloudSyncResult(studentId, 'upload', { ...output, reason: safeReason })
    return output
  }
  if (!isValidStudentId(sid)) {
    const output: CloudSyncResult = { success: false, error: '云同步仅支持有效学号账号' }
    commitCloudSyncResult(sid, 'upload', { ...output, reason: safeReason })
    return output
  }
  const session = capturePrivacySession('cloudSync', sid)
  if (!session) return disabledSyncResult()
  const { isCurrent } = session
  const cfg = getCloudSyncRuntimeConfig()
  if (!cfg.enabled) {
    const output: CloudSyncResult = { success: false, error: '云同步未启用或未配置服务地址' }
    commitCloudSyncResult(sid, 'upload', { ...output, reason: safeReason })
    return output
  }

  if (!force) {
    const cooldown = getCloudSyncCooldownState(sid, 'upload')
    if (cooldown.blocked) {
      const output: CloudSyncResult = {
        success: false,
        cooldown: true,
        remainingMs: cooldown.remainingMs,
        error: '同步冷却中'
      }
      commitCloudSyncResult(sid, 'upload', { ...output, reason: safeReason })
      return output
    }
  }

  pushDebugLog('CloudSync', `开始上传 student=${sid} reason=${safeReason}`, 'info')
  try {
    pushDebugLog(
      'CloudSync',
      `上传内容 settings=${includeSettings ? 1 : 0} academic=${includeAcademic ? 1 : 0} custom=${includeCustomCourses ? 1 : 0} events=${includePersonalEvents ? 1 : 0}`,
      'debug'
    )
    const payloadResult = await buildSyncPayload(sid, {
      isCurrent,
      latestGrades,
      includeCustomCourses,
      includePersonalEvents,
      includeAcademic,
      includeSettings
    })
    if (!isCurrent()) return inactiveSyncResult()
    const payload = payloadResult?.payload || {}
    const customCoursesMode = includeCustomCourses ? 'replace' : 'preserve'
    pushDebugLog(
      'CloudSync',
      `上传策略 custom_mode=${customCoursesMode}`,
      'debug'
    )
    const body = {
      student_id: sid,
      device_id: ensureDeviceId(),
      reason: safeReason,
      payload,
      client_version: toSafeText(asRecord(payload?.client).version),
      client_time: Date.now(),
      secret_ref: cfg.secretRef,
      sections: {
        settings: includeSettings === true,
        academic: includeAcademic === true,
        custom_courses: includeCustomCourses === true,
        personal_events: includePersonalEvents === true
      },
      custom_courses_mode: customCoursesMode
    }
    const response = await requestCloudSync('/upload', {
      method: 'POST',
      body,
      session,
      config: cfg
    })
    if (!isCurrent()) return inactiveSyncResult()
    if (includePersonalEvents && Array.isArray(payload.events)) {
      await recordSyncedPersonalEvents(sid, payload.events, isCurrent)
      if (!isCurrent()) return inactiveSyncResult()
    }
    const uploadedAt = Date.now()
    if (!skipCooldownRecord) {
      setLastSuccessTs(sid, 'upload', uploadedAt)
    }
    pushDebugLog('CloudSync', `上传成功 student=${sid}`, 'info')
    const output: CloudSyncResult = {
      success: true,
      response,
      uploadedAt
    }
    commitCloudSyncResult(sid, 'upload', {
      ...output,
      reason: safeReason,
      includeCustomCourses,
      includePersonalEvents,
      personalEventCount: payloadResult.personalEventCount,
      customCoursesMode
    })
    return output
  } catch (error) {
    if (!isCurrent()) return inactiveSyncResult()
    const errorText = String((error as Error | undefined)?.message || error || '云上传失败')
    commitCloudSyncResult(sid, 'upload', {
      success: false,
      reason: safeReason,
      error: errorText,
      includeCustomCourses,
      includePersonalEvents
    })
    pushDebugLog('CloudSync', `上传失败 student=${sid}`, 'warn', error)
    throw error
  }
}

export const runCloudSyncDownload = async (
  input: CloudSyncDownloadInput = {}
): Promise<CloudSyncResult> => {
  const {
    studentId,
    reason = 'manual',
    force = false,
    applySettings = true,
    applyCustomCourses = true,
    applyPersonalEvents = true,
    applyAcademic = true,
    skipCooldownRecord = false,
    reconcilePersonalEvents = false
  } = input || {}
  const sid = toSafeText(studentId)
  const safeReason = toSafeText(reason) || 'manual'
  if (!sid) {
    const output: CloudSyncResult = { success: false, error: '学号为空，无法下载云同步' }
    commitCloudSyncResult(studentId, 'download', {
      ...output,
      reason: safeReason,
      applyCustomCourses,
      applyPersonalEvents
    })
    return output
  }
  if (!isValidStudentId(sid)) {
    const output: CloudSyncResult = { success: false, error: '云同步仅支持有效学号账号' }
    commitCloudSyncResult(sid, 'download', {
      ...output,
      reason: safeReason,
      applyCustomCourses,
      applyPersonalEvents
    })
    return output
  }
  const session = capturePrivacySession('cloudSync', sid)
  if (!session) return disabledSyncResult()
  const { isCurrent } = session
  const cfg = getCloudSyncRuntimeConfig()
  if (!cfg.enabled) {
    const output: CloudSyncResult = { success: false, error: '云同步未启用或未配置服务地址' }
    commitCloudSyncResult(sid, 'download', {
      ...output,
      reason: safeReason,
      applyCustomCourses,
      applyPersonalEvents
    })
    return output
  }

  if (!force) {
    const cooldown = getCloudSyncCooldownState(sid, 'download')
    if (cooldown.blocked) {
      const output: CloudSyncResult = {
        success: false,
        cooldown: true,
        remainingMs: cooldown.remainingMs,
        error: '同步冷却中'
      }
      commitCloudSyncResult(sid, 'download', {
        ...output,
        reason: safeReason,
        applyCustomCourses,
        applyPersonalEvents
      })
      return output
    }
  }

  pushDebugLog('CloudSync', `开始下载 student=${sid} reason=${safeReason}`, 'info')
  try {
    const query = new URLSearchParams({
      student_id: sid,
      reason: safeReason,
      device_id: ensureDeviceId(),
      secret_ref: cfg.secretRef
    }).toString()
    const response = await requestCloudSync(`/download?${query}`, {
      method: 'GET',
      session,
      config: cfg
    })
    if (!isCurrent()) return inactiveSyncResult()
    const data = extractCloudData(response)
    if (data?.sid && toSafeText(data.sid) !== sid) throw new Error('云端快照账号不匹配')
    if (!data) {
      const now = Date.now()
      if (!skipCooldownRecord) {
        setLastSuccessTs(sid, 'download', now)
      }
      const bootstrapKey = makeStudentKey(CLOUD_SYNC_BOOTSTRAP_PREFIX, sid)
      if (bootstrapKey) {
        localStorage.setItem(bootstrapKey, String(now))
      }
      pushDebugLog('CloudSync', `下载成功但云端为空 student=${sid}`, 'info')
      const output: CloudSyncResult = {
        success: true,
        empty: true,
        response
      }
      commitCloudSyncResult(sid, 'download', {
        ...output,
        reason: safeReason,
        applyCustomCourses,
        applyPersonalEvents
      })
      return output
    }

    let settingResult = { app: false, ui: false, font: false }
    let customResult = { deleted: 0, added: 0, semesters: 0 }
    let personalEventResult = { replaced: 0, applied: false }
    let scheduleVisibilityApplied = false
    let academicResult: AcademicApplyResult = {
      gradesCached: false,
      rankingCached: false,
      personalInfoCached: false,
      scheduleMetaApplied: false,
      scheduleCacheWrites: 0,
      scheduleSemesters: []
    }
    if (applySettings) {
      settingResult = await applySettingsFromCloud(data?.settings, isCurrent)
      if (!isCurrent()) return inactiveSyncResult()
    }
    if (applyCustomCourses) {
      const hasCoursesSection = Object.prototype.hasOwnProperty.call(data || {}, 'courses')
      if (!hasCoursesSection) {
        pushDebugLog('CloudSync', `下载跳过自定义课表应用 student=${sid} reason=missing-courses-section`, 'info')
      } else {
        const remoteCourseMap = mergeCustomCourseSemesters(
          (data?.courses as Record<string, unknown> | undefined)?.by_semester
        )
        if (Object.keys(remoteCourseMap).length === 0) {
          pushDebugLog('CloudSync', `下载跳过自定义课表应用 student=${sid} reason=empty-courses-map`, 'info')
        } else {
          customResult = await replaceCustomCourses(sid, remoteCourseMap, isCurrent)
          if (!isCurrent()) return inactiveSyncResult()
        }
      }
    }
    if (applyPersonalEvents) {
      const hasEventsSection = Object.prototype.hasOwnProperty.call(data || {}, 'events')
      if (!hasEventsSection) {
        // schema v4 及更早 payload 没有 events：字段缺失 = 未同步该领域，必须保留本地。
        pushDebugLog('CloudSync', `下载跳过个人日程应用 student=${sid} reason=missing-events-section`, 'info')
      } else if (!Array.isArray(data?.events)) {
        // section 存在但损坏时宁可失败，也不能误解释为空数组后清空本地。
        throw new Error('云端个人日程数据格式无效')
      } else if (reconcilePersonalEvents) {
        const remote = normalizePersonalEventSnapshot(data.events)
        // 本地变更可能和网络下载并发，替换条件在数据库事务中判定。
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const local = await fetchPersonalEventSnapshot(sid)
          if (!isCurrent()) return inactiveSyncResult()
          const merged = await mergePersonalEventsForLogin(sid, local.events, remote)
          if (!isCurrent()) return inactiveSyncResult()
          if (!merged.changed) break
          if (!local.revision) throw new Error('当前运行时无法安全合并个人日程')
          const restored = await replacePersonalEvents(sid, merged.events, local.revision)
          if (!isCurrent()) return inactiveSyncResult()
          if (!restored.conflict) {
            personalEventResult = { replaced: restored.replaced, applied: true }
            break
          }
          if (attempt === 1) throw new Error('本地日程正在变更，已延后自动合并')
        }
        await recordSyncedPersonalEvents(sid, remote, isCurrent)
      } else {
        const restored = await replacePersonalEvents(sid, data.events)
        if (!isCurrent()) return inactiveSyncResult()
        personalEventResult = { ...restored, applied: true }
        await recordSyncedPersonalEvents(sid, data.events, isCurrent)
      }
    }
    if (!isCurrent()) return inactiveSyncResult()
    const hasVisibilitySection = Object.prototype.hasOwnProperty.call(data || {}, 'schedule_visibility')
    if (!hasVisibilitySection) {
      // 旧版云数据没有这一领域：字段缺失 = 未同步，必须保留本机已有隐藏状态。
      pushDebugLog('CloudSync', `下载跳过课表可见性应用 student=${sid} reason=missing-schedule-visibility-section`, 'info')
    } else {
      scheduleVisibilityApplied = replaceScheduleVisibilityFromCloud(sid, data.schedule_visibility)
      if (!scheduleVisibilityApplied) {
        throw new Error('云端课表可见性数据格式无效')
      }
    }

    if (applyAcademic) {
      academicResult = applyAcademicFromCloud(sid, data?.academic)
    }

    const successAt = Date.now()
    if (!skipCooldownRecord) {
      setLastSuccessTs(sid, 'download', successAt)
    }
    const bootstrapKey = makeStudentKey(CLOUD_SYNC_BOOTSTRAP_PREFIX, sid)
    if (bootstrapKey) {
      localStorage.setItem(bootstrapKey, String(successAt))
    }
    pushDebugLog(
      'CloudSync',
      `下载成功 student=${sid} add=${customResult.added} del=${customResult.deleted} events=${personalEventResult.replaced} schedule=${academicResult.scheduleCacheWrites}`,
      'info'
    )
    const output: CloudSyncResult = {
      success: true,
      response,
      settingsApplied: settingResult,
      customCoursesApplied: customResult,
      personalEventsApplied: personalEventResult,
      scheduleVisibilityApplied,
      academicApplied: academicResult
    }
    commitCloudSyncResult(sid, 'download', {
      ...output,
      reason: safeReason,
      applyCustomCourses,
      applyPersonalEvents
    })
    return output
  } catch (error) {
    if (!isCurrent()) return inactiveSyncResult()
    const errorText = String((error as Error | undefined)?.message || error || '云下载失败')
    commitCloudSyncResult(sid, 'download', {
      success: false,
      reason: safeReason,
      error: errorText,
      applyCustomCourses,
      applyPersonalEvents
    })
    pushDebugLog('CloudSync', `下载失败 student=${sid}`, 'warn', error)
    throw error
  }
}

const hasBootstrapDone = (studentId: unknown): boolean => {
  const key = makeStudentKey(CLOUD_SYNC_BOOTSTRAP_PREFIX, studentId)
  if (!key) return true
  return !!toSafeText(localStorage.getItem(key))
}

const autoCloudSyncInFlight: {
  studentId: string
  session: number
  promise: Promise<CloudSyncResult & { download?: CloudSyncResult | null; upload?: CloudSyncResult | null }> | null
} = {
  studentId: '',
  session: -1,
  promise: null
}
const reconciledEventStudents = new Set<string>()
onPrivacyChange('cloudSync', () => reconciledEventStudents.clear())

export const runAutoCloudSyncAfterLogin = async (
  input: AutoCloudSyncInput = {}
): Promise<CloudSyncResult & { download?: CloudSyncResult | null; upload?: CloudSyncResult | null }> => {
  const { studentId, latestGrades = [], reason = 'auto-login', skipDownload = false } = input || {}
  const sid = toSafeText(studentId)
  if (!sid) return { success: false, reason: 'missing-student' }
  if (!isValidStudentId(sid)) {
    pushDebugLog('CloudSync', `跳过自动云同步：学号格式无效 sid=${sid}`, 'warn')
    return { success: false, reason: 'invalid-student' }
  }

  const privacy = capturePrivacySession('cloudSync', sid)
  if (!privacy) return disabledSyncResult()
  const { version: session, isCurrent } = privacy
  if (autoCloudSyncInFlight.promise && autoCloudSyncInFlight.studentId === sid &&
      autoCloudSyncInFlight.session === session) {
    pushDebugLog('CloudSync', `自动同步已在进行中，复用当前任务 sid=${sid}`, 'debug')
    return autoCloudSyncInFlight.promise
  }

  const task = (async (): Promise<CloudSyncResult & {
    download?: CloudSyncResult | null
    upload?: CloudSyncResult | null
  }> => {
    const summary: {
      download: CloudSyncResult | null
      upload: CloudSyncResult | null
    } = {
      download: null,
      upload: null
    }

    if (!skipDownload) {
      reconciledEventStudents.delete(sid)
      try {
        summary.download = await runCloudSyncDownload({
          studentId: sid,
          reason: hasBootstrapDone(sid) ? 'auto-login-settings' : 'auto-new-device-settings',
          force: true,
          applySettings: true,
          applyCustomCourses: false,
          applyPersonalEvents: true,
          applyAcademic: true,
          skipCooldownRecord: true,
          reconcilePersonalEvents: true
        })
        if (!isCurrent()) return { ...inactiveSyncResult(), ...summary }
        if (summary.download.success) reconciledEventStudents.add(sid)
      } catch (error) {
        summary.download = { success: false, error: String((error as Error | undefined)?.message || error) }
        pushDebugLog('CloudSync', `自动下载失败 student=${sid}`, 'warn', error)
      }
    }

    if (!isCurrent() || !reconciledEventStudents.has(sid)) {
      // 不能假定旧服务会局部更新快照。下载失败时跳过整次上传。
      return { success: false, ...summary }
    }

    try {
      const syncedGrades = await primeAcademicCaches(sid, latestGrades, {
        isCurrent,
        skipSemesterRankingWarmup: true
      })
      if (!isCurrent()) return { ...inactiveSyncResult(), ...summary }
      const uploadSignature = await buildAutoUploadSignature(sid, syncedGrades, isCurrent)
      if (!isCurrent()) return { ...inactiveSyncResult(), ...summary }
      const uploadReason = resolveAutoUploadReason(readAutoUploadMeta(sid), uploadSignature, reason)
      writeAutoUploadMeta(sid, {
        lastAutoResyncReason: uploadReason.recentReason,
        pendingUploadVersion: uploadSignature.version,
        pendingUploadSignature: uploadSignature.signature
      })
      summary.upload = await runCloudSyncUpload({
        studentId: sid,
        reason: uploadReason.reason,
        force: true,
        latestGrades: syncedGrades,
        includeCustomCourses: false,
        includePersonalEvents: true,
        includeAcademic: true,
        includeSettings: true,
        skipCooldownRecord: true
      })
      if (!isCurrent()) return { ...inactiveSyncResult(), ...summary }
      if (summary.upload?.success) {
        writeAutoUploadMeta(sid, {
          lastUploadVersion: uploadSignature.version,
          lastUploadSignature: uploadSignature.signature,
          lastAutoResyncReason: uploadReason.recentReason,
          lastAutoUploadAt: summary.upload.uploadedAt || Date.now()
        })
      }
    } catch (error) {
      summary.upload = { success: false, error: String((error as Error | undefined)?.message || error) }
      pushDebugLog('CloudSync', `自动上传失败 student=${sid}`, 'warn', error)
    }

    return {
      success: !!summary.upload?.success || !!summary.download?.success,
      ...summary
    }
  })()

  autoCloudSyncInFlight.studentId = sid
  autoCloudSyncInFlight.session = session
  autoCloudSyncInFlight.promise = task
  try {
    return await task
  } finally {
    if (autoCloudSyncInFlight.promise === task) {
      autoCloudSyncInFlight.promise = null
      autoCloudSyncInFlight.studentId = ''
    }
  }
}

let notifyAutoUploadListenerInstalled = false

const installNotifyAutoUploadListener = (): void => {
  if (notifyAutoUploadListenerInstalled || typeof window === 'undefined') return
  window.addEventListener(NOTIFY_SNAPSHOT_EVENT, (event) => {
    const detail = (event as CustomEvent)?.detail as Record<string, unknown> | undefined
    const sid = toSafeText(
      detail?.studentId ||
      detail?.student_id ||
      localStorage.getItem('hbu_username') ||
      localStorage.getItem('hbu_student_id')
    )
    if (!sid || !isValidStudentId(sid)) return
    runAutoCloudSyncAfterLogin({
      studentId: sid,
      reason: 'auto-signature-change',
      skipDownload: true
    }).catch((error) => {
      pushDebugLog('CloudSync', `通知快照触发自动上传失败 student=${sid}`, 'warn', error)
    })
  })
  notifyAutoUploadListenerInstalled = true
}

installNotifyAutoUploadListener()

let scheduleEventAutoUploadListenerInstalled = false

const installScheduleEventAutoUploadListener = (): void => {
  if (scheduleEventAutoUploadListenerInstalled || typeof window === 'undefined') return
  window.addEventListener(SCHEDULE_EVENT_CHANGED_EVENT, (event) => {
    const detail = (event as CustomEvent<ScheduleEventChangedDetail>)?.detail
    // 云下载 replace-all 会广播给 Dashboard/Reminder 刷新，但不能立刻反向触发上传。
    if (detail?.reason === 'cloud-restore') return
    const sid = toSafeText(detail?.studentId)
    if (!sid || !isValidStudentId(sid)) return
    runAutoCloudSyncAfterLogin({
      studentId: sid,
      reason: 'auto-signature-change',
      skipDownload: true
    }).catch((error) => {
      pushDebugLog('CloudSync', `个人日程变更触发自动上传失败 student=${sid}`, 'warn', error)
    })
  })
  scheduleEventAutoUploadListenerInstalled = true
}

installScheduleEventAutoUploadListener()

// 供测试与辅助模块复用
export {
  REMOTE_CONFIG_SNAPSHOT_KEY,
  CLOUD_SYNC_DEVICE_ID_KEY,
  CLOUD_SYNC_LAST_SUCCESS_PREFIX,
  CLOUD_SYNC_LAST_UPLOAD_SUCCESS_PREFIX,
  CLOUD_SYNC_LAST_DOWNLOAD_SUCCESS_PREFIX,
  CLOUD_SYNC_BOOTSTRAP_PREFIX,
  CLOUD_SYNC_STATUS_PREFIX,
  CLOUD_SYNC_AUTO_UPLOAD_META_PREFIX,
  hashText
} from './cloud_sync_storage.js'

export { normalizeGradeItem, normalizeExamItem } from './cloud_sync_snapshot.js'

// 保持模块导出面兼容：类型与事件常量转发自拆分后的子模块
export type { CloudSyncRuntimeConfig } from './cloud_sync_config.js'
export { getCloudSyncRuntimeConfig } from './cloud_sync_config.js'
export type { CloudSyncCooldownState, CloudSyncLocalStatus, CloudSyncResult } from './cloud_sync_state.js'
export {
  CLOUD_SYNC_UPDATED_EVENT,
  clearCloudSyncDownloadSummary,
  getCloudSyncCooldownState,
  getCloudSyncLocalStatus,
  getLatestCloudSyncDownload,
  resetCloudSyncCooldownForSession
} from './cloud_sync_state.js'
