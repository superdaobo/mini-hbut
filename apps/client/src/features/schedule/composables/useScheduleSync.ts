/**
 * 课表领域 - 云端同步组合式函数（上传/下载/冷却/事件监听）。
 * 原内联于 ScheduleView.vue（cloud sync 相关），拆分后行为一致。
 */
import { computed, ref } from 'vue'
import {
  getCloudSyncCooldownState,
  getLatestCloudSyncDownload,
  runCloudSyncDownload,
  runCloudSyncUpload
} from '../../../utils/cloud_sync.js'
import { showToast } from '../../../utils/toast'
import { capturePrivacySession } from '../../../utils/privacy_options'
import { formatCooldownText } from '../utils/formatters'
import type { ScheduleConfirmDialog } from './useConfirmDialog'
import type { ScheduleData } from './useScheduleData'
import type { ScheduleEditor } from './useScheduleEditor'
import type { ScheduleSemester } from './useScheduleSemester'

export interface ScheduleSyncOptions {
  props: any
  data: ScheduleData
  semester: ScheduleSemester
  editor: ScheduleEditor
  confirmDialog: ScheduleConfirmDialog
  /** 云下载真正应用了个人日程快照后，刷新当前周 Event Grid。 */
  onPersonalEventsChanged?: () => Promise<void> | void
}

