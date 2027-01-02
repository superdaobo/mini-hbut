import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { communityImport } from './communityImport'
import { currentAccount, requireSuccess } from './accountApi'
import { getIdentityAccessToken } from '../../utils/identity_access_token'
import { useProfile } from './profile'

vi.mock('./accountApi', async importOriginal => ({
  ...await importOriginal<typeof import('./accountApi')>(), currentAccount: vi.fn(), requireSuccess: vi.fn()
}))
vi.mock('../../utils/identity_access_token', () => ({ getIdentityAccessToken: vi.fn() }))
vi.mock('../../utils/remote_config', () => ({
  fetchRemoteConfig: async () => ({ forum: { api_base: 'https://example.invalid/api/forum' } })
}))
vi.mock('../../config/app_store_policy', () => ({ isViewAllowed: () => true }))

const owner = '0000000001'
const preview = { status: 'preview', nickname: '旧昵称', preview_id: 'one-use', expires_in: 300 }
const profile = { nickname: null, avatar_url: null, bio: '简介', version: 0 }
const summary = { profile: { student_id: owner } }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetcher = vi.fn<typeof fetch>()
const posts = () => fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')
const read = vi.mocked(requireSuccess)
const account = vi.mocked(currentAccount)

async function panel() {
  const p = useProfile(communityImport(owner, () => true))
  await p.refresh()
  return p
}
async function withPreview() {
  const p = await panel()
  fetcher.mockResolvedValueOnce(response(summary)).mockResolvedValueOnce(response(preview))
  await p.history('preview')
  expect(p.legacy.value?.nickname).toBe(preview.nickname)
  return p
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetcher)
  account.mockReturnValue(owner)
  read.mockResolvedValue(profile)
  vi.mocked(getIdentityAccessToken).mockResolvedValue('synthetic')
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('历史昵称仅经 B02 本人预览与确认', () => {
  it.each(['cancel', 'confirm'] as const)('%s 只传一次预览标识，确认后重读社区与公开资料', async action => {
    const p = await withPreview()
    fetcher.mockResolvedValueOnce(response(summary))
      .mockResolvedValueOnce(response({ status: action === 'confirm' ? 'confirmed' : 'cancelled' }))
      .mockResolvedValueOnce(response(summary))
    read.mockResolvedValueOnce({ ...profile, version: 1, nickname: preview.nickname })
    await Promise.all([p.history(action), p.history(action)])
    await p.history(action)
    expect(posts().map(([path, options]) => [String(path).split('/me/')[1], options?.body])).toEqual([
      ['profile/v1/import/preview', '{}'], ['profile/v1/import/' + action, '{"preview_id":"one-use"}']
    ])
    for (const [, options] of fetcher.mock.calls) {
      expect(options).toMatchObject({ redirect: 'error', cache: 'no-store', credentials: 'omit',
        headers: { Authorization: 'Bearer synthetic' } })
    }
    expect(fetcher).toHaveBeenCalledTimes(action === 'confirm' ? 5 : 4)
    expect(read).toHaveBeenCalledTimes(action === 'confirm' ? 2 : 1)
    expect(p.draft.value).toEqual({ nickname: action === 'confirm' ? preview.nickname : null, bio: '简介', avatar_url: null })
    expect(p.legacy.value).toBeUndefined()
    expect(p.notice.value).toBe(action === 'confirm' ? 'imported' : 'cancelled')
  })

  it.each([
    [401, 'unverified', 'denied'], [403, 'import_denied', 'denied'],
    [409, 'preview_expired', 'expired'], [409, 'version_conflict', 'historyConflict'],
    [422, 'invalid_import_request', 'invalidRequest'], [503, 'import_disabled', 'unavailable'],
    [404, 'not found', 'unavailable']
  ] as const)('确认失败 %s %s 清除候选且不重放', async (code, detail, message) => {
    const p = await withPreview()
    fetcher.mockResolvedValueOnce(response(summary)).mockResolvedValueOnce(response({ detail }, code))
    await p.history('confirm')
    expect(p.notice.value).toBe(message)
    expect(p.legacy.value).toBeUndefined()
    await p.history('confirm')
    expect(posts()).toHaveLength(2)
    expect(read).toHaveBeenCalledTimes(code === 409 ? 2 : 1)
  })

  it('已确认后摘要读取失败仍核对公开资料，不能报告成功或重放', async () => {
    const p = await withPreview()
    fetcher.mockResolvedValueOnce(response(summary))
      .mockResolvedValueOnce(response({ status: 'confirmed' }))
      .mockResolvedValueOnce(response({ detail: 'profile_unavailable' }, 503))
    read.mockResolvedValueOnce({ ...profile, nickname: preview.nickname, version: 1 })
    await p.history('confirm')
    expect(p.notice.value).toBe('uncertain')
    expect(p.saved.value?.nickname).toBe(preview.nickname)
    expect(posts()).toHaveLength(2)
  })

  it('确认回包丢失时先重读，重读失败禁止继续', async () => {
    const p = await withPreview()
    fetcher.mockResolvedValueOnce(response(summary)).mockRejectedValueOnce(new Error('timeout'))
    read.mockRejectedValueOnce(new Error('offline'))
    await p.history('confirm')
    await p.history('preview')
    expect(p.notice.value).toBe('syncError')
    expect(p.needsRefresh.value).toBe(true)
    expect(posts()).toHaveLength(2)
  })

  it.each([{ status: 'no_candidate' }, { status: 'already_set' }, { ...preview, nickname: owner },
    { ...preview, nickname: '校方姓名', student_name: '校方姓名' }, { nickname: '旧协议' }])(
    '非有效预览不能确认 %j', async body => {
      const p = await panel()
      fetcher.mockResolvedValueOnce(response(summary)).mockResolvedValueOnce(response(body))
      await p.history('preview')
      await p.history('confirm')
      expect(p.legacy.value).toBeUndefined()
      expect(posts()).toHaveLength(1)
    })

  it('没有 Identity 时拒绝，不回退旧登录或其他端点', async () => {
    vi.mocked(getIdentityAccessToken).mockResolvedValue(null)
    const p = await panel()
    await p.history('preview')
    expect(fetcher).not.toHaveBeenCalled()
    expect(p.notice.value).toBe('denied')
  })

  it('本人摘要不符、预览中途换号都不能展示候选或提交', async () => {
    const p = await panel()
    fetcher.mockResolvedValueOnce(response({ profile: { student_id: 'other' } }))
    await p.history('preview')
    expect(posts()).toHaveLength(0)
    fetcher.mockResolvedValueOnce(response(summary)).mockImplementationOnce(async () => {
      account.mockReturnValue('other')
      return response(preview)
    })
    await p.history('preview')
    await p.history('confirm')
    expect(p.legacy.value).toBeUndefined()
    expect(posts()).toHaveLength(1)
    expect(p.notice.value).toBe('denied')
  })

  it('确认前换号或超时均不发送确认请求', async () => {
    vi.useFakeTimers()
    const p = await withPreview()
    vi.advanceTimersByTime(300001)
    await p.history('confirm')
    expect(p.notice.value).toBe('expired')
    const q = await withPreview()
    account.mockReturnValue('other')
    await q.history('confirm')
    expect(q.notice.value).toBe('denied')
    expect(posts()).toHaveLength(2)
  })
})
