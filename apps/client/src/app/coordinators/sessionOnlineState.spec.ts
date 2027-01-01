// src/app/coordinators/sessionOnlineState.spec.ts
//
// GitHub #659：onlineSessionState 状态流转测试
//   - restoreCachedIdentityFromLocal → cached_offline（isLoggedIn 仍为 true）
//   - 恢复开始 → recovering（attemptOnlineRecovery）
//   - 恢复成功 → online（notifySessionOnline / 恢复成功路径）
//   - 恢复失败 → cached_offline（相位 failed 联动）
//   - 明确需重登 → needs_login（无可用凭据）
//   - 离线缓存回归：在线失效但本地缓存存在时缓存身份可展示、
//     手动登录可接管、不清成绩缓存

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, watch } from 'vue'
import { capturePrivacySession, setPrivacyAccount, setPrivacyChoice } from '../../utils/privacy_options'
import { resetLoginGate } from './sessionGate'
import { createSessionCoordinator } from './SessionCoordinator'
import { invokeNative } from '../../platform/native'
import { startNotificationMonitor } from '../../utils/notify_center.js'
import { runAutoCloudSyncAfterLogin } from '../../utils/cloud_sync.js'
import { loadChaoxingStoredPassword, loadPortalStoredPassword } from '../../composables/useSessionCredentials.js'
import type { OnlineSessionState } from '../../stores/auth'

vi.mock('../../platform/native', () => ({
  invokeNative: vi.fn(),
  isTauriRuntime: vi.fn(() => true)
}))

vi.mock('../../composables/useSessionCredentials.js', () => ({
  loadPortalStoredPassword: vi.fn(),
  loadChaoxingStoredPassword: vi.fn()
}))

vi.mock('../../utils/test_account.js', () => ({
  TEST_ACCOUNT: { studentId: '2510231106' },
  isTestAccountStudentId: vi.fn(() => false),
  isTestAccountSession: vi.fn(() => false),
  isTestAccountCredentials: vi.fn(() => false)
}))

vi.mock('../../utils/test_account_fixtures.js', () => ({
  getTestAccountGrades: vi.fn(() => []),
  seedTestAccountCaches: vi.fn()
}))

vi.mock('../../utils/api.js', () => ({
  clearGameIdentityCaches: vi.fn(),
  setCachedData: vi.fn()
}))

vi.mock('../../utils/notify_center.js', () => ({
  stopNotificationMonitor: vi.fn(),
  startNotificationMonitor: vi.fn(() => Promise.resolve())
}))

vi.mock('../../utils/session_credentials', () => ({ clearAllSessionCredentials: vi.fn() }))
vi.mock('../../utils/identity_silent_session', () => ({ resetSilentIdentityBootstrapState: vi.fn() }))

vi.mock('../../utils/cloud_sync.js', () => ({
  resetCloudSyncCooldownForSession: vi.fn(),
  runAutoCloudSyncAfterLogin: vi.fn(() => Promise.resolve())
}))

// ─── 测试基建 ───────────────────────────────────────────────────────────────

const storageMap = new Map<string, string>()
const stubStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value))
  },
  removeItem: (key: string) => {
    storageMap.delete(key)
  },
  clear: () => storageMap.clear()
}
let gradeCacheCleared = false

const makeState = () => ({
  role: ref<'student' | 'teacher'>('student'),
  studentId: ref(''),
  userUuid: ref(''),
  gradeData: ref<unknown[]>([]),
  gradeTeacherCache: ref(null),
  gradeTeacherCacheSid: ref(''),
  jwxtMaintenanceMode: ref(false),
  jwxtMaintenanceHint: ref(''),
  jwxtMaintenanceDetail: ref(''),
  jwxtRecoveryPhase: ref('idle'),
  jwxtLastCheckTime: ref(''),
  jwxtSessionLastError: ref(''),
  onlineSessionState: ref<OnlineSessionState>('unknown'),
  mutable: {
    sessionKeepAliveTimer: null as number | null,
    electricityKeepAliveTimer: null as number | null,
    jwxtRecoveryTimer: null as number | null,
    jwxtRecoveryInFlight: false
  }
})

