import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(), post: vi.fn(), invoke: vi.fn(), native: false, demo: false,
  report: vi.fn(), getVersion: vi.fn()
}))
vi.mock('./axios_adapter.js', () => ({ default: { post: mocks.post } }))
vi.mock('./identity_access_token.js', () => ({ getIdentityAccessToken: async () => null }))
vi.mock('./debug_logger', () => ({ pushDebugLog: vi.fn() }))
vi.mock('./toast', () => ({ showToast: vi.fn() }))
vi.mock('./updater', () => ({ getCurrentVersion: mocks.getVersion }))
vi.mock('../platform/native', () => ({ invokeNative: mocks.invoke, isTauriRuntime: () => mocks.native }))
vi.mock('./test_account.js', async (original) => ({
  ...await original<typeof import('./test_account.js')>(), isTestAccountSession: () => mocks.demo
}))
vi.mock('../features/campus-guide/api/wisdom_client', () => ({
  campusGuideApi: { reportSearch: mocks.report }
}))

const a = '2024000001'
const b = '2024000002'
const eventKey = 'hbu_usage_events_queue_v1'
const sessionKey = 'hbu_usage_sessions_queue_v1'
const profileKey = 'hbu_usage_device_profile_v1'
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const urls = () => mocks.fetch.mock.calls.map(([url]) => new URL(url).pathname)
const pending = () => {
  let deliver!: (value: Response) => void
  const promise = new Promise<Response>(resolve => { deliver = resolve })
  return { promise, deliver }
}

