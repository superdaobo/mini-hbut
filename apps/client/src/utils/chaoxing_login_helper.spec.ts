import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invokeMock, isTauriMock, saveCredMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => true),
  saveCredMock: vi.fn(async () => true)
}))

vi.mock('../platform/native', () => ({
  invokeNative: invokeMock,
  isTauriRuntime: isTauriMock,
  isNativeHostRuntime: () => isTauriMock()
}))

vi.mock('./credential_storage', () => ({
  buildChaoxingAccountKey: (account: string) => `chaoxing:${account}`,
  saveRememberedCredential: saveCredMock
}))

import {
  CHAOXING_ACCOUNT_KEY,
  CHAOXING_BOUND_SID_KEY,
  CHAOXING_PASSWORD_KEY,
  CHAOXING_REMEMBER_KEY,
  canAutoReloginChaoxingForTarget,
  persistChaoxingCredentials,
  pickChaoxingStudentIdCandidate,
  readChaoxingBoundSid,
  resolveChaoxingStudentId,
  writeChaoxingBoundSid
} from './chaoxing_login_helper'

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    }
  }
}

describe('chaoxing_login_helper', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    invokeMock.mockReset()
    isTauriMock.mockReturnValue(true)
    saveCredMock.mockClear()
  })

  it('从响应载荷提取 9~10 位合法学号，拒绝 11 位手机号', () => {
    expect(pickChaoxingStudentIdCandidate({ student_id: '2510239999' })).toBe('2510239999')
    expect(pickChaoxingStudentIdCandidate({ student_id: '13800138000' })).toBe('')
    expect(pickChaoxingStudentIdCandidate({ data: { xh: '2410101010' } })).toBe('2410101010')
  })

  it('教务桥接失败（academic_bridge_ready=false）时不再多余请求 fetch_student_info', async () => {
    const sid = await resolveChaoxingStudentId({
      payload: {
        student_id: '2510239999',
        account: '13800138000',
        academic_bridge_ready: false
      },
      accountHint: '13800138000'
    })
    expect(sid).toBe('2510239999')
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('仅当登录账号与已记忆学习通账号一致时才复用绑定学号，避免跨账号串号', async () => {
    localStorage.setItem(CHAOXING_ACCOUNT_KEY, '13800138000')
    localStorage.setItem(CHAOXING_BOUND_SID_KEY, '2510239999')

    const sameAccountSid = await resolveChaoxingStudentId({
      payload: { account: '13800138000', academic_bridge_ready: false },
      accountHint: '13800138000'
    })
    expect(sameAccountSid).toBe('2510239999')

    const otherAccountSid = await resolveChaoxingStudentId({
      payload: { account: '13900139000', academic_bridge_ready: false },
      accountHint: '13900139000'
    })
    expect(otherAccountSid).toBe('')
  })

  it('记住密码时同步保存账号、绑定学号并写入独立 chaoxing 密钥环键', async () => {
    localStorage.setItem(CHAOXING_PASSWORD_KEY, 'legacy-plain')
    await persistChaoxingCredentials({
      account: '13800138000',
      secret: 'secret-value',
      remember: true,
      studentId: '2510239999'
    })
    expect(localStorage.getItem(CHAOXING_ACCOUNT_KEY)).toBe('13800138000')
    expect(localStorage.getItem(CHAOXING_REMEMBER_KEY)).toBe('true')
    expect(localStorage.getItem(CHAOXING_BOUND_SID_KEY)).toBe('2510239999')
    expect(localStorage.getItem(CHAOXING_PASSWORD_KEY)).toBeNull()
    expect(saveCredMock).toHaveBeenCalledWith('chaoxing:13800138000', 'secret-value')
  })

  it('按账号分键隔离绑定学号，未绑定手机号严格 fail-closed 拒绝自动重登，且切页空密码不误删密钥环', async () => {
    localStorage.setItem(CHAOXING_ACCOUNT_KEY, '13800138000')
    writeChaoxingBoundSid('13800138000', '2510239999')
    // 另一账号登录写入绑定学号，不得污染 13800138000 的绑定关系与全局旧键
    writeChaoxingBoundSid('13900139000', '2410101010')
    expect(readChaoxingBoundSid('13800138000')).toBe('2510239999')
    expect(readChaoxingBoundSid('13900139000')).toBe('2410101010')
    expect(localStorage.getItem(CHAOXING_BOUND_SID_KEY)).toBe('2510239999')

    expect(canAutoReloginChaoxingForTarget('13800138000', '2510239999')).toBe(true)
    expect(canAutoReloginChaoxingForTarget('13800138000', '2410101010')).toBe(false)
    // 未记录绑定关系的手机号对明确 targetSid 严格 fail-closed
    expect(canAutoReloginChaoxingForTarget('13700137000', '2510239999')).toBe(false)
    expect(canAutoReloginChaoxingForTarget('2510239999', '2510239999')).toBe(true)

    // 切页恢复时密码输入为空串，不得误删密钥环已存密码
    saveCredMock.mockClear()
    await persistChaoxingCredentials({
      account: '13800138000',
      secret: '',
      remember: true,
      studentId: '2510239999'
    })
    expect(saveCredMock).not.toHaveBeenCalled()
  })
})