const makeCoordinator = () => {
  const state = makeState()
  const runtime = {
    state: { ...state, setIdentityRole: (value: unknown) => {
      state.role.value = value === 'teacher' ? 'teacher' : 'student'
    } },
    auth: { handleLogout: vi.fn() },
    navigation: {}
  } as unknown as Parameters<typeof createSessionCoordinator>[0]
  const coordinator = createSessionCoordinator(runtime)
  return { state, runtime, coordinator }
}

const flushAsync = async (times = 10) => {
  for (let i = 0; i < times; i += 1) await Promise.resolve()
}

beforeEach(() => {
  storageMap.clear()
  gradeCacheCleared = false
  resetLoginGate()
  vi.clearAllMocks()
  vi.stubGlobal('localStorage', stubStorage)
  vi.stubGlobal('window', {
    dispatchEvent: vi.fn(),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn()
  })
  vi.mocked(invokeNative).mockImplementation(async (command: string) => {
    if (command === 'get_cookies') return 'session_cookie=1'
    if (command === 'set_offline_user_context') return null
    if (command === 'restore_session') return { student_id: '2023000001' }
    if (command === 'login') return { student_id: '2023000001' }
    throw new Error(`unexpected native command: ${command}`)
  })
  // 记录成绩缓存是否被清除（离线回归断言：不得清缓存）
  const originalRemoveItem = stubStorage.removeItem
  stubStorage.removeItem = (key: string) => {
    if (String(key).startsWith('grades:')) gradeCacheCleared = true
    originalRemoveItem(key)
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ─── 1. 缓存身份 ≠ 在线会话 ─────────────────────────────────────────────────

describe('#659 缓存身份恢复（cached_offline）', () => {
  it('恢复本地缓存身份：onlineSessionState=cached_offline，isLoggedIn 语义不变', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')

    const ok = await coordinator.restoreCachedIdentityFromLocal()
    expect(ok).toBe(true)
    expect(state.studentId.value).toBe('2023000001')
    // isLoggedIn（studentId 非空）行为保持不变
    expect(state.studentId.value.length > 0).toBe(true)
    // 但在线会话状态明确为「未恢复」
    expect(state.onlineSessionState.value).toBe('cached_offline')
    // 通知 Rust 侧离线上下文
    expect(vi.mocked(invokeNative)).toHaveBeenCalledWith(
      'set_offline_user_context',
      expect.anything()
    )
  })

  it('在线失效但本地缓存存在：缓存身份可展示、成绩缓存不被清除', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    gradeCacheCleared = false

    await coordinator.restoreCachedIdentityFromLocal()
    // 在线会话恢复失败（cookie 恢复失败）
    vi.mocked(invokeNative).mockRejectedValueOnce(new Error('会话已失效'))
    const restored = await coordinator.tryRestoreSession()
    expect(restored).toBe(false)
    expect(state.studentId.value).toBe('2023000001')
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(gradeCacheCleared).toBe(false)
  })
})

describe('#1043 扫码临时会话的网络异常不应被误判为登出', () => {
  const primeTempIdentity = async (cookies = true) => {
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_qr_temp')
    storageMap.set('hbu_login_temporary', '1')
    if (cookies) storageMap.set('hbu_session_cookies', 'cookie=1')
    const ctx = makeCoordinator()
    await ctx.coordinator.restoreCachedIdentityFromLocal()
    return ctx
  }

  it('离线冷启动且无 cookie：保留本地身份、不自动退出', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { coordinator, runtime, state } = await primeTempIdentity(false)
    expect(await coordinator.tryRestoreSession()).toBe(false)
    expect(state.studentId.value).toBe('2023000001')
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(runtime.auth.handleLogout).not.toHaveBeenCalled()
  })

  it('扫码会话恢复遇到网络超时：不触发自动登出', async () => {
    const { coordinator, runtime, state } = await primeTempIdentity()
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'restore_session') throw new Error('network timeout')
      if (command === 'set_offline_user_context') return null
      throw new Error('unexpected command')
    })
    expect(await coordinator.tryRestoreSession()).toBe(false)
    expect(runtime.auth.handleLogout).not.toHaveBeenCalled()
    expect(state.studentId.value).toBe('2023000001')
    expect(state.onlineSessionState.value).toBe('cached_offline')
  })

  it('扫码会话恢复明确 401：仍按临时会话失效登出', async () => {
    const { coordinator, runtime } = await primeTempIdentity()
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'restore_session') throw new Error('401 session expired')
      return null
    })
    expect(await coordinator.tryRestoreSession()).toBe(false)
    expect(runtime.auth.handleLogout).toHaveBeenCalledWith(expect.objectContaining({
      manual: false
    }))
  })

  it('扫码会话保活断网：降为缓存离线并等待恢复，不踢用户', async () => {
    const { coordinator, runtime, state } = await primeTempIdentity()
    state.onlineSessionState.value = 'online'
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'refresh_session') throw new Error('failed to fetch: network unavailable')
      return null
    })
    await coordinator.refreshSessionSilently()
    expect(runtime.auth.handleLogout).not.toHaveBeenCalled()
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(state.studentId.value).toBe('2023000001')
  })

  it('扫码会话保活明确认证过期：维持原有安全收口', async () => {
    const { coordinator, runtime } = await primeTempIdentity()
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'refresh_session') throw new Error('401 Unauthorized: session expired')
      return null
    })
    await coordinator.refreshSessionSilently()
    expect(runtime.auth.handleLogout).toHaveBeenCalledWith(expect.objectContaining({
      manual: false
    }))
  })
})

