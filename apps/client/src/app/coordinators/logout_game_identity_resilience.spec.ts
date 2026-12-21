/**
 * F2（PRR#2b 复验）：限制存储（隐私模式 / 权限拒绝）下，游戏落盘身份清理会抛 `SecurityError`
 * （实测调用栈：`clearGameIdentityCaches` ← `handleLogout`）。登出 / 换号流程必须**仍然完成**：
 * 学号置空、UI 回未登录、无异常冒泡 —— 清理失败不得成为登出 / 换号链路上的第一处未保护
 * 存储访问（否则会话失效登出不收口，界面仍停留在「已登录」）。
 *
 * 模拟方式与复验探针同形：`localStorage.length` 读取即抛 SecurityError（清理函数的第一个访问），
 * 其余读写正常，因此本用例只考「清理失败」这一件事。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createAuthCoordinator } from './AuthCoordinator'
import { clearGameIdentityCaches } from '../../utils/api.js'
import { invokeNative, isTauriRuntime } from '../../platform/native'

vi.mock('../../platform/native', () => {
  const isTauri = vi.fn(() => false)
  return {
    invokeNative: vi.fn(async () => null),
    isTauriRuntime: isTauri,
    isNativeHostRuntime: () => isTauri()
  }
})

vi.mock('../../utils/test_account.js', () => ({
  TEST_ACCOUNT: { studentId: '2510231106' },
  isTestAccountSession: vi.fn(() => false),
  clearTestAccountSession: vi.fn()
}))

vi.mock('../../utils/test_account_fixtures.js', () => ({
  getTestAccountGrades: vi.fn(() => []),
  seedTestAccountCaches: vi.fn()
}))

vi.mock('../../utils/credential_storage.js', () => ({
  preservePortalRememberedPasswordOnLogout: vi.fn(async () => {}),
  ensureRememberedPasswordCached: vi.fn(async () => {})
}))

vi.mock('../../utils/notify_center.js', () => ({
  startNotificationMonitor: vi.fn(async () => {}),
  stopNotificationMonitor: vi.fn(async () => {})
}))

vi.mock('../../utils/widget_bridge', () => ({
  clearWidgetForLogout: vi.fn(async () => {})
}))

vi.mock('../../utils/cloud_sync.js', () => ({
  resetCloudSyncCooldownForSession: vi.fn(),
  runAutoCloudSyncAfterLogin: vi.fn(async () => {})
}))

vi.mock('../../utils/usage_tracker.js', () => ({
  initUsageTracker: vi.fn(),
  setUsageTrackingStudentId: vi.fn()
}))

vi.mock('../../utils/usage_uploader.js', () => ({
  scheduleUsageUpload: vi.fn()
}))

vi.mock('../../utils/local_reminder_scheduler', () => ({
  reconcileLocalReminders: vi.fn(async () => {}),
  clearRemindersForLogout: vi.fn(async () => {})
}))

vi.mock('../../utils/daily_access_key.js', () => ({
  clearDailyAccessGrant: vi.fn()
}))

const CURRENT_SID = '2024011001'
const NEXT_SID = '2024011002'

const storageMap = new Map<string, string>()

/** 限制存储：任何 `localStorage.length` 读取都抛 SecurityError（复验 E5 的实测形态） */
const createRestrictedStorage = () => ({
  get length(): number {
    const error = new Error('denied')
    error.name = 'SecurityError'
    throw error
  },
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value))
  },
  removeItem: (key: string) => {
    storageMap.delete(key)
  },
  key: () => null,
  clear: () => storageMap.clear()
})

