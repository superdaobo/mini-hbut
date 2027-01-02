import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from '../../stores/auth'
import { TEST_ACCOUNT } from '../../utils/test_account.js'
import { invokeNative, isTauriRuntime } from '../../platform/native'
import { accountAction } from './accountApi'
import { useGrants } from './grants'
import { compressAvatar, useProfile } from './profile'

vi.mock('../../platform/native', () => ({ invokeNative: vi.fn(), isTauriRuntime: vi.fn(() => true) }))
const invoke = vi.mocked(invokeNative)
const initial = { ok: true, nickname: null, bio: null, avatar_url: null, version: 0 }
const app = {
  app_id: 'demo', name: 'Example', operator: 'Demo', scopes: [
    { scope: 'openid', purpose: 'login', fields: ['sub'] }
  ], approved_at: 1, expires_at: 2000, last_used_at: null, revision: 3
}

beforeEach(() => {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.establishSession({ studentId: '0000000000' })
  auth.onlineSessionState = 'online'
  vi.stubGlobal('window', { __HBUT_ACCOUNT_FRAME__: 'frame' })
  Object.defineProperty(window, 'top', { value: window, configurable: true })
  invoke.mockReset()
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('本人操作', () => {
  it('未核验时不静默重试，点击核验后只重读资料', async () => {
    const p = useProfile()
    invoke.mockResolvedValueOnce({ ok: false, reason: 'device_not_verified' })
    await p.refresh()
    expect(p.notice.value).toBe('verifyNeeded')
    expect(invoke).toHaveBeenCalledTimes(1)
    invoke.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(initial)
    await p.refresh(true)
    expect(p.saved.value?.version).toBe(0)
    expect(invoke).toHaveBeenCalledWith('identity_school_verify', { expectedAccount: '0000000000' })
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([
      'identity_account_action', 'identity_school_verify', 'identity_account_action'
    ])
  })

  it('设备核验期间换号，不再读取授权记录', async () => {
    const g = useGrants()
    invoke.mockRejectedValueOnce('device_key_unavailable')
    await g.refresh()
    expect(g.notice.value).toBe('verifyNeeded')
    invoke.mockResolvedValueOnce({ ok: true })
    const pending = g.refresh(true)
    useAuthStore().clearSession()
    await pending
    expect(g.notice.value).toBe('sessionUnavailable')
    expect(g.grants.value).toBeUndefined()
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['rate_limited', 'verifyLater'], ['daily_budget_exhausted', 'verifyTomorrow'],
    ['student_id_mismatch', 'sessionUnavailable'],
    ['account_required', 'sessionUnavailable'], ['invalid_device_proof', 'verificationUnavailable'],
    ['network_error', 'connectionFailed'], ['untrusted server text', 'readError']
  ])('按稳定原因区分资料读取失败 %s', async (code, notice) => {
    const p = useProfile()
    invoke.mockRejectedValueOnce(code)
    await p.refresh()
    expect(p.notice.value).toBe(notice)
  })

  it('拒绝浏览器、iframe、无标记子窗、离线、教师、演示账号和未登录', async () => {
    const blocked = async () => expect(accountAction('profile/get', {})).rejects.toThrow('account_required')
    vi.mocked(isTauriRuntime).mockReturnValueOnce(false)
    await blocked()
    Object.defineProperty(window, 'top', { value: {} })
    await blocked()
    Object.defineProperty(window, 'top', { value: window })
    const auth = useAuthStore()
    auth.onlineSessionState = 'cached_offline'
    await blocked()
    auth.onlineSessionState = 'online'
    auth.establishSession({ studentId: '0000000000', role: 'teacher' })
    await blocked()
    auth.establishSession({ studentId: TEST_ACCOUNT.studentId, role: 'student' })
    await blocked()
    auth.establishSession({ studentId: '0000000000' })
    vi.stubGlobal('window', {})
    Object.defineProperty(window, 'top', { value: window })
    await blocked()
    auth.clearSession()
    Object.defineProperty(window, '__HBUT_ACCOUNT_FRAME__', { value: 'frame' })
    await blocked()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('换号后丢弃旧请求的结果', async () => {
    invoke.mockResolvedValue({ ...initial, nickname: 'old' })
    const pending = accountAction('profile/get', {})
    useAuthStore().establishSession({ studentId: '0000000001' })
    await expect(pending).rejects.toThrow('account_changed')
    expect(useProfile().draft.value.nickname).toBeNull()
  })
})

describe('资料草稿', () => {
  it('按 Unicode 码点校验和增量提交，可显式清空', async () => {
    const p = useProfile()
    invoke.mockResolvedValueOnce({ ...initial, bio: 'old', avatar_url: 'data:image/jpeg;base64,YQ==' })
    await p.refresh()
    for (const name of [' ', 'a\nb', 'a\u200bb', '😀'.repeat(33)]) {
      p.draft.value.nickname = name
      expect(p.invalid.value).toBe(true)
      await p.save()
    }
    expect(invoke).toHaveBeenCalledTimes(1)
    const nickname = '😀'.repeat(32)
    p.draft.value = { nickname, avatar_url: null, bio: '' }
    invoke.mockResolvedValueOnce({ ...initial, nickname, version: 1 })
    await p.save()
    expect(invoke).toHaveBeenLastCalledWith('identity_account_action', {
      expectedAccount: '0000000000', frame: 'frame', action: 'profile/update',
      payload: { version: 0, nickname, bio: null, avatar_url: null }
    })
    expect(p.notice.value).toBe('saved')
    expect(p.dirty.value).toBe(false)
  })

  it('冲突或失败先重读，保留草稿、手工合并其他设备资料', async () => {
    const p = useProfile()
    invoke.mockResolvedValueOnce(initial)
    await p.refresh()
    p.draft.value.nickname = 'local'
    invoke.mockResolvedValueOnce({ ok: false, reason: 'version_conflict' })
    await p.save()
    expect(p.notice.value).toBe('conflict')
    await p.save()
    expect(invoke).toHaveBeenCalledTimes(2)
    invoke.mockResolvedValueOnce({ ...initial, nickname: 'other', bio: 'remote', version: 2 })
    await p.refresh()
    expect(p.incoming.value?.nickname).toBe('other')
    expect(p.draft.value.nickname).toBe('local')
    p.adopt(p.incoming.value!, true)
    expect(p.draft.value.bio).toBe('remote')
    invoke.mockRejectedValueOnce(new Error('timeout'))
    await p.save()
    expect(invoke.mock.lastCall?.[1]?.payload).toEqual({ nickname: 'local', version: 2 })
    expect(p.notice.value).toBe('saveError')
    expect(p.needsRefresh.value).toBe(true)
    expect(p.draft.value.nickname).toBe('local')
  })

  it('确认导入后只重读资料，不通过普通更新重写昵称', async () => {
    const candidate = { nickname: 'previous', id: 'opaque', expires: Date.now() + 60000 }
    const history = vi.fn().mockResolvedValueOnce({ candidate }).mockResolvedValueOnce({ status: 'imported' })
    const p = useProfile(history)
    invoke.mockResolvedValueOnce(initial).mockResolvedValueOnce({ ...initial, nickname: 'previous', version: 1 })
    await p.refresh()
    await p.history('preview')
    expect(p.legacy.value?.nickname).toBe('previous')
    expect(p.dirty.value).toBe(false)
    await Promise.all([p.history('confirm'), p.history('confirm')])
    expect(history.mock.calls).toEqual([['preview', undefined], ['confirm', 'opaque']])
    expect(invoke.mock.calls.map(c => c[1]?.action)).toEqual(['profile/get', 'profile/get'])
    expect(p.notice.value).toBe('imported')
    expect(p.saved.value?.nickname).toBe('previous')
  })

  it('拒绝外链头像和不支持的文件', async () => {
    const p = useProfile()
    invoke.mockResolvedValueOnce({ ...initial, avatar_url: 'https://example.invalid/avatar' })
    await p.refresh()
    expect(p.saved.value).toBeUndefined()
    await expect(compressAvatar({ type: 'image/svg+xml' } as File)).rejects.toThrow()
  })

  it('头像等比缩小、超限继续压缩并释放临时地址', async () => {
    const drawImage = vi.fn()
    const release = vi.fn()
    const canvas = {
      width: 0, height: 0,
      getContext: () => ({ fillRect: vi.fn(), drawImage }),
      toDataURL: vi.fn()
        .mockReturnValueOnce('data:image/jpeg;base64,' + 'A'.repeat(44000))
        .mockReturnValueOnce('data:image/jpeg;base64,YQ==')
    }
    vi.stubGlobal('document', { createElement: () => canvas })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:example', revokeObjectURL: release })
    vi.stubGlobal('Image', class {
      naturalWidth = 2048
      naturalHeight = 1024
      async decode() {}
    })
    const data = await compressAvatar({ type: 'image/png', size: 65536 } as File)
    expect(data).toBe('data:image/jpeg;base64,YQ==')
    expect(drawImage.mock.calls.map(call => call.slice(3))).toEqual([[512, 256], [320, 160]])
    expect(release).toHaveBeenCalledWith('blob:example')
  })
})

describe('跨设备撤权', () => {
  it('读取异常不冒充空态，刷新后可以恢复', async () => {
    const g = useGrants()
    invoke.mockResolvedValueOnce({ ok: true, grants: [{ ...app, scopes: [] }] })
    await g.refresh()
    expect(g.notice.value).toBe('readError')
    expect(g.grants.value).toBeUndefined()
    invoke.mockResolvedValueOnce({ ok: true, grants: [] })
    await g.refresh()
    expect(g.grants.value).toEqual([])
    expect(g.notice.value).toBe('')
  })

  it('只撤本人确认的版本，重复点击不重放，失败可重读', async () => {
    const g = useGrants()
    invoke.mockResolvedValueOnce({ ok: true, grants: [app] })
    await g.refresh()
    await g.revoke()
    expect(invoke).toHaveBeenCalledTimes(1)
    g.target.value = g.grants.value![0]
    invoke.mockResolvedValueOnce({ ok: true, revoked: false })
    await Promise.all([g.revoke(), g.revoke()])
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke.mock.lastCall?.[1]).toMatchObject({ action: 'grants/revoke', payload: { app_id: 'demo', revision: 3 } })
    expect(g.notice.value).toBe('revokeError')
    expect(g.grants.value).toBeUndefined()
    invoke.mockResolvedValueOnce({ ok: true, grants: [{ ...app, revision: 4 }] })
    await g.refresh()
    g.target.value = g.grants.value![0]
    invoke.mockResolvedValueOnce({ ok: true, revoked: true })
    await g.revoke()
    expect(g.notice.value).toBe('revoked')
    expect(g.grants.value).toEqual([])
  })
})