export const useScheduleSync = (options: ScheduleSyncOptions) => {
  const { props, data, semester, editor, confirmDialog, onPersonalEventsChanged } = options
  const { askConfirm } = confirmDialog

  const syncUploading = ref(false)
  const syncDownloading = ref(false)
  const syncUploadCooldownMs = ref(0)
  const syncDownloadCooldownMs = ref(0)
  const syncStatusText = ref('')
  let syncCooldownTimer: number | null = null
  const readInitialCloudDownloadState = () => {
    const sid = String(props.studentId || '').trim()
    const summary = sid ? getLatestCloudSyncDownload(sid) : null
    return {
      revision: summary?.revision ?? 0,
      updatedAt: summary?.updatedAt ?? 0,
      personalEventsRevision: summary?.personalEventsRevision ?? 0
    }
  }
  const initialDownload = readInitialCloudDownloadState()
  let lastAppliedCloudDownloadRevision = initialDownload.revision
  let lastAppliedCloudDownloadAt = initialDownload.updatedAt
  let lastAppliedPersonalEventsRevision = initialDownload.personalEventsRevision
  let pendingReactivationSync: Promise<void> | null = null

  const syncUploadCooldownText = computed(() => formatCooldownText(syncUploadCooldownMs.value))
  const syncDownloadCooldownText = computed(() => formatCooldownText(syncDownloadCooldownMs.value))

  const refreshCloudSyncCooldown = () => {
    const sid = String(props.studentId || '').trim()
    if (!sid) {
      syncUploadCooldownMs.value = 0
      syncDownloadCooldownMs.value = 0
      return
    }
    const uploadState = getCloudSyncCooldownState(sid, 'upload')
    const downloadState = getCloudSyncCooldownState(sid, 'download')
    syncUploadCooldownMs.value = Math.max(0, Number(uploadState.remainingMs || 0))
    syncDownloadCooldownMs.value = Math.max(0, Number(downloadState.remainingMs || 0))
  }

  const clearCloudSyncCooldownTimer = () => {
    if (!syncCooldownTimer) return
    window.clearInterval(syncCooldownTimer)
    syncCooldownTimer = null
  }

  const ensureCloudSyncCooldownTimer = () => {
    clearCloudSyncCooldownTimer()
    syncCooldownTimer = window.setInterval(() => {
      refreshCloudSyncCooldown()
    }, 1000)
  }

  const markCloudDownloadApplied = (
    summary: { revision?: number; updatedAt?: number; personalEventsRevision?: number } | null,
    { scheduleApplied = true, personalEventsApplied = false } = {}
  ) => {
    if (!summary) return
    if (scheduleApplied) {
      const rev = Number(summary.revision || 0)
      const ts = Number(summary.updatedAt || 0)
      if (rev > lastAppliedCloudDownloadRevision) lastAppliedCloudDownloadRevision = rev
      if (ts > lastAppliedCloudDownloadAt) lastAppliedCloudDownloadAt = ts
    }
    if (personalEventsApplied) {
      const evRev = Number(summary.personalEventsRevision || 0)
      if (evRev > lastAppliedPersonalEventsRevision) {
        lastAppliedPersonalEventsRevision = evRev
      }
    }
  }

  /** 云下载完成后刷新课表视图与个人日程（两者解耦，互不阻断，并独立回报各自成功水线） */
  const refreshScheduleAfterCloudDownload = async (
    syncResult: any = {},
    onProgress?: (progress: { scheduleRefreshed: boolean; personalEventsRefreshed: boolean }) => void
  ) => {
    const sem = String(semester.semester.value || semester.semesterDraft.value || '').trim()
    const shouldRefreshPersonalEvents = syncResult?.personalEventsApplied?.applied === true
    let scheduleError: unknown = null
    let personalError: unknown = null
    let scheduleRefreshed = false

    if (sem) {
      try {
        const downloadedSemesters = Array.isArray(syncResult?.academicApplied?.scheduleSemesters)
          ? syncResult.academicApplied.scheduleSemesters.map((item: any) => String(item || '').trim()).filter(Boolean)
          : []
        const shouldRefreshSchedule = downloadedSemesters.length === 0 || downloadedSemesters.includes(sem)
        const hasCached = shouldRefreshSchedule ? data.applyCachedScheduleImmediately(sem) : false
        const customOk = await data.loadCustomCourses(sem)
        const scheduleOk =
          !hasCached && shouldRefreshSchedule ? await data.fetchSchedule(sem) : true
        if ((customOk as unknown) !== false && (scheduleOk as unknown) !== false) {
          scheduleRefreshed = true
        }
      } catch (err) {
        scheduleError = err
      }
    }

    let personalEventsRefreshed = !shouldRefreshPersonalEvents
    if (shouldRefreshPersonalEvents) {
      try {
        await onPersonalEventsChanged?.()
        personalEventsRefreshed = true
      } catch (err) {
        personalError = err
      }
    }

    onProgress?.({ scheduleRefreshed, personalEventsRefreshed })
    if (scheduleError || personalError) {
      throw scheduleError || personalError
    }
    return { scheduleRefreshed, personalEventsRefreshed }
  }

  const handleCloudSyncUpdated = (event: any) => {
    const detail = event?.detail && typeof event.detail === 'object' ? event.detail : {}
    const sid = String(props.studentId || '').trim()
    const targetSid = String(detail?.studentId || '').trim()
    if (!sid || !targetSid || sid !== targetSid) return
    refreshCloudSyncCooldown()
    if (detail?.action !== 'download' || !detail?.success || detail?.empty) return
    if (syncDownloading.value || pendingReactivationSync) return
    const snapshot = getLatestCloudSyncDownload(sid)
    const appliedPersonal = detail?.personalEventsApplied?.applied === true
    void refreshScheduleAfterCloudDownload(detail, (res) => {
      markCloudDownloadApplied(snapshot, {
        scheduleApplied: res.scheduleRefreshed,
        personalEventsApplied: appliedPersonal && res.personalEventsRefreshed
      })
    }).catch((error) => {
      console.warn('[Schedule] cloud sync auto refresh failed:', error)
    })
  }

  /** #1445：课表停用期间移除了全局云同步监听；重新激活时按单调摘要版本号补读课表与个人日程，仅在刷新成功后推进水线 */
  const syncPendingCloudDownloadIfNeeded = () => {
    const sid = String(props.studentId || '').trim()
    if (!sid || syncDownloading.value || pendingReactivationSync) return false
    const latest = getLatestCloudSyncDownload(sid)
    if (!latest) return false
    const hasPendingSchedule =
      latest.revision > 0
        ? latest.revision > lastAppliedCloudDownloadRevision
        : latest.updatedAt > lastAppliedCloudDownloadAt
    const hasPendingPersonalEvents =
      latest.personalEventsRevision > lastAppliedPersonalEventsRevision
    if (!hasPendingSchedule && !hasPendingPersonalEvents) return false

    const syntheticResult = {
      academicApplied: latest.scheduleSemesters
        ? { scheduleSemesters: latest.scheduleSemesters }
        : undefined,
      personalEventsApplied: { applied: hasPendingPersonalEvents }
    }
    pendingReactivationSync = refreshScheduleAfterCloudDownload(syntheticResult, (res) => {
      markCloudDownloadApplied(latest, {
        scheduleApplied: hasPendingSchedule && res.scheduleRefreshed,
        personalEventsApplied: hasPendingPersonalEvents && res.personalEventsRefreshed
      })
    })
      .then(() => undefined)
      .catch((error) => {
        console.warn('[Schedule] cloud sync reactivation refresh failed:', error)
      })
      .finally(() => {
        pendingReactivationSync = null
      })
    return true
  }

  const handleScheduleVisibilityChange = () => {
    if (document.hidden) {
      data.persistScheduleRenderSnapshot('app-hidden')
    }
  }

  const currentSync = (sid: string) => {
    const session = capturePrivacySession('cloudSync', sid)
    if (!session) showToast('云同步未开启，请先在隐私与数据中开启', 'info')
    return session
  }

  const handleCloudSyncUpload = async () => {
    if (!editor.hasValidLoginSession()) {
      await editor.promptLoginRequired()
      return
    }
    const sid = String(props.studentId || '').trim()
    if (!sid || syncUploading.value || syncDownloading.value) return

    const session = currentSync(sid)
    if (!session) return
    refreshCloudSyncCooldown()
    if (syncUploadCooldownMs.value > 0) {
      showToast(`上传冷却中，${syncUploadCooldownText.value}`, 'info')
      return
    }

    const sem = String(semester.semester.value || semester.semesterDraft.value || '').trim()
    const confirmed = await askConfirm({
      title: '确认上传到云端',
      lines: [
        '将覆盖云端已有的自定义课程与个人日程数据。',
        `当前学期：${sem || '未选择学期'}`,
        '确认后将立即执行上传。'
      ],
      confirmText: '确认上传',
      cancelText: '取消',
      danger: true
    })
    if (!confirmed || !session.isCurrent()) return

    syncUploading.value = true
    syncStatusText.value = '正在上传云端备份...'
    try {
      const result = await runCloudSyncUpload({
        studentId: sid,
        reason: 'schedule-manual-upload',
        force: false,
        includeCustomCourses: true,
        includePersonalEvents: true,
        includeAcademic: false,
        includeSettings: false
      })
      if (!result?.success) {
        if (result?.cooldown) {
          syncUploadCooldownMs.value = Number(result.remainingMs || 0)
          showToast(`上传冷却中，${syncUploadCooldownText.value}`, 'info')
        } else {
          showToast(result?.error || '云上传失败', 'error')
        }
        return
      }
      refreshCloudSyncCooldown()
      showToast('云上传完成', 'success')
    } catch (e) {
      showToast(String((e as any)?.message || '云上传失败'), 'error')
    } finally {
      syncUploading.value = false
      syncStatusText.value = ''
    }
  }

  const handleCloudSyncDownload = async () => {
    if (!editor.hasValidLoginSession()) {
      await editor.promptLoginRequired()
      return
    }
    const sid = String(props.studentId || '').trim()
    if (!sid || syncUploading.value || syncDownloading.value) return

    if (!currentSync(sid)) return
    refreshCloudSyncCooldown()
    if (syncDownloadCooldownMs.value > 0) {
      showToast(`下载冷却中，${syncDownloadCooldownText.value}`, 'info')
      return
    }

    syncDownloading.value = true
    syncStatusText.value = '正在下载云端备份并覆盖本地课表与日程...'
    try {
      const result = await runCloudSyncDownload({
        studentId: sid,
        reason: 'schedule-manual-download',
        force: false,
        applySettings: false,
        applyCustomCourses: true,
        applyPersonalEvents: true,
        applyAcademic: false
      })
      if (!result?.success) {
        if (result?.cooldown) {
          syncDownloadCooldownMs.value = Number(result.remainingMs || 0)
          showToast(`下载冷却中，${syncDownloadCooldownText.value}`, 'info')
        } else {
          showToast(result?.error || '云下载失败', 'error')
        }
        return
      }
      const latestDownload = getLatestCloudSyncDownload(sid)
      const applied = await refreshScheduleAfterCloudDownload(result)
      const personalEventsAppliedFlag =
        (result as { personalEventsApplied?: { applied?: boolean } })?.personalEventsApplied
          ?.applied === true
      markCloudDownloadApplied(latestDownload, {
        scheduleApplied: applied.scheduleRefreshed,
        personalEventsApplied: personalEventsAppliedFlag && applied.personalEventsRefreshed
      })
      refreshCloudSyncCooldown()
      if (result?.empty) {
        showToast('云端暂无备份，已记录本次同步', 'info')
      } else {
        showToast('云下载完成，已应用自定义课程与个人日程', 'success')
      }
    } catch (e) {
      showToast(String((e as any)?.message || '云下载失败'), 'error')
    } finally {
      syncDownloading.value = false
      syncStatusText.value = ''
    }
  }

  return {
    syncUploading,
    syncDownloading,
    syncUploadCooldownMs,
    syncDownloadCooldownMs,
    syncStatusText,
    syncUploadCooldownText,
    syncDownloadCooldownText,
    refreshCloudSyncCooldown,
    clearCloudSyncCooldownTimer,
    ensureCloudSyncCooldownTimer,
    refreshScheduleAfterCloudDownload,
    syncPendingCloudDownloadIfNeeded,
    handleCloudSyncUpdated,
    handleScheduleVisibilityChange,
    handleCloudSyncUpload,
    handleCloudSyncDownload
  }
}

export type ScheduleSync = ReturnType<typeof useScheduleSync>