const makeRuntime = () => {
  const role = ref<'student' | 'teacher'>('student')
  const state = {
    studentId: ref(CURRENT_SID),
    userUuid: ref('uuid-a'),
    role,
    setIdentityRole: (value: unknown) => { role.value = value === 'teacher' ? 'teacher' : 'student' },
    // 契约 D / P2-2：登出必须把在线会话态一并重置为未确认（复用认证状态层同一 ref）
    onlineSessionState: ref<'unknown' | 'cached_offline' | 'recovering' | 'online' | 'needs_login'>('online'),
    gradeData: ref<unknown[]>([{ id: 1 }]),
    gradeTeacherCache: ref(null),
    gradeTeacherCacheSid: ref(CURRENT_SID)
  }
  const applyViewState = vi.fn()
  const runtime = {
    state,
    navigation: { applyViewState, replaceHistorySnapshot: vi.fn() },
    session: {
      stopSessionKeepAlive: vi.fn(),
      stopElectricityKeepAlive: vi.fn(),
      stopJwxtRecoveryPolling: vi.fn(),
      startJwxtRecoveryPolling: vi.fn(),
      clearJwxtMaintenance: vi.fn(),
      markJwxtMaintenance: vi.fn(),
      persistSessionCookies: vi.fn(async () => {}),
      startSessionKeepAlive: vi.fn(),
      startElectricityKeepAlive: vi.fn(),
      notifySessionOnline: vi.fn(),
      markLoginSessionToken: vi.fn()
    },
    notification: { stopWidgetCrossDayTimer: vi.fn() },
    grade: { handleRefreshGrades: vi.fn(async () => {}) }
  } as unknown as Parameters<typeof createAuthCoordinator>[0]
  return { runtime, state, applyViewState }
}

