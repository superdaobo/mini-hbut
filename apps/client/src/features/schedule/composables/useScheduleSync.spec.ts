import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { commitCloudSyncResult } from '../../../utils/cloud_sync_state'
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
})