// ─── 2. 状态流转：cached_offline → recovering → online / cached_offline ─────

describe('按账号恢复会话', () => {
  it('原生端确认加密保存后只保留账号标记，默认不再向 WebView 请求 Cookie', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000001'
    storageMap.set('hbu_session_cookies', 'legacy=1')
    vi.mocked(invokeNative).mockImplementation(async command => {
      if (command === 'checkpoint_session') return true
      if (command === 'restore_latest_session') return { student_id: '2023000001' }
      throw new Error('unexpected command')
    })
    await coordinator.persistSessionCookies()
    expect(storageMap.has('hbu_session_cookies')).toBe(false)
    expect(storageMap.get('hbu_session_native_owner')).toBe(state.studentId.value)
    expect(vi.mocked(invokeNative).mock.calls.map(([cmd]) => cmd)).toEqual(['checkpoint_session'])
    expect(await coordinator.tryRestoreSession()).toBe(true)
    expect(invokeNative).toHaveBeenCalledWith('restore_latest_session', { studentId: '2023000001' })
  })

  it('没有确认证据或已换账号时，不能误删旧记录或写入恢复标记', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000001'
    storageMap.set('hbu_session_cookies', 'legacy=1')
    vi.mocked(invokeNative).mockResolvedValueOnce(false)
    await coordinator.persistSessionCookies()
    expect(storageMap.get('hbu_session_cookies')).toBe('legacy=1')
    vi.mocked(invokeNative).mockImplementationOnce(async () => {
      state.studentId.value = '2023000002'
      return true
    })
    await coordinator.persistSessionCookies()
    expect(storageMap.get('hbu_session_cookies')).toBe('legacy=1')
    expect(storageMap.has('hbu_session_native_owner')).toBe(false)
  })

  it('本机存储暂不可用时当前会话仍能保活，不能将本次验证结果用于下一次登录', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000001'
    storageMap.set('hbu_login_session_token', 'first')
    vi.mocked(invokeNative).mockImplementation(async command => {
      if (command === 'checkpoint_session') return false
      if (command === 'refresh_session') return { student_id: state.studentId.value }
      throw new Error('unexpected command')
    })
    await coordinator.persistSessionCookies()
    expect(await coordinator.refreshSessionVerified()).toBe(true)
    expect(storageMap.has('hbu_session_native_owner')).toBe(false)
    expect(storageMap.has('hbu_session_cookies')).toBe(false)
    vi.mocked(invokeNative).mockImplementationOnce(async () => {
      storageMap.set('hbu_login_session_token', 'second')
      return { student_id: state.studentId.value }
    })
    expect(await coordinator.refreshSessionVerified()).toBe(false)
    expect(await coordinator.refreshSessionVerified()).toBe(false)
    expect(vi.mocked(invokeNative).mock.calls.filter(([cmd]) => cmd === 'refresh_session')).toHaveLength(2)
  })

  it('原生恢复失败后不重复请求，不回退到旧 Cookie 或其他账号', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000001'
    storageMap.set('hbu_session_native_owner', '2023000001')
    storageMap.set('hbu_session_cookies', 'stale=1')
    vi.mocked(invokeNative).mockRejectedValue(new Error('network timeout'))
    expect(await coordinator.tryRestoreSession()).toBe(false)
    expect(await coordinator.tryRestoreLatestSession()).toBe(false)
    expect(vi.mocked(invokeNative).mock.calls).toEqual([
      ['restore_latest_session', { studentId: '2023000001' }]
    ])
  })

  it('旧 cookie 验证出的账号不一致时不替换当前身份', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000002'
    storageMap.set('hbu_session_cookies', 'synthetic=1')
    expect(await coordinator.tryRestoreSession()).toBe(false)
    expect(state.studentId.value).toBe('2023000002')
    expect(invokeNative).toHaveBeenCalledWith('restore_session', {
      cookies: 'synthetic=1', studentId: '2023000002'
    })
  })

  it('选择历史会话之前把目标账号给原生端，在等待期间切号则忽略旧结果', async () => {
    const { coordinator, state } = makeCoordinator()
    state.studentId.value = '2023000002'
    vi.mocked(invokeNative).mockImplementation(async () => {
      state.studentId.value = '2023000001'
      return { student_id: '2023000002' }
    })
    expect(await coordinator.tryRestoreLatestSession()).toBe(false)
    expect(invokeNative).toHaveBeenCalledWith('restore_latest_session', { studentId: '2023000002' })
    expect(state.studentId.value).toBe('2023000001')
  })
})

