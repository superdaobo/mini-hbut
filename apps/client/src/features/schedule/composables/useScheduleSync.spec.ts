import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  clearCloudSyncDownloadSummary,
  commitCloudSyncResult,
  getLatestCloudSyncDownload,
  resetCloudSyncCooldownForSession
} from '../../../utils/cloud_sync_state'
import { useScheduleSync } from './useScheduleSync'

const makeHarness = (studentId = '2510231000') => {
  const onPersonalEventsChanged = vi.fn(async () => {})
  const data = {
    applyCachedScheduleImmediately: vi.fn(() => true),
    loadCustomCourses: vi.fn(async () => {}),
    fetchSchedule: vi.fn(async () => {}),
    persistScheduleRenderSnapshot: vi.fn()
  }
  const sync = useScheduleSync({
    props: { studentId },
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
  afterEach(() => vi.unstubAllGlobals())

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

  it('后台重登录重置冷却后，仍补刷上一次下载更新的日程且摘要不保留备份载荷 (#1445)', async () => {
    const studentId = '2510231001'
    const { sync, onPersonalEventsChanged } = makeHarness(studentId)

    commitCloudSyncResult(studentId, 'download', {
      success: true,
      personalEventsApplied: { applied: true, replaced: 2 },
      backupPayload: { secretCourses: ['不应驻留内存的完整备份'] }
    })

    const summary = getLatestCloudSyncDownload(studentId)
    expect(summary).toBeTruthy()
    expect(summary).not.toHaveProperty('backupPayload')
    expect(summary).not.toHaveProperty('detail')

    resetCloudSyncCooldownForSession(studentId)
    commitCloudSyncResult(studentId, 'download', {
      success: true,
      personalEventsApplied: { applied: false, replaced: 0 }
    })

    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    })
  })

  it('新进程有历史同步记录时，首次后台下载仍补刷更新的日程 (#1445)', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    })
    const studentId = '2510231003'
    const download = {
      success: true,
      applyPersonalEvents: true,
      personalEventsApplied: { applied: true, replaced: 1 }
    }
    commitCloudSyncResult(studentId, 'download', download)
    // 模拟重启，保留持久化记录，丢弃上一进程的内存摘要。
    clearCloudSyncDownloadSummary(studentId)
    expect(getLatestCloudSyncDownload(studentId)?.revision).toBe(0)

    const { sync, onPersonalEventsChanged } = makeHarness(studentId)
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(false)

    commitCloudSyncResult(studentId, 'download', download)
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(onPersonalEventsChanged).toHaveBeenCalledTimes(1)
    })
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

  it('loadCustomCourses 返回 false 时不误推进课表水线，空备份不触发切回无意义重拉 (#1450)', async () => {
    const studentId = '2510231004'
    clearCloudSyncDownloadSummary(studentId)
    const { sync, data } = makeHarness(studentId)

    // 云端空备份不应写入待补刷摘要
    commitCloudSyncResult(studentId, 'download', { success: true, empty: true })
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(false)

    // 真实下载到达，但 loadCustomCourses 返回 false 失败：不得推进水线
    data.loadCustomCourses.mockResolvedValueOnce(false as never)
    commitCloudSyncResult(studentId, 'download', {
      success: true,
      personalEventsApplied: { applied: false, replaced: 0 }
    })
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(data.loadCustomCourses).toHaveBeenCalledTimes(1)
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    // 下次激活必须重新补刷，成功后水线才推进
    data.loadCustomCourses.mockResolvedValueOnce(true as never)
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(true)
    await vi.waitFor(() => {
      expect(data.loadCustomCourses).toHaveBeenCalledTimes(2)
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sync.syncPendingCloudDownloadIfNeeded()).toBe(false)
  })
})
