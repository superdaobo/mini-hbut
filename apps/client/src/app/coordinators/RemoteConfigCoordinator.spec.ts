import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemoteConfigCoordinator } from './RemoteConfigCoordinator'
import type { AppRuntime } from '../contracts/runtime'
import { fetchRemoteConfig } from '../../utils/remote_config.js'
import { getCurrentVersion } from '../../utils/updater.js'

vi.mock('../../utils/updater.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../utils/updater.js')>(),
  getCurrentVersion: vi.fn()
}))
vi.mock('../../utils/remote_config.js', () => ({
  fetchRemoteConfig: vi.fn(),
  readRemoteConfigSnapshot: () => true,
  applyOcrRuntimeConfig: async () => {},
  getStoredOcrConfig: () => ({}),
  isRemoteConfigEnabled: () => true
}))
vi.mock('../../platform/native', () => ({ invokeNative: async () => {}, isTauriRuntime: () => false }))
vi.mock('../../utils/website_demo_boot.js', () => ({ isWebsiteDemoBuild: () => false }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const setup = () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  vi.stubGlobal('window', { dispatchEvent: () => {} })
  const state = {
    remoteConfig: ref(null), announcementData: ref(null), blockingAnnouncement: ref(null),
    showBlockingAnnouncement: ref(false), blockingAnnouncementHtml: ref(''),
    showForceUpdate: ref(false), forceUpdateInfo: ref(null)
  }
  const remoteConfig = createRemoteConfigCoordinator({ state } as unknown as AppRuntime)
  return { remoteConfig, state }
}

const setMinimum = (min_version: string) => {
  vi.mocked(fetchRemoteConfig).mockResolvedValue({ force_update: { min_version } } as Awaited<ReturnType<typeof fetchRemoteConfig>>)
}

describe('强制更新门槛', () => {
  it('补丁号更高的测试版满足最低正式版要求', async () => {
    const { remoteConfig, state } = setup()
    setMinimum('1.4.14')
    vi.mocked(getCurrentVersion).mockResolvedValue('1.4.15-beta.691')
    await remoteConfig.applyRemoteConfig()
    expect(state.showForceUpdate.value).toBe(false)
  })

  it('最低版本调低或撤销后，清理已显示的遮罩和下载信息', async () => {
    const { remoteConfig, state } = setup()
    vi.mocked(getCurrentVersion).mockResolvedValue('1.4.14')
    for (const relaxed of ['1.4.14', '']) {
      setMinimum('1.4.15')
      await remoteConfig.applyRemoteConfig()
      expect(state.showForceUpdate.value).toBe(true)
      setMinimum(relaxed)
      await remoteConfig.applyRemoteConfig()
      expect(state.showForceUpdate.value).toBe(false)
      expect(state.forceUpdateInfo.value).toBeNull()
    }
  })
})
