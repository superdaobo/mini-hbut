import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { clearCloudSyncDownloadSummary, commitCloudSyncResult, getLatestCloudSyncDownload, resetCloudSyncCooldownForSession } from '../../../utils/cloud_sync_state'
import { useScheduleSync } from './useScheduleSync'

const makeHarness = () => {
  const onPersonalEventsChanged = vi.fn(async () => {})
  const data = {
    applyCachedScheduleImmediately: vi.fn(() => true),
    loadCustomCourses: vi.fn(async () => {}),
    fetchSchedule: vi.fn(async () => {}),
    persistScheduleRenderSnapshot: vi.fn()
  }
  const sync = useScheduleSync({
    props: { studentId: '2510231000' },
    data,
    semester: {
      semester: ref('2026-2027-1'),
      semesterDraft: ref('2026-2027-1')
    },
    editor: {
      hasValidLoginSession: () => true,
      promptLoginRequired: vi.fn()
    },
    confirmDialog: {
      askConfirm: vi.fn(async () => true)
    },
    onPersonalEventsChanged
  } as never)
  return { sync, data, onPersonalEventsChanged }
}

describe('useScheduleSync personal-events refresh (#851)', () => {
  it('云下载实际应用个人日程快照后刷新当前周 Event Grid', async () => {
    const { sync, onPersonalEventsChanged } = makeHarness()

    await sync.refreshScheduleAfterCloudDownload({
      personalEventsApplied: { applied: true, replaced: 2 }
    })

    expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
  })

  it('旧云 payload 缺 events section 时不做无意义 Event Grid 刷新', async () => {
    const { sync, onPersonalEventsChanged } = makeHarness()

    await sync.refreshScheduleAfterCloudDownload({
      personalEventsApplied: { applied: false, replaced: 0 }
    })

    expect(onPersonalEventsChanged).not.toHaveBeenCalled()
  })

  it('课表停用期间发生后台云下载合并个人日程后，重新激活时按最新下载记录补刷且不重复触发 (#1445)', async () => {
    const { sync, data, onPersonalEventsChanged } = makeHarness()

    // 停用期间未监听 CLOUD_SYNC_UPDATED_EVENT，直接由后台云同步提交下载结果
    commitCloudSyncResult('2510231000', 'download', {
      success: true,
      reason: 'auto-login-download',
      personalEventsApplied: { applied: true, replaced: 3 }
    })

    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(data.loadCustomCourses).toHaveBeenCalledWith('2026-2027-1')
      expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    })

    // 同一份下载结果已消费，再次激活不重复刷新
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(false)
  })

  it('连续两次云下载中仅前一次更新个人日程时，切回仍会刷新个人日程，且内存摘要不保留备份载荷 (#1445)', async () => {
    clearCloudSyncDownloadSummary('2510231001')
    const onPersonalEventsChanged = vi.fn(async () => {})
    const data = {
      applyCachedScheduleImmediately: vi.fn(() => true),
      loadCustomCourses: vi.fn(async () => {}),
      fetchSchedule: vi.fn(async () => {}),
      persistScheduleRenderSnapshot: vi.fn()
    }
    const sync = useScheduleSync({
      props: { studentId: '2510231001' },
      data,
      semester: {
        semester: ref('2026-2027-1'),
        semesterDraft: ref('2026-2027-1')
      },
      editor: { hasValidLoginSession: () => true, promptLoginRequired: vi.fn() },
      confirmDialog: { askConfirm: vi.fn(async () => true) },
      onPersonalEventsChanged
    } as never)

    commitCloudSyncResult('2510231001', 'download', {
      success: true,
      personalEventsApplied: { applied: true, replaced: 2 },
      backupPayload: { secretCourses: ['不应驻留内存的完整备份'] }
    })
    commitCloudSyncResult('2510231001', 'download', {
      success: true,
      personalEventsApplied: { applied: false, replaced: 0 }
    })

    const summary = getLatestCloudSyncDownload('2510231001') as unknown as Record<string, unknown>
    expect(summary).toBeTruthy()
    expect('backupPayload' in summary).toBe(false)
    expect('detail' in summary).toBe(false)

    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    })

    // 切号/登出重置会清理内存摘要
    resetCloudSyncCooldownForSession('2510231001')
    expect(getLatestCloudSyncDownload('2510231001')).toBeNull()
  })

  it('切回时若学期尚未就绪，仍会先刷新个人日程，且课表水线待学期就绪后再次补刷 (#1445)', async () => {
    clearCloudSyncDownloadSummary('2510231002')
    const semRef = ref('')
    const onPersonalEventsChanged = vi.fn(async () => {})
    const data = {
      applyCachedScheduleImmediately: vi.fn(() => true),
      loadCustomCourses: vi.fn(async () => {}),
      fetchSchedule: vi.fn(async () => {}),
      persistScheduleRenderSnapshot: vi.fn()
    }
    const sync = useScheduleSync({
      props: { studentId: '2510231002' },
      data,
      semester: { semester: semRef, semesterDraft: ref('') },
      editor: { hasValidLoginSession: () => true, promptLoginRequired: vi.fn() },
      confirmDialog: { askConfirm: vi.fn(async () => true) },
      onPersonalEventsChanged
    } as never)

    commitCloudSyncResult('2510231002', 'download', {
      success: true,
      personalEventsApplied: { applied: true, replaced: 1 }
    })

    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(data.loadCustomCourses).not.toHaveBeenCalled()

    // 学期就绪后再次激活，课表补刷生效且不会重复刷个人日程
    semRef.value = '2026-2027-1'
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(data.loadCustomCourses).toHaveBeenCalledWith('2026-2027-1')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(false)
  })
})