beforeEach(() => {
  storageMap.clear()
  vi.clearAllMocks()
  vi.stubGlobal('localStorage', createRestrictedStorage())
  vi.stubGlobal('window', {
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    setTimeout: (fn: () => void) => globalThis.setTimeout(fn, 0),
    clearTimeout: vi.fn()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('F2：限制存储下游戏身份清理失败不得阻断登出 / 换号', () => {
  it('自动登出（manual:false）仍完成收口：学号置空、会话停机、无异常冒泡', async () => {
    storageMap.set('hbu_username', CURRENT_SID)
    const { runtime, state, applyViewState } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    // 前置：清理确实会抛 SecurityError（证明本用例真的在考「清理失败」这一件事）
    expect(() => clearGameIdentityCaches(CURRENT_SID)).toThrow(/denied/)

    await expect(
      auth.handleLogout({ manual: false, reason: 'temp_session_expired' })
    ).resolves.toBeUndefined()

    expect(state.studentId.value).toBe('')
    expect(state.userUuid.value).toBe('')
    expect(state.gradeData.value).toEqual([])
    expect(state.gradeTeacherCacheSid.value).toBe('')
    // 流程未被清理异常截断：重置之后的收口动作都执行到了
    expect(applyViewState).toHaveBeenCalledWith('home')
    expect(runtime.session.stopSessionKeepAlive).toHaveBeenCalled()
    expect(runtime.notification.stopWidgetCrossDayTimer).toHaveBeenCalled()
  })

  it('切换账号仍完成：学号切到新账号、无异常冒泡', () => {
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    expect(() => clearGameIdentityCaches(CURRENT_SID)).toThrow(/denied/)
    expect(() => auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student' })).not.toThrow()
    expect(state.studentId.value).toBe(NEXT_SID)
  })

  it('学生切教师时工号与角色同时落地，在线确认前保持 recovering', async () => {
    storageMap.set('hbu_session_cookies', 'previous-student-cookie')
    storageMap.set('hbu_session_cookie_time', '1234')
    storageMap.set('hbu_session_native_owner', 'previous-account')
    storageMap.set('hbu_training_options', '{"student":"old"}')
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)
    // #1061：在线验证结果由 Rust 在线切号命令给出，经 account-switched 负载交付。
    expect(() =>
      auth.handleAccountSwitch({ studentId: '20000000', role: 'teacher', onlineReady: true })
    ).not.toThrow()
    expect(state.studentId.value).toBe('20000000')
    expect(state.role.value).toBe('teacher')
    expect(state.onlineSessionState.value).toBe('recovering')
    expect(storageMap.get('hbu_username')).toBe('20000000')
    expect(storageMap.get('hbu_username_role')).toBe('teacher')
    expect(storageMap.get('hbu_session_cookies')).toBeUndefined()
    expect(storageMap.get('hbu_session_cookie_time')).toBeUndefined()
    expect(storageMap.has('hbu_session_native_owner')).toBe(false)
    expect(storageMap.get('hbu_training_options')).toBeUndefined()
    await vi.waitFor(() => {
      expect(runtime.session.notifySessionOnline).toHaveBeenCalledWith('account-switch')
    })
    expect(runtime.grade.handleRefreshGrades).not.toHaveBeenCalled()
    expect(runtime.session.startElectricityKeepAlive).not.toHaveBeenCalled()
  })

  it('教师切学生时恢复学生角色与学号，在线确认后才刷新学生成绩', async () => {
    const { runtime, state } = makeRuntime()
    state.studentId.value = '20000000'
    state.setIdentityRole('teacher')
    const auth = createAuthCoordinator(runtime)
    auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student', onlineReady: true })
    expect(state.studentId.value).toBe(NEXT_SID)
    expect(state.role.value).toBe('student')
    expect(state.onlineSessionState.value).toBe('recovering')
    await vi.waitFor(() => {
      expect(runtime.session.notifySessionOnline).toHaveBeenCalledWith('account-switch')
      expect(runtime.grade.handleRefreshGrades).toHaveBeenCalled()
    })
  })

  it('在线验证未通过时不得标记在线，转缓存离线并启动恢复轮询', async () => {
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)
    auth.handleAccountSwitch({
      studentId: '20000000',
      role: 'teacher',
      onlineReady: false,
      needsLogin: false,
      failureReason: '网络异常'
    })
    expect(state.onlineSessionState.value).toBe('cached_offline')
    expect(runtime.session.startJwxtRecoveryPolling).toHaveBeenCalled()
    expect(runtime.session.notifySessionOnline).not.toHaveBeenCalled()
    expect(runtime.grade.handleRefreshGrades).not.toHaveBeenCalled()
  })

  it('目标账号需要重新登录时标记 needs_login 且不启动自动恢复轮询', async () => {
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)
    auth.handleAccountSwitch({
      studentId: '20000000',
      role: 'teacher',
      onlineReady: false,
      needsLogin: true,
      failureReason: '目标账号需要重新登录'
    })
    expect(state.onlineSessionState.value).toBe('needs_login')
    expect(runtime.session.markJwxtMaintenance).toHaveBeenCalledWith(
      expect.stringContaining('重新登录'),
      expect.objectContaining({ phase: 'need_login' })
    )
    expect(runtime.session.startJwxtRecoveryPolling).not.toHaveBeenCalled()
    expect(runtime.session.notifySessionOnline).not.toHaveBeenCalled()
  })

  it('账号连续切换后，迟到的旧账号在线初始化不得覆盖新账号状态', async () => {
    const { runtime, state } = makeRuntime()
    let releaseFirst: () => void = () => {}
    runtime.session.persistSessionCookies = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve }))
      .mockResolvedValue(undefined)
    const auth = createAuthCoordinator(runtime)
    auth.handleAccountSwitch({ studentId: '20000000', role: 'teacher', onlineReady: true })
    auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student', onlineReady: true })
    // 第二个（新账号）切换先完成初始化并确认在线
    await vi.waitFor(() => {
      expect(runtime.session.notifySessionOnline).toHaveBeenCalledTimes(1)
    })
    // 第一个（旧账号）迟到的持久化完成后，不得再次确认在线或改写身份
    releaseFirst()
    await Promise.resolve()
    await Promise.resolve()
    expect(state.studentId.value).toBe(NEXT_SID)
    expect(state.role.value).toBe('student')
    expect(runtime.session.notifySessionOnline).toHaveBeenCalledTimes(1)
  })

  it('手动登出（manual:true）同样收口：清缓存失败不阻断学号置空与回首页', async () => {
    storageMap.set('hbu_username', CURRENT_SID)
    const { runtime, state, applyViewState } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    // 手动登出链路的第一处清理（clearUserScopedCaches → 游戏身份清理）在限制存储下抛错
    expect(() => clearGameIdentityCaches(CURRENT_SID)).toThrow(/denied/)

    await expect(auth.handleLogout({ manual: true })).resolves.toBeUndefined()

    expect(state.studentId.value).toBe('')
    expect(applyViewState).toHaveBeenCalledWith('home')
    expect(storageMap.get('hbu_manual_logout')).toBe('true')
  })

  /**
   * P2-2（复验修复）：登出必须把在线会话态重置为未确认（`unknown`）。
   *
   * 旧实现只清 `studentId`，留下「sessionVerified=true 但身份为空」的不一致态：
   * 当前虽无身份可注入，但任何 `studentId` 回填（缓存 / 恢复链）都会立刻被当作
   * 「已确认会话」放行游戏身份。行为级断言直接驱动真实 `AuthCoordinator.handleLogout`。
   */
  it('登出后会话态重置为未确认（sessionVerified=false），不再遗留 online', async () => {
    storageMap.set('hbu_username', CURRENT_SID)
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    // 前置：会话已确认（online）—— 这正是复验实测的不一致态起点
    expect(state.onlineSessionState.value).toBe('online')

    await expect(auth.handleLogout({ manual: false, reason: 'temp_session_expired' })).resolves.toBeUndefined()

    expect(state.onlineSessionState.value).toBe('unknown')
    // 与 auth store 的 sessionVerified 同源：unknown ⇒ 未确认 ⇒ 游戏侧不承认身份
    expect(state.onlineSessionState.value === 'online').toBe(false)
    expect(state.studentId.value).toBe('')
  })

  it('手动登出同样把会话态重置为未确认（两条登出路径不得分叉）', async () => {
    storageMap.set('hbu_username', CURRENT_SID)
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    expect(state.onlineSessionState.value).toBe('online')
    await expect(auth.handleLogout({ manual: true })).resolves.toBeUndefined()
    expect(state.onlineSessionState.value).toBe('unknown')
  })

  it('#1409：Tauri 环境下退出登录与切号会调用 app_center_clear_profile_data 清理旧学号容器，失败时兜底关闭窗口', async () => {
    vi.mocked(isTauriRuntime).mockReturnValue(true)
    const { runtime, state } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    // 1. 切号（CURRENT_SID -> NEXT_SID）立即清理旧学号持久化容器
    auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student' })
    expect(state.studentId.value).toBe(NEXT_SID)
    expect(invokeNative).toHaveBeenCalledWith('app_center_clear_profile_data', {
      studentId: CURRENT_SID
    })

    // 同一账号重复触发不误清当前账号容器
    vi.mocked(invokeNative).mockClear()
    auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student' })
    expect(invokeNative).not.toHaveBeenCalledWith(
      'app_center_clear_profile_data',
      expect.anything()
    )

    // 2. 退出登录时清理退出前学号容器；若新命令报错则平滑降级到 app_center_close_all_windows
    vi.mocked(invokeNative).mockImplementation(async (cmd: string) => {
      if (cmd === 'app_center_clear_profile_data') {
        throw new Error('command unavailable')
      }
      return null
    })
    await expect(auth.handleLogout({ manual: true })).resolves.toBeUndefined()
    await Promise.resolve()
    expect(invokeNative).toHaveBeenCalledWith('app_center_clear_profile_data', {
      studentId: NEXT_SID
    })
    expect(invokeNative).toHaveBeenCalledWith('app_center_close_all_windows')
  })

  it('#1442：自动登出（manual:false）与切号均必须彻底清理 OIDC keyring 会话并广播登出事件，在线切号后静默建号', async () => {
    vi.mocked(isTauriRuntime).mockReturnValue(true)
    vi.mocked(invokeNative).mockImplementation(async (cmd: string) => {
      if (cmd === 'identity_oidc_logout') {
        return { ok: true, kind: 'oidc_logout_ok', message: '已退出登录' }
      }
      if (cmd === 'identity_silent_bootstrap') {
        return { ok: true, status: 'issued', student_id: NEXT_SID, exp: 1_900_000_000 }
      }
      return null
    })
    const { runtime } = makeRuntime()
    const auth = createAuthCoordinator(runtime)

    // 1. 自动登出（manual:false）：必须调用 identity_oidc_logout 且派发 hbu-session-logout
    await auth.handleLogout({ manual: false, reason: 'temp_session_expired' })
    expect(invokeNative).toHaveBeenCalledWith('identity_oidc_logout')
    expect(window.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'hbu-session-logout',
        detail: expect.objectContaining({ studentId: CURRENT_SID, manual: false })
      })
    )

    // 2. 切号（CURRENT_SID -> NEXT_SID，onlineReady:true）：立即清旧号 keyring + 广播登出 + 新号静默建号
    vi.mocked(invokeNative).mockClear()
    vi.mocked(window.dispatchEvent).mockClear()
    runtime.state.studentId.value = CURRENT_SID
    auth.handleAccountSwitch({ studentId: NEXT_SID, role: 'student', onlineReady: true })

    expect(invokeNative).toHaveBeenCalledWith('identity_oidc_logout')
    expect(window.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'hbu-session-logout',
        detail: expect.objectContaining({
          studentId: CURRENT_SID,
          manual: false,
          reason: 'account-switch'
        })
      })
    )
    await vi.waitFor(() => {
      expect(invokeNative).toHaveBeenCalledWith('identity_silent_bootstrap')
    })
  })
})
