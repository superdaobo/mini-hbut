import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ post: vi.fn(), request: vi.fn() }))
vi.mock('./axios_adapter.js', () => ({ default: { post: mocks.post } }))
vi.mock('./cloud_sync_transport.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./cloud_sync_transport.js')>(),
  requestCloudSync: mocks.request
}))
vi.mock('./cloud_sync_config.js', () => ({
  getCloudSyncRuntimeConfig: () => ({ enabled: true, secretRef: 'fixture' })
}))
vi.mock('./cloud_sync_payload.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./cloud_sync_payload.js')>(),
  primeAcademicCaches: async () => []
}))
vi.mock('../config/app_store_policy', async (importOriginal) => ({
  ...await importOriginal<typeof import('../config/app_store_policy')>(),
  shouldApplyAppStoreRestrictions: () => false
}))
vi.mock('./test_account.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./test_account.js')>(),
  isTestAccountSession: () => false
}))

import {
  runAutoCloudSyncAfterLogin,
  runCloudSyncDownload,
  runCloudSyncUpload,
  setCloudSyncActiveAccount
} from './cloud_sync.js'
import { recordSyncedPersonalEvents } from './cloud_sync_events.js'
import { setPrivacyChoice } from './privacy_options'

const sid = '2024000000'
const event = (id: string, title = id) => ({
  id, title, date: '2026-12-03', start_time: '08:00', end_time: '09:00',
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z'
})
const course = (semester: string, name: string) => ({
  semester, name, id: name, weekday: 1, period: 1, djs: 1, weeks: [1]
})
const uploads = () => mocks.request.mock.calls.filter(([url]) => url === '/upload').map(([, arg]) => arg.body)

beforeEach(() => {
  vi.resetAllMocks()
  setCloudSyncActiveAccount(sid)
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return store.size },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (name: string) => store.get(name) ?? null,
    setItem: (name: string, value: string) => store.set(name, value),
    removeItem: (name: string) => store.delete(name)
  })
  setPrivacyChoice('cloudSync', true)
})
afterEach(() => vi.unstubAllGlobals())

it('切换账号后再切回，仍忽略上一次会话迟到的云备份', async () => {
  let deliver!: (value: unknown) => void
  mocks.request.mockReturnValueOnce(new Promise((resolve) => { deliver = resolve }))
  const oldDownload = runCloudSyncDownload({
    studentId: sid, force: true, applyPersonalEvents: false, applyCustomCourses: false
  })
  setCloudSyncActiveAccount('2024000001')
  setCloudSyncActiveAccount(sid)
  localStorage.setItem('hbu_schedule_meta', 'current-account')
  deliver({ data: { academic: { schedule_meta: { semester: '2025-2026-1' } } } })
  await expect(oldDownload).resolves.toMatchObject({ success: false, reason: 'session-changed' })
  expect(localStorage.getItem('hbu_schedule_meta')).toBe('current-account')
})

describe('自定义课程完整上传', () => {
  const upload = () => runCloudSyncUpload({
    studentId: sid, force: true, includeAcademic: false, includeSettings: false, includePersonalEvents: false
  })

  it('只读一次账号完整快照，保留所有学期并发送空替换', async () => {
    mocks.post.mockResolvedValueOnce({ data: { success: true, data: [
      course('2021-2022-2', '旧课'), course('2026-2027-1', '新课')
    ] } })
    mocks.request.mockResolvedValue({ success: true })
    await expect(upload()).resolves.toMatchObject({ success: true })
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/schedule/custom/list_all'), { student_id: sid })
    expect(uploads()[0]).toMatchObject({
      custom_courses_mode: 'replace',
      payload: { courses: { by_semester: {
        '2021-2022-2': [{ name: '旧课' }], '2026-2027-1': [{ name: '新课' }]
      } } }
    })
    mocks.post.mockResolvedValueOnce({ data: { success: true, data: [] } })
    await expect(upload()).resolves.toMatchObject({ success: true })
    expect(uploads()[1]).toMatchObject({ custom_courses_mode: 'replace', payload: { courses: { by_semester: {} } } })
  })

  it('查询失败或坏记录禁止全量覆盖', async () => {
    mocks.post.mockResolvedValueOnce({ data: { success: false, error: 'local read failed' } })
    await expect(upload()).rejects.toThrow('local read failed')
    mocks.post.mockResolvedValueOnce({ data: { success: true, data: [
      course('2026-2027-1', '有效项'), { semester: '2025-2026-1' }
    ] } })
    await expect(upload()).rejects.toThrow('数据不完整')
    expect(uploads()).toEqual([])
  })
})

describe('自动登录合并个人日程', () => {
  const setNativeFixture = (
    first: ReturnType<typeof event>[],
    remote: ReturnType<typeof event>[],
    lateEdit?: ReturnType<typeof event>
  ) => {
    let local = first
    let revision = 1
    let conflict = false
    mocks.request.mockImplementation(async (url: string) => url.startsWith('/download')
      ? { data: { events: remote } }
      : { success: true })
    mocks.post.mockImplementation(async (url: string, req: { events: typeof local; expected_revision: string }) => {
      if (url.endsWith('/event/list-all')) return { data: { success: true, data: local, revision: String(revision) } }
      if (url.endsWith('/event/replace-all')) {
        if (lateEdit && !conflict) {
          local = [...local, lateEdit]
          revision += 1
          conflict = true
        }
        if (req.expected_revision !== String(revision)) return { data: { success: false, conflict: true } }
        local = req.events
        revision += 1
        return { data: { success: true, replaced: local.length } }
      }
      throw new Error('Unexpected local call')
    })
    return () => local.map(x => x.id)
  }

  it('旧设备迁移没有基线时，保留双方独有数据，并重试并发本地修改', async () => {
    const inspect = setNativeFixture([event('local')], [event('remote')], event('insert-during-download'))
    const output = await runAutoCloudSyncAfterLogin({ studentId: sid })
    expect(output).toMatchObject({ upload: { success: true }, download: { success: true } })
    expect(inspect()).toEqual(['local', 'insert-during-download', 'remote'])
    expect(uploads()[0].payload.events.map((x: { id: string }) => x.id)).toEqual(inspect())
  })

  it('存在基线时保留本地删除和冲突中的本地编辑，同时应用未修改项的远端变更', async () => {
    await recordSyncedPersonalEvents(sid, [event('remove'), event('edit'), event('remote-edit')])
    setNativeFixture(
      [event('edit', '本地编辑'), event('remote-edit')],
      [event('remove'), event('edit', '远端冲突'), event('remote-edit', '远端编辑'), event('remote-add')]
    )
    await runAutoCloudSyncAfterLogin({ studentId: sid })
    expect(uploads()[0].payload.events.map(({ id, title }: { id: string; title: string }) => ({ id, title }))).toEqual([
      { id: 'edit', title: '本地编辑' },
      { id: 'remote-edit', title: '远端编辑' },
      { id: 'remote-add', title: 'remote-add' }
    ])
  })

  it('下载失败时不上传残缺快照，保留云端和本地个人日程', async () => {
    const inspect = setNativeFixture([event('local')], [])
    mocks.request.mockRejectedValueOnce(new Error('offline'))
    await runAutoCloudSyncAfterLogin({ studentId: sid })
    expect(uploads()).toEqual([])
    expect(inspect()).toEqual(['local'])
  })
})