async function boot(sid = a) {
  vi.resetModules()
  const privacy = await import('./privacy_options')
  const cloud = await import('./cloud_sync')
  const tracker = await import('./usage_tracker.js')
  const uploader = await import('./usage_uploader.js')
  const { applyAppSettingsSnapshot } = await import('./app_settings')
  applyAppSettingsSnapshot({ backend: { useRemoteConfig: false, cloudSyncEndpoint: 'https://offline.invalid' } })
  cloud.setCloudSyncActiveAccount(sid)
  return { privacy, cloud, tracker, uploader }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.native = false
  mocks.demo = false
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return storage.size },
    key: (index: number) => [...storage.keys()][index] ?? null,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, String(value)),
    removeItem: (key: string) => storage.delete(key)
  })
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    localStorage, setTimeout, clearTimeout, setInterval, clearInterval
  }))
  vi.stubGlobal('fetch', mocks.fetch)
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url.includes('/ping?')) return response({ challenge: 'fixture' })
    return response({ success: true, data: { sid: a } })
  })
  mocks.post.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getVersion.mockResolvedValue('fixture')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('隐私选择 #1600', () => {
  it('官网离线包不触碰真实选择和可选网络', async () => {
    const demo = await import('./website_demo_privacy')
    expect(demo.setPrivacyChoice()).toBe(false)
    expect(demo.capturePrivacySession()).toBeNull()
    expect(demo.getWechatSyncPolicy().wechatReadAllowed).toBe(false)
    expect(demo.pendingWechatPause()).toBeNull()
    await expect(demo.fetchPrivateText()).rejects.toThrow('offline demo')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('重启重开均保留暂停意图，迟到回应不覆盖另一账号或下一次关闭', async () => {
    const { privacy } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    privacy.setPrivacyChoice('cloudSync', false)
    const first = privacy.pendingWechatPause()!
    expect(first.studentId).toBe(a)
    const { privacy: next } = await boot()
    expect(next.pendingWechatPause()).toEqual(first)
    next.setPrivacyAccount(b)
    expect(next.pendingWechatPause()).toBeNull()
    expect(next.acknowledgeWechatPause(first)).toBe(false)
    next.setPrivacyAccount(a)
    next.setPrivacyChoice('cloudSync', true)
    expect(next.pendingWechatPause()).toEqual(first)
    next.setPrivacyChoice('cloudSync', false)
    const second = next.pendingWechatPause()!
    expect(next.acknowledgeWechatPause(first)).toBe(false)
    expect(next.acknowledgeWechatPause(second)).toBe(true)
    expect(next.pendingWechatPause()).toBeNull()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it.each([false, true])('未同意时不产生采集或传输，旧关闭标记=%s', async legacy => {
    if (legacy) {
      localStorage.setItem('hbu_cloud_sync_user_disabled', '1')
      localStorage.setItem('hbu_usage_stats_user_disabled', '1')
    }
    const { cloud, privacy, tracker, uploader } = await boot()
    const { reportCampusSearchKeyword } = await import('../features/campus-guide/services/search-service')
    expect(privacy.getPrivacyChoice('cloudSync')).toBe(legacy ? false : null)
    expect(privacy.getPrivacyChoice('usageStats')).toBe(legacy ? false : null)
    expect(cloud.getCloudSyncRuntimeConfig().enabled).toBe(false)
    const input = { studentId: a, force: true }
    await cloud.runAutoCloudSyncAfterLogin(input)
    await cloud.runCloudSyncDownload(input)
    await cloud.runCloudSyncUpload(input)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    tracker.initUsageTracker(input)
    document.dispatchEvent(new Event('visibilitychange'))
    await tracker.trackAppForeground()
    await tracker.trackModuleOpen({ moduleId: 'test' })
    await tracker.trackViewNavigation('home', 'schedule')
    await tracker.trackAppBackground()
    await reportCampusSearchKeyword('fixture')
    await uploader.sendUsageHeartbeat({ ...input, event: {} })
    await uploader.runUsageStatsUpload(input)
    await uploader.fetchRemotePersonalUsageSummary(a)
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.report).not.toHaveBeenCalled()
    for (const key of [eventKey, sessionKey, profileKey, 'hbu_cloud_sync_device_id']) {
      expect(localStorage.getItem(key)).toBeNull()
    }
  })

  it('旧版关闭后显式同意仅对本账号生效，重启仍有效，重新开启不会继承微信授权', async () => {
    localStorage.setItem('hbu_cloud_sync_user_disabled', '1')
    const { privacy, cloud } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    expect(cloud.getCloudSyncRuntimeConfig().enabled).toBe(true)
    const grant = { studentId: a, consentId: privacy.getWechatSyncPolicy().consentId!, granted: true }
    expect(privacy.getWechatSyncPolicy(grant).wechatReadAllowed).toBe(true)
    cloud.setCloudSyncActiveAccount(b)
    expect(privacy.getPrivacyChoice('cloudSync')).toBe(false)
    privacy.setPrivacyChoice('cloudSync', true)
    expect(privacy.getWechatSyncPolicy(grant).wechatReadAllowed).toBe(false)
    const restarted = await boot()
    expect(restarted.privacy.getPrivacyChoice('cloudSync')).toBe(true)
    restarted.privacy.setPrivacyChoice('cloudSync', false)
    expect(restarted.privacy.getWechatSyncPolicy(grant).wechatReadAllowed).toBe(false)
    const again = await boot()
    expect(again.privacy.getPrivacyChoice('cloudSync')).toBe(false)
    again.privacy.setPrivacyChoice('cloudSync', true)
    expect(again.privacy.getWechatSyncPolicy(grant).wechatReadAllowed).toBe(false)
    expect(again.privacy.getWechatSyncPolicy().wechatReadAllowed).toBe(false)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('仅同意云同步时，登录可下载上传，关闭后重新登录和强制刷新均无请求', async () => {
    const { privacy, cloud, uploader } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    const input = { studentId: a, force: true }
    const result = await cloud.runAutoCloudSyncAfterLogin(input)
    expect(result.upload?.success).toBe(true)
    await uploader.runUsageStatsUpload(input)
    expect(urls()).toEqual(['/api/cloud-sync/ping', '/api/cloud-sync/download',
      '/api/cloud-sync/ping', '/api/cloud-sync/upload'])
    privacy.setPrivacyChoice('cloudSync', false)
    mocks.fetch.mockClear()
    mocks.post.mockClear()
    await cloud.runAutoCloudSyncAfterLogin(input)
    await cloud.runAutoCloudSyncAfterLogin({ ...input, skipDownload: true })
    await cloud.runCloudSyncDownload(input)
    await cloud.runCloudSyncUpload(input)
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it.each(['关闭重开', '切号再切回'])('%s 会废弃已发出的挑战和准备中的上传', async action => {
    const { privacy, cloud } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    const ping = pending()
    const version = pending()
    mocks.fetch.mockReturnValueOnce(ping.promise)
    mocks.getVersion.mockReturnValueOnce(version.promise)
    const download = cloud.runCloudSyncDownload({ studentId: a, force: true })
    const upload = cloud.runCloudSyncUpload({ studentId: a, force: true })
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    const signal = mocks.fetch.mock.calls[0][1].signal
    if (action === '关闭重开') {
      privacy.setPrivacyChoice('cloudSync', false)
      privacy.setPrivacyChoice('cloudSync', true)
    } else {
      cloud.setCloudSyncActiveAccount(b)
      cloud.setCloudSyncActiveAccount(a)
    }
    expect(signal.aborted).toBe(true)
    ping.deliver(response({ challenge: 'late' }))
    version.deliver(response({}))
    expect((await download).success).toBe(false)
    expect((await upload).success).toBe(false)
    expect(urls()).toEqual(['/api/cloud-sync/ping'])
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('跨窗口关闭时，旧下载不得继续写入或重试', async () => {
    const { privacy, cloud } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    const late = pending()
    mocks.fetch.mockResolvedValueOnce(response({ challenge: 'fixture' })).mockReturnValueOnce(late.promise)
    const task = cloud.runCloudSyncDownload({ studentId: a, force: true })
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    const key = `hbu_privacy_v1:cloudSync:${a}`
    localStorage.setItem(key, 'off')
    window.dispatchEvent(Object.assign(new Event('storage'), { key }))
    expect(mocks.fetch.mock.calls[1][1].signal.aborted).toBe(true)
    late.deliver(response({ error: 'fixture' }, 401))
    expect((await task).success).toBe(false)
    expect(urls()).toEqual(['/api/cloud-sync/ping', '/api/cloud-sync/download'])
    expect(localStorage.getItem(`hbu_cloud_sync_bootstrap_done:${a}`)).toBeNull()
  })

  it('手工上传待确认时关闭再开启，不执行旧确认，关闭时不弹窗', async () => {
    const { privacy } = await boot()
    const { useScheduleSync } = await import('../features/schedule/composables/useScheduleSync')
    const askConfirm = vi.fn(async () => {
      privacy.setPrivacyChoice('cloudSync', false)
      privacy.setPrivacyChoice('cloudSync', true)
      return true
    })
    const sync = useScheduleSync({
      props: { studentId: a }, data: {}, semester: { semester: { value: 'synthetic' } },
      editor: { hasValidLoginSession: () => true }, confirmDialog: { askConfirm }
    } as never)
    await sync.handleCloudSyncDownload()
    await sync.handleCloudSyncUpload()
    expect(askConfirm).not.toHaveBeenCalled()
    privacy.setPrivacyChoice('cloudSync', true)
    await sync.handleCloudSyncUpload()
    expect(askConfirm).toHaveBeenCalledOnce()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('拒绝归属其他账号的云快照', async () => {
    const { privacy, cloud } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    mocks.fetch.mockResolvedValueOnce(response({ challenge: 'fixture' }))
      .mockResolvedValueOnce(response({ data: { sid: b, events: [] } }))
    const result = await cloud.runAutoCloudSyncAfterLogin({ studentId: a })
    expect(result.download?.success).toBe(false)
    expect(result.upload).toBeNull()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('仅同意统计时按账号、设备过滤混合队列，未同意的云同步仍禁用', async () => {
    const { privacy, cloud, uploader } = await boot()
    privacy.setPrivacyChoice('usageStats', true)
    const id = privacy.capturePrivacySession('usageStats')!.id
    const mine = { student_id: a, device_id: id }
    const other = { student_id: b, device_id: id }
    const foreign = Array.from({ length: 201 }, () => ({ ...other, event_id: 'same' }))
    localStorage.setItem(eventKey, JSON.stringify([...foreign, { ...mine, event_id: 'same' }]))
    localStorage.setItem(sessionKey, JSON.stringify([
      { ...mine, session_id: 'mine' }, { ...other, session_id: 'other' }, { session_id: 'anonymous' }
    ]))
    localStorage.setItem(profileKey, JSON.stringify(other))
    await cloud.runAutoCloudSyncAfterLogin({ studentId: a })
    await uploader.runUsageStatsUpload({ studentId: b, force: true })
    await uploader.sendUsageHeartbeat({ studentId: a, event: other })
    expect(mocks.fetch).not.toHaveBeenCalled()
    await uploader.runUsageStatsUpload({ studentId: a, force: true })
    expect(urls()).toEqual(['/api/usage-stats/ping', '/api/usage-stats/upload'])
    expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toMatchObject({
      ...mine, events: [{ ...mine, event_id: 'same' }], sessions: [{ ...mine, session_id: 'mine' }],
      device_profile: null
    })
    expect(JSON.parse(localStorage.getItem(eventKey)!)).toEqual(foreign)
    expect(JSON.parse(localStorage.getItem(sessionKey)!)).toHaveLength(2)
  })

  it('已排队的统计在关闭、定时重试、重启和重新同意后都不会补传', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    Object.assign(window, { setInterval, clearInterval })
    const { privacy, uploader } = await boot()
    privacy.setPrivacyChoice('usageStats', true)
    const device_id = privacy.capturePrivacySession('usageStats')!.id
    const old = { student_id: a, device_id, event_id: 'old' }
    localStorage.setItem(eventKey, JSON.stringify([old]))
    localStorage.setItem(profileKey, JSON.stringify(old))
    uploader.startUsageUploadScheduler(() => a)
    expect(vi.getTimerCount()).toBe(1)
    const ping = pending()
    mocks.fetch.mockReturnValueOnce(ping.promise)
    uploader.scheduleUsageUpload({ studentId: a, reason: 'login', force: true })
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    privacy.setPrivacyChoice('usageStats', false)
    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.fetch.mock.calls[0][1].signal.aborted).toBe(true)
    ping.deliver(response({ challenge: 'late' }))
    await vi.advanceTimersByTimeAsync(31 * 60_000)
    uploader.stopUsageUploadScheduler()
    expect(urls()).toEqual(['/api/usage-stats/ping'])
    mocks.fetch.mockClear()
    const restart = await boot()
    expect(restart.privacy.getPrivacyChoice('usageStats')).toBe(false)
    await restart.uploader.runUsageStatsUpload({ studentId: a, force: true })
    restart.privacy.setPrivacyChoice('usageStats', true)
    const fresh = restart.privacy.capturePrivacySession('usageStats')!.id
    expect(fresh).not.toBe(device_id)
    await restart.uploader.runUsageStatsUpload({ studentId: a, force: true })
    expect(mocks.fetch).not.toHaveBeenCalled()
    await restart.uploader.sendUsageHeartbeat({ studentId: a, event: { ...old, device_id: fresh, event_id: 'new' } })
    expect(urls()).toEqual(['/api/usage-stats/ping', '/api/usage-stats/heartbeat'])
  })

  it('原生队列读取途中切号，迟到的事件、会话和设备信息全部失效', async () => {
    const { privacy, cloud, uploader } = await boot()
    mocks.native = true
    privacy.setPrivacyChoice('usageStats', true)
    const deviceId = privacy.capturePrivacySession('usageStats')!.id
    let release!: () => void
    const pause = new Promise<void>(resolve => { release = resolve })
    const owner = { student_id: a, device_id: deviceId }
    mocks.invoke.mockImplementationOnce(async () => {
      await pause
      return { events: [owner], sessions: [owner], device_profile: owner }
    })
    const task = uploader.runUsageStatsUpload({ studentId: a, force: true })
    expect(mocks.invoke).toHaveBeenCalledWith('usage_stats_list_pending_upload', {
      studentId: a, deviceId, limit: 200
    })
    cloud.setCloudSyncActiveAccount(b)
    privacy.setPrivacyChoice('usageStats', true)
    release()
    expect((await task).success).toBe(false)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('同账号关闭统计时，迟到的原生设置不能覆盖清空操作', async () => {
    const { privacy, tracker } = await boot()
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: true }))
    mocks.native = true
    tracker.initUsageTracker({ studentId: a })
    privacy.setPrivacyChoice('usageStats', true)
    let release!: () => void
    const delay = new Promise<void>(resolve => { release = resolve })
    const applied: string[] = []
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name !== 'set_ocr_telemetry_context') return
      if (args.studentId) await delay
      applied.push(args.studentId)
    })
    const foreground = tracker.trackAppForeground()
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'set_ocr_telemetry_context', expect.objectContaining({ studentId: a })
    ))
    privacy.setPrivacyChoice('usageStats', false)
    release()
    await foreground
    await vi.waitFor(() => expect(applied).toHaveLength(2))
    expect(applied).toEqual([a, ''])
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('前后台与切号交错时不把上一账号的时长和设备上下文带给下一账号', async () => {
    const { privacy, tracker, cloud } = await boot()
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: true }))
    mocks.native = true
    tracker.initUsageTracker({ studentId: a })
    privacy.setPrivacyChoice('usageStats', true)
    await tracker.trackAppForeground()
    expect(mocks.invoke).toHaveBeenCalledWith('usage_stats_record_event', expect.objectContaining({
      event: expect.objectContaining({ student_id: a, event_type: 'app_foreground' })
    }))
    cloud.setCloudSyncActiveAccount(b)
    expect(mocks.invoke).toHaveBeenCalledWith('set_ocr_telemetry_context', { studentId: '', deviceId: '' })
    privacy.setPrivacyChoice('usageStats', true)
    await tracker.trackAppBackground()
    expect(mocks.invoke.mock.calls.some(([name]) => name === 'usage_stats_end_session')).toBe(false)
    mocks.invoke.mockClear()
    mocks.fetch.mockClear()
    privacy.setPrivacyChoice('usageStats', false)
    await tracker.trackAppForeground()
    await tracker.trackAppBackground()
    await tracker.trackModuleOpen({ moduleId: 'fixture' })
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('写入和移除都失败时仍中止在途请求、禁止新请求并保留微信暂停意图', async () => {
    const { privacy, cloud } = await boot()
    privacy.setPrivacyChoice('cloudSync', true)
    const late = pending()
    mocks.fetch.mockReturnValueOnce(late.promise)
    const download = cloud.runCloudSyncDownload({ studentId: a, force: true })
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce())
    const fail = () => { throw new Error('storage blocked') }
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(fail)
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(fail)
    expect(privacy.setPrivacyChoice('cloudSync', false)).toBe(false)
    expect(mocks.fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(privacy.pendingWechatPause()?.studentId).toBe(a)
    late.deliver(response({ challenge: 'late' }))
    expect((await download).success).toBe(false)
    await cloud.runCloudSyncDownload({ studentId: a, force: true })
    expect(mocks.fetch).toHaveBeenCalledOnce()
    write.mockRestore()
    remove.mockRestore()
    expect(privacy.getPrivacyChoice('cloudSync')).toBe(false)
    expect(privacy.setPrivacyChoice('cloudSync', true)).toBe(true)
    expect(privacy.getPrivacyChoice('cloudSync')).toBe(true)
    expect(privacy.pendingWechatPause()?.studentId).toBe(a)
  })

  it('写入配额不足时仍能撤销已有同意，重新进入保持关闭', async () => {
    const { privacy } = await boot()
    privacy.setPrivacyChoice('usageStats', true)
    privacy.setPrivacyChoice('cloudSync', true)
    const quota = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(privacy.setPrivacyChoice('usageStats', false)).toBe(true)
    quota.mockRestore()
    const restarted = await boot()
    expect(restarted.privacy.capturePrivacySession('usageStats')).toBeNull()
    expect(restarted.privacy.getPrivacyChoice('cloudSync')).toBe(true)
  })

  it('未获首启同意、演示模式、登出或存储不可用都不会恢复传输', async () => {
    const { privacy, cloud, uploader } = await boot()
    const { setPrivacyConsentRequiredOverrideForTests: requireConsent } = await import('./privacy_consent')
    privacy.setPrivacyChoice('usageStats', true)
    privacy.setPrivacyChoice('cloudSync', true)
    const attempt = async () => {
      await cloud.runCloudSyncDownload({ studentId: a, force: true })
      await uploader.runUsageStatsUpload({ studentId: a, force: true })
      await uploader.sendUsageHeartbeat({ studentId: a, event: {} })
      await uploader.fetchRemotePersonalUsageSummary(a)
    }
    requireConsent(true)
    await attempt()
    requireConsent(false)
    mocks.demo = true
    await attempt()
    mocks.demo = false
    cloud.setCloudSyncActiveAccount('')
    localStorage.setItem('hbu_username', a)
    await attempt()
    cloud.setCloudSyncActiveAccount(a)
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('private mode') } })
    await attempt()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
