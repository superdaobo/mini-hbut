/**
 * #1442：无感静默 Casdoor 建号/换票（identity_silent_session.ts）单元测试。
 *
 * 覆盖：
 * 1. 首次/冷启/恢复触发静默建号：调用 `identity_silent_bootstrap`、预热内存 AT、派发
 *    `hbu-identity-session-ready`（事件 detail 严禁包含任何 token）；
 * 2. 同号并发单飞：`triggerSilentIdentityBootstrap` 并发调用只发一次 native invoke，
 *    且 `waitForSilentIdentityBootstrap` 在完成时立即返回、超时时优雅放行不抛错；
 * 3. 登出/切号防竞态：在途建号期间调用 `resetSilentIdentityBootstrapState` 或派发 `hbu-session-logout`，
 *    迟到响应被彻底丢弃，绝不预热 AT、绝不派发就绪事件；
 * 4. 清理与新建号序列化：`clearAllSessionCredentials()` 触发的 `identity_oidc_logout` 完成前，
 *    紧随其后的 `triggerSilentIdentityBootstrap` 必须等待其收口再发 `identity_silent_bootstrap`；
 * 5. 失败/5xx/超时/非 Tauri/演示账号/非 10 位学号（如教师 8 位工号）均静默返回 false、零抛错、零阻塞；
 * 6. `installSilentIdentityBootstrapListener` 监听 `hbu-session-online` / `hbu-session-logout`，
 *    重复安装幂等，dispose 后解绑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../platform/native', () => ({
  invokeNative: vi.fn(),
  isTauriRuntime: vi.fn(() => true)
}))

vi.mock('./test_account.js', () => ({
  isTestAccountSession: vi.fn(() => false)
}))

import { invokeNative, isTauriRuntime } from '../platform/native'
import { isTestAccountSession } from './test_account.js'
import {
  IDENTITY_SESSION_READY_EVENT,
  getSilentIdentityReadyStudentId,
  installSilentIdentityBootstrapListener,
  resetSilentIdentityBootstrapState,
  triggerSilentIdentityBootstrap,
  waitForSilentIdentityBootstrap
} from './identity_silent_session'
import { clearAllSessionCredentials } from './session_credentials'

const SID_A = '2023100001'
const SID_B = '2023100002'

type ListenerFn = (event: Event) => void

let listeners: Map<string, Set<ListenerFn>>
let dispatchedEvents: CustomEvent[]

const makeWindowMock = () => ({
  addEventListener: (type: string, handler: ListenerFn) => {
    const set = listeners.get(type) ?? new Set()
    set.add(handler)
    listeners.set(type, set)
  },
  removeEventListener: (type: string, handler: ListenerFn) => {
    listeners.get(type)?.delete(handler)
  },
  dispatchEvent: (event: Event) => {
    dispatchedEvents.push(event as CustomEvent)
    for (const handler of listeners.get(event.type) ?? []) {
      handler(event)
    }
    return true
  }
})

beforeEach(() => {
  listeners = new Map()
  dispatchedEvents = []
  resetSilentIdentityBootstrapState()
  vi.stubGlobal('window', makeWindowMock())
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  })
  vi.mocked(isTauriRuntime).mockReturnValue(true)
  vi.mocked(isTestAccountSession).mockReturnValue(false)
  vi.mocked(invokeNative).mockReset()
})

afterEach(() => {
  resetSilentIdentityBootstrapState()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('#1442 identity_silent_session', () => {
  it('成功建号后预热内存 AT 并派发脱敏就绪事件（detail 严禁含 token）', async () => {
    const warmAccessToken = vi.fn(async () => 'at-memory-only-secret')
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'identity_silent_bootstrap') {
        return {
          ok: true,
          status: 'issued',
          student_id: SID_A,
          exp: 1_900_000_000
        }
      }
      return null
    })

    const ok = await triggerSilentIdentityBootstrap(SID_A, 'login-success', {
      isTauri: () => true,
      isTestAccount: () => false,
      invoke,
      warmAccessToken
    })

    expect(ok).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('identity_silent_bootstrap')
    expect(warmAccessToken).toHaveBeenCalledTimes(1)
    expect(getSilentIdentityReadyStudentId()).toBe(SID_A)

    const readyEvents = dispatchedEvents.filter((e) => e.type === IDENTITY_SESSION_READY_EVENT)
    expect(readyEvents).toHaveLength(1)
    expect(readyEvents[0].detail).toEqual({ studentId: SID_A, reason: 'login-success' })
    const serializedDetail = JSON.stringify(readyEvents[0].detail)
    expect(serializedDetail).not.toContain('at-memory-only-secret')
    expect(serializedDetail).not.toContain('token')
  })

  it('同号并发调用单飞复用，且 waitForSilentIdentityBootstrap 正确等待与超时放行', async () => {
    let release!: (value: unknown) => void
    const invoke = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const warmAccessToken = vi.fn(async () => 'at-1')

    const p1 = triggerSilentIdentityBootstrap(SID_A, 'login-success', {
      isTauri: () => true,
      isTestAccount: () => false,
      invoke,
      warmAccessToken
    })
    const p2 = triggerSilentIdentityBootstrap(SID_A, 'session-online', {
      isTauri: () => true,
      isTestAccount: () => false,
      invoke,
      warmAccessToken
    })
    expect(p1).toBe(p2)

    // 超时场景：短超时不抛错、立即放行
    await expect(waitForSilentIdentityBootstrap(15)).resolves.toBeUndefined()

    // 正常等待：放开底层 Promise 后 wait 随建号收口
    const waitPromise = waitForSilentIdentityBootstrap(2000)
    release({ ok: true, status: 'cached', student_id: SID_A, exp: 1_900_000_000 })
    const [r1, r2] = await Promise.all([p1, p2, waitPromise])
    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('在途期间触发登出/切号重置：迟到成功结果被丢弃，绝不预热 AT 或误发就绪事件', async () => {
    let release!: (value: unknown) => void
    const invoke = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const warmAccessToken = vi.fn(async () => 'at-stale')

    const pending = triggerSilentIdentityBootstrap(SID_A, 'login-success', {
      isTauri: () => true,
      isTestAccount: () => false,
      invoke,
      warmAccessToken
    })

    // 等微任务推进到 invoke 在途后，再模拟中途登出/切号
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledTimes(1)
    })
    resetSilentIdentityBootstrapState()

    // 旧账号请求迟到返回 ok:true
    release({ ok: true, status: 'issued', student_id: SID_A, exp: 1_900_000_000 })
    expect(await pending).toBe(false)
    expect(warmAccessToken).not.toHaveBeenCalled()
    expect(getSilentIdentityReadyStudentId()).toBe('')
    expect(dispatchedEvents.filter((e) => e.type === IDENTITY_SESSION_READY_EVENT)).toHaveLength(0)
  })

  it('与 clearAllSessionCredentials 序列化：新建号必须等前序 identity_oidc_logout 完成后才调用', async () => {
    const order: string[] = []
    let releaseLogout!: () => void

    vi.mocked(invokeNative).mockImplementation(async (cmd: string) => {
      if (cmd === 'identity_oidc_logout') {
        order.push('logout:start')
        await new Promise<void>((resolve) => {
          releaseLogout = resolve
        })
        order.push('logout:end')
        return { ok: true, kind: 'oidc_logout_ok', message: '已退出登录' }
      }
      if (cmd === 'identity_silent_bootstrap') {
        order.push('bootstrap:start')
        return { ok: true, status: 'issued', student_id: SID_B, exp: 1_900_000_000 }
      }
      return null
    })

    clearAllSessionCredentials()
    const bootPromise = triggerSilentIdentityBootstrap(SID_B, 'account-switch', {
      warmAccessToken: async () => null
    })

    // 放行前尚未发起 identity_silent_bootstrap
    await Promise.resolve()
    await Promise.resolve()
    expect(order).toEqual(['logout:start'])

    releaseLogout()
    expect(await bootPromise).toBe(true)
    expect(order).toEqual(['logout:start', 'logout:end', 'bootstrap:start'])
  })

  it('非 Tauri / 演示账号 / 非 10 位学号 / 后端异常与 5xx 均静默降级返回 false', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('503 service unavailable')
    })

    // 非 Tauri
    expect(
      await triggerSilentIdentityBootstrap(SID_A, 'login', { isTauri: () => false, invoke })
    ).toBe(false)
    // 演示账号
    expect(
      await triggerSilentIdentityBootstrap(SID_A, 'login', {
        isTauri: () => true,
        isTestAccount: () => true,
        invoke
      })
    ).toBe(false)
    // 非 10 位学号（教师 8 位工号 / 空串）
    expect(
      await triggerSilentIdentityBootstrap('20000001', 'login', { isTauri: () => true, invoke })
    ).toBe(false)
    expect(
      await triggerSilentIdentityBootstrap('', 'login', { isTauri: () => true, invoke })
    ).toBe(false)
    expect(invoke).not.toHaveBeenCalled()

    // 后端抛错 / 5xx → 吞错返回 false
    expect(
      await triggerSilentIdentityBootstrap(SID_A, 'login', {
        isTauri: () => true,
        isTestAccount: () => false,
        invoke
      })
    ).toBe(false)
    expect(invoke).toHaveBeenCalledTimes(1)

    // 后端返回异号（防串号兜底）→ 拒绝
    const mismatchInvoke = vi.fn(async () => ({
      ok: true,
      status: 'issued',
      student_id: SID_B,
      exp: 1_900_000_000
    }))
    expect(
      await triggerSilentIdentityBootstrap(SID_A, 'login', {
        isTauri: () => true,
        isTestAccount: () => false,
        invoke: mismatchInvoke
      })
    ).toBe(false)
  })

  it('installSilentIdentityBootstrapListener 监听 hbu-session-online 与 hbu-session-logout 且幂等卸载', async () => {
    const invoke = vi.fn(async () => ({
      ok: true,
      status: 'issued',
      student_id: SID_A,
      exp: 1_900_000_000
    }))
    const warmAccessToken = vi.fn(async () => 'at-online')

    // 重复安装不得叠加监听
    installSilentIdentityBootstrapListener({
      deps: { isTauri: () => true, isTestAccount: () => false, invoke, warmAccessToken }
    })
    const installed = installSilentIdentityBootstrapListener({
      deps: { isTauri: () => true, isTestAccount: () => false, invoke, warmAccessToken }
    })
    expect(listeners.get('hbu-session-online')?.size).toBe(1)
    expect(listeners.get('hbu-session-logout')?.size).toBe(1)

    window.dispatchEvent(
      new CustomEvent('hbu-session-online', {
        detail: { studentId: SID_A, source: 'boot-session-restore' }
      })
    )
    await vi.waitFor(() => {
      expect(getSilentIdentityReadyStudentId()).toBe(SID_A)
    })
    expect(invoke).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new CustomEvent('hbu-session-logout', { detail: { manual: false } }))
    expect(getSilentIdentityReadyStudentId()).toBe('')

    installed.dispose()
    expect(listeners.get('hbu-session-online')?.size ?? 0).toBe(0)
    expect(listeners.get('hbu-session-logout')?.size ?? 0).toBe(0)
  })
})