describe('#659 状态流转', () => {
  it('教师工号恢复成功不启动学生电费定时器、通知或云同步', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '20000000')
    storageMap.set('hbu_login_role', 'teacher')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_session_cookies', 'teacher-cookie=1')
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'restore_session') return { student_id: '20000000', role: 'teacher' }
      if (command === 'get_cookies') return 'teacher-cookie=1'
      if (command === 'set_offline_user_context') return null
      throw new Error(`unexpected teacher command: ${command}`)
    })
    await coordinator.restoreCachedIdentityFromLocal()
    expect(await coordinator.attemptOnlineRecovery({ silent: true })).toBe(true)
    expect(state.studentId.value).toBe('20000000')
    expect(state.role.value).toBe('teacher')
    expect(state.onlineSessionState.value).toBe('online')
    expect(state.mutable.electricityKeepAliveTimer).toBeNull()
    expect(startNotificationMonitor).not.toHaveBeenCalled()
    expect(runAutoCloudSyncAfterLogin).not.toHaveBeenCalled()
    expect(invokeNative).not.toHaveBeenCalledWith('refresh_electricity_token')
  })

  it('切到离线账号后，恢复上线只恢复目标账号已经同意的统计', async () => {
    const { createAuthCoordinator } = await import('./AuthCoordinator')
    const { runtime, state, coordinator } = makeCoordinator()
    Object.assign(runtime, { session: coordinator })
    Object.assign(runtime.navigation, { applyViewState: vi.fn(), replaceHistorySnapshot: vi.fn() })
    const auth = createAuthCoordinator(runtime)
    const sid = '2023000001'
    const stop = watch(state.studentId, setPrivacyAccount, { flush: 'sync' })
    try {
      state.studentId.value = sid
      setPrivacyChoice('usageStats', true)
      state.studentId.value = '2023000002'
      auth.handleAccountSwitch({ studentId: sid, role: 'student', onlineReady: false })
      expect(state.onlineSessionState.value).toBe('cached_offline')
      expect(capturePrivacySession('usageStats', sid)).toBeNull()
      vi.mocked(invokeNative).mockImplementation(async command => {
        if (command === 'restore_latest_session') return { student_id: sid }
        if (command === 'checkpoint_session') return true
        return null
      })
      expect(await coordinator.attemptOnlineRecovery({ silent: true })).toBe(true)
      expect(capturePrivacySession('usageStats', sid)).not.toBeNull()
      expect(capturePrivacySession('usageStats', '2023000002')).toBeNull()
    } finally {
      stop()
      setPrivacyAccount('')
    }
  })

  it('恢复进行中 → recovering；恢复成功 → online；恢复失败 → cached_offline', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    storageMap.set('hbu_session_cookies', 'cookie=1')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    // 恢复开始（可在 silent 轮询中触发）；同步段即进入「正在恢复」
    const recoveryPromise = coordinator.attemptOnlineRecovery({ silent: true })
    expect(state.onlineSessionState.value).toBe('recovering')
    const ok = await recoveryPromise
    expect(ok).toBe(true)
    // restore_session 成功 → notifySessionOnline → online
    expect(state.onlineSessionState.value).toBe('online')
    expect(state.jwxtRecoveryPhase.value).toBe('idle')
  })

  it('恢复失败 → 相位 failed → onlineSessionState 回落 cached_offline', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    await coordinator.restoreCachedIdentityFromLocal()

    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'restore_session' || command === 'restore_latest_session') {
        throw new Error('会话恢复失败: 网络异常')
      }
      if (command === 'login') return { student_id: '2023000001' }
      if (command === 'get_cookies') return 'session_cookie=1'
      if (command === 'set_offline_user_context') return null
      throw new Error(`unexpected native command: ${command}`)
    })
    vi.mocked(loadPortalStoredPassword).mockResolvedValue(null)
    vi.mocked(loadChaoxingStoredPassword).mockResolvedValue(null)

    const ok = await coordinator.attemptOnlineRecovery({ silent: false })
    expect(ok).toBe(false)
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(state.jwxtRecoveryPhase.value).toBe('failed')
    // 本地缓存身份仍在（不踢登录页）
    expect(state.studentId.value).toBe('2023000001')
  })

  it('无可用凭据且恢复失败 → needs_login', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    await coordinator.restoreCachedIdentityFromLocal()

    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'restore_session' || command === 'restore_latest_session') {
        throw new Error('会话已过期')
      }
      if (command === 'get_cookies') return 'session_cookie=1'
      if (command === 'set_offline_user_context') return null
      throw new Error(`unexpected native command: ${command}`)
    })
    vi.mocked(loadPortalStoredPassword).mockResolvedValue(null)
    vi.mocked(loadChaoxingStoredPassword).mockResolvedValue(null)

    await coordinator.handleRetrySessionRecovery()
    await flushAsync()
    expect(state.onlineSessionState.value).toBe('needs_login')
    expect(state.jwxtRecoveryPhase.value).toBe('need_login')
    // 缓存身份保留、缓存未清
    expect(state.studentId.value).toBe('2023000001')
    expect(gradeCacheCleared).toBe(false)
  })

  it('已登录自动恢复成功路径：notifySessionOnline 显式置 online', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    storageMap.set('hbu_session_cookies', 'cookie=1')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    coordinator.notifySessionOnline('session-restore')
    expect(state.onlineSessionState.value).toBe('online')
    expect(state.jwxtMaintenanceMode.value).toBe(false)
  })

  it('登出后 clearJwxtMaintenance：onlineSessionState 回到 unknown', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')
    // 模拟 AuthCoordinator 登出：清空身份后再清维护态
    state.studentId.value = ''
    coordinator.clearJwxtMaintenance()
    expect(state.onlineSessionState.value).toBe('unknown')
  })
})

// ─── 3. #962：clearJwxtMaintenance 无验证不得升级为 online ─────────────────

describe('#962 维护解除 ≠ 会话确认（无验证不得升级 online）', () => {
  it('cached_offline + 维护解除事件（active:false）→ 保持 cached_offline，sessionVerified 语义不被污染', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    // 先处于维护态，再收到「维护解除」事件（无任何网络验证）
    coordinator.markJwxtMaintenance('教务系统维护中', { phase: 'maintenance' })
    expect(state.jwxtMaintenanceMode.value).toBe(true)
    coordinator.handleJwxtMaintenanceEvent({ detail: { active: false } })

    // 修复前：cached_offline 被无验证升级为 online；修复后：保持 cached_offline 等真实验证
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(state.jwxtMaintenanceMode.value).toBe(false)
    expect(state.jwxtRecoveryPhase.value).toBe('idle')
  })

  it('boot 早期 clearJwxtMaintenance（无验证）：cached_offline 保持，不升级', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    // useAppRuntime.ts:204 的 boot 早期调用：只清维护横幅，不动会话状态
    coordinator.clearJwxtMaintenance()
    expect(state.onlineSessionState.value).toBe('cached_offline')
  })

  it('unknown + boot 早期清理：保持 unknown（身份为空时仍回到 unknown 的登出收口语义保留）', async () => {
    const { coordinator, state } = makeCoordinator()
    coordinator.clearJwxtMaintenance()
    expect(state.onlineSessionState.value).toBe('unknown')
  })

  it('后台自动重登成功（显式登录信号，confirmOnline 内部路径）→ online 仍被建立', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    storageMap.set('hbu_session_cookies', 'cookie=1')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    // 会话刷新失败（auth 类错误）→ 走后台自动重登；门户密码登录成功
    vi.mocked(invokeNative).mockImplementation(async (command: string) => {
      if (command === 'refresh_session') throw new Error('登录已过期')
      if (command === 'login') return { student_id: '2023000001' }
      if (command === 'get_cookies') return 'session_cookie=1'
      if (command === 'set_offline_user_context') return null
      throw new Error(`unexpected native command: ${command}`)
    })
    vi.mocked(loadPortalStoredPassword).mockResolvedValue({
      username: '2023000001',
      password: 'stored-password',
      backendRestorable: false
    } as unknown as Awaited<ReturnType<typeof loadPortalStoredPassword>>)

    await coordinator.refreshSessionSilently({})
    // relogged 成功 = 真实 CAS 登录成功 → online（该分支没有后续 notifySessionOnline）
    expect(state.onlineSessionState.value).toBe('online')
    expect(state.jwxtMaintenanceMode.value).toBe(false)
  })

  it('恢复成功路径仍正常：attemptOnlineRecovery 成功 → notifySessionOnline → online（回归护栏）', async () => {
    const { coordinator, state } = makeCoordinator()
    storageMap.set('hbu_username', '2023000001')
    storageMap.set('hbu_login_method', 'portal_password')
    storageMap.set('hbu_login_temporary', '0')
    storageMap.set('hbu_session_cookies', 'cookie=1')
    await coordinator.restoreCachedIdentityFromLocal()
    expect(state.onlineSessionState.value).toBe('cached_offline')

    const ok = await coordinator.attemptOnlineRecovery({ silent: true })
    expect(ok).toBe(true)
    expect(state.onlineSessionState.value).toBe('online')
  })
})
