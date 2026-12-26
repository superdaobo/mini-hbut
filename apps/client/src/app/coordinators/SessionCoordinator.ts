/**
 * 会话 Coordinator（Phase 5：#574）
 *
 * 从 App.vue 迁出的会话恢复（cookie 桥接 / 自动重登 / 后台轮询）、
 * keep-alive 定时刷新、JWXT 维护状态与测试账号会话逻辑。
 * 登录态以 AuthStore 为生产状态源，通过 state 读写。
 */
import type { AppRuntime, SessionCoordinator } from '../contracts/runtime'
import {
  SESSION_COOKIE_KEY,
  SESSION_COOKIE_TIME_KEY,
  COOKIE_SNAPSHOT_KEY,
  LOGIN_SESSION_TOKEN_KEY,
  LOGIN_METHOD_KEY,
  LOGIN_TEMP_FLAG_KEY,
  LOGOUT_REASON_KEY,
  TEMP_SESSION_EXPIRED_REASON,
  JWXT_MAINTENANCE_KEY,
  JWXT_MAINTENANCE_TIME_KEY,
  JWXT_MAINTENANCE_HINT_KEY,
  JWXT_MAINTENANCE_DETAIL_KEY,
  JWXT_MAINTENANCE_PHASE_KEY,
  SESSION_REFRESH_INTERVAL,
  ELECTRICITY_REFRESH_INTERVAL,
  JWXT_RECOVERY_INTERVAL
} from '../state/constants'
import { saveRememberedUsername, getRememberedUsername } from '../../utils/remembered_username'
import { isValidStudentId } from '../../utils/student_id.js'
import { isTeacherRoleValue, normalizeLoginRole } from '../../utils/login_role.js'
import { normalizePortalAccountId } from '../../utils/portal_account.js'
import {
  TEST_ACCOUNT,
  isTestAccountSession
} from '../../utils/test_account.js'
import { getTestAccountGrades, seedTestAccountCaches } from '../../utils/test_account_fixtures.js'
import { loadChaoxingStoredPassword, loadPortalStoredPassword } from '../../composables/useSessionCredentials.js'
import { setCachedData } from '../../utils/api.js'
import { startNotificationMonitor } from '../../utils/notify_center.js'
import { resetCloudSyncCooldownForSession, runAutoCloudSyncAfterLogin } from '../../utils/cloud_sync.js'
import { invokeNative, isTauriRuntime } from '../../platform/native'
import { maybeVerifyCampusIdentity } from '../../utils/school_verify'
import { runExclusiveLogin, isLoginInFlight } from './sessionGate'
import { createSessionBridge } from './sessionBridge'
import {
  LOGIN_METHOD_CHAOXING_PASSWORD,
  LOGIN_METHOD_PORTAL_PASSWORD
} from './loginOutcome'
import {
  isLoginCooldownActive,
  loginCooldownRemainingMs,
  noteLoginCooldownFromError,
  noteLoginSuccess
} from './loginCooldown'

export const createSessionCoordinator = (runtime: AppRuntime): SessionCoordinator => {
  const { state } = runtime
  const hasTauri = isTauriRuntime()
  const invoke = <T = Record<string, any>>(command: string, args?: Record<string, unknown>) =>
    invokeNative<T>(command, args)

  // ── 桥接 / Cookie ────────────────────────────────────────────────────
  const { restoreSessionViaBridge, importCookiesViaBridge } = createSessionBridge(hasTauri)

  const persistSessionCookies = async () => {
    if (isTestAccountSession()) return
    if (!hasTauri) return
    try {
      const cookies = await invoke('get_cookies')
      if (cookies) {
        localStorage.setItem(SESSION_COOKIE_KEY, String(cookies))
        localStorage.setItem(SESSION_COOKIE_TIME_KEY, Date.now().toString())
        // #1307 + goal-18：新版本走学号核验（远程开关默认关、仅桌面/iOS），否则照旧上报；失败静默、不阻塞登录
        maybeVerifyCampusIdentity(String(state.studentId.value || ''), String(cookies))
      }
    } catch (e) {
      console.warn('[Session] 保存 cookies 失败:', e)
    }
  }

  // ── 会话状态判定 ─────────────────────────────────────────────────────
  /**
   * 会话恢复/自动重登链的**统一收口**：写入学号与登录身份。
   *
   * 身份以教务系统返回为准（后端 `UserInfo.role`）；旧缓存/旧后端没有该字段时
   * 保持当前值不变（默认学生），避免把已识别的教师身份重置掉。
   */
  const applyRestoredIdentity = (userInfo: Record<string, unknown> | null | undefined) => {
    const role = String(userInfo?.role || 'student').trim()
    const sid = saveRememberedUsername(userInfo?.student_id ?? userInfo?.studentId, role)
    if (!sid) return false
    // 前端入口选择不参与认证；只使用已恢复的后端角色更新 Pinia。
    state.studentId.value = sid
    // 旧版 Coordinator 测试桩可能未提供角色 setter；生产 AppState 始终会提供。
    if (typeof state.setIdentityRole === 'function') state.setIdentityRole(role)
    return true
  }

  /**
   * #1061：恢复 / 自动重登的结果必须与**当前目标账号**一致，否则拒绝采纳。
   *
   * 防止旧账号凭据（全局记住密码 / 学习通凭据 / 最近会话）在切号后被用于
   * 恢复出错误的账号身份（串号）。目标账号为空（冷启动尚未恢复身份）时不设限。
   */
  const matchesCurrentTarget = (userInfo: Record<string, unknown> | null | undefined) => {
    const expected = String(state.studentId.value || '').trim()
    if (!expected) return true
    const role = normalizeLoginRole(userInfo?.role)
    const actual = normalizePortalAccountId(
      (userInfo?.student_id ?? userInfo?.studentId) as string | number | null | undefined,
      role
    )
    return actual !== '' && actual === expected
  }

  const markLoginSessionToken = () => {
    try {
      localStorage.setItem(LOGIN_SESSION_TOKEN_KEY, `${Date.now()}`)
    } catch {
      // ignore
    }
  }

  const isTemporaryLoginSession = () => {
    const method = String(localStorage.getItem(LOGIN_METHOD_KEY) || '').trim()
    const marked = localStorage.getItem(LOGIN_TEMP_FLAG_KEY) === '1'
    return marked || method.endsWith('_temp')
  }

  const isManualLogout = () => localStorage.getItem('hbu_manual_logout') === 'true'
  const isDeviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

  // ── 测试账号 ─────────────────────────────────────────────────────────
  const restoreTestAccountSession = () => {
    if (!isTestAccountSession()) return false
    const sid = TEST_ACCOUNT.studentId
    state.studentId.value = sid
    state.gradeData.value = getTestAccountGrades()
    state.gradeTeacherCache.value = null
    state.gradeTeacherCacheSid.value = sid
    saveRememberedUsername(sid)
    localStorage.setItem(LOGIN_METHOD_KEY, 'test_account')
    localStorage.setItem(LOGIN_TEMP_FLAG_KEY, '0')
    localStorage.removeItem('hbu_manual_logout')
    localStorage.removeItem(LOGOUT_REASON_KEY)
    seedTestAccountCaches(setCachedData, sid)
    state.onlineSessionState.value = 'online'
    clearJwxtMaintenance()
    stopJwxtRecoveryPolling()
    return true
  }

  // ── 本地身份恢复 ─────────────────────────────────────────────────────
  const restoreCachedIdentityFromLocal = async () => {
    if (isManualLogout()) return false
    // 先按成功登录时保存的角色校验，允许 8 位教师工号，但不改变学生学号规则。
    const cachedSid = getRememberedUsername()
    if (!cachedSid) return false
    if (isTestAccountSession() && cachedSid === TEST_ACCOUNT.studentId) {
      return restoreTestAccountSession()
    }

    state.studentId.value = cachedSid
    // #659：仅恢复了本地缓存身份，在线会话尚未建立（与 isLoggedIn 解耦）
    state.onlineSessionState.value = 'cached_offline'
    // 异步通知 Rust 侧，不阻塞首屏
    if (hasTauri) {
      invoke('set_offline_user_context', {
        student_id: cachedSid,
        studentId: cachedSid
      }).catch((e) => {
        console.warn('[Session] 设置离线上下文失败:', e)
      })
    }
    return true
  }

  // ── 会话恢复 ─────────────────────────────────────────────────────────
  const tryRestoreSession = async () => {
    if (isTestAccountSession()) return restoreTestAccountSession()
    const cookies = localStorage.getItem(SESSION_COOKIE_KEY)
    if (!cookies && !hasTauri) {
      try {
        const snapshotRaw = localStorage.getItem(COOKIE_SNAPSHOT_KEY)
        if (!snapshotRaw) return false
        const snapshot = JSON.parse(snapshotRaw)
        const info = await importCookiesViaBridge(snapshot)
        if (info?.student_id) {
          return applyRestoredIdentity(info)
        }
      } catch (e) {
        console.warn('[Session] 导入 cookies 失败:', e)
      }
      return false
    }
    if (!cookies) {
      // 设备明确断网且本地无 cookie 时，不能把“无法联网验证”判成临时凭据过期。
      if (isTemporaryLoginSession() && !isDeviceOffline()) {
        void runtime.auth.handleLogout({
          manual: false,
          reason: TEMP_SESSION_EXPIRED_REASON,
          notice: '扫码临时登录会话已失效，请重新登录。'
        })
      }
      return false
    }

    try {
      const userInfo = hasTauri
        ? await invoke('restore_session', { cookies })
        : await restoreSessionViaBridge(cookies)
      if (userInfo?.student_id) {
        applyRestoredIdentity(userInfo)
        return true
      }
    } catch (e) {
      // 临时扫码会话只有在服务端明确否定认证时才能自动登出。
      // 断网、超时和未知 IO 错误均不具有“凭据过期”的证明力。
      if (isTemporaryLoginSession() && classifySessionError(e) === 'auth') {
        console.warn('[Session] 临时登录会话被明确拒绝，自动退出:', e)
        void runtime.auth.handleLogout({
          manual: false,
          reason: TEMP_SESSION_EXPIRED_REASON,
          notice: '扫码临时登录会话已失效，请重新登录。'
        })
        return false
      }
      state.jwxtSessionLastError.value = formatSessionError(e)
      console.warn('[Session] 恢复会话失败，保留本地缓存以便离线展示:', e)
      // 仅在明确手动退出时清理；教务系统维护期间需要保留 cookies + 缓存兜底。
      if (isManualLogout()) {
        localStorage.removeItem(SESSION_COOKIE_KEY)
        localStorage.removeItem(SESSION_COOKIE_TIME_KEY)
      }
    }
    return false
  }

  const tryRestoreLatestSession = async () => {
    if (isTestAccountSession()) return restoreTestAccountSession()
    if (!hasTauri) return false
    if (isManualLogout()) {
      return false
    }
    try {
      const userInfo = await invoke('restore_latest_session')
      if (userInfo?.student_id && matchesCurrentTarget(userInfo as Record<string, unknown>)) {
        applyRestoredIdentity(userInfo)
        await persistSessionCookies()
        return true
      }
      // #1061：最近会话属于别的账号时不得采纳（防串号）。
      if (userInfo?.student_id) {
        console.warn('[Session] 最近会话与目标账号不一致，已拒绝采纳')
      }
    } catch (e) {
      console.warn('[Session] 自动恢复历史会话失败:', e)
    }
    return false
  }

  // ── 自动重登 ─────────────────────────────────────────────────────────
  const getStoredPassword = () => loadPortalStoredPassword()
  const getStoredChaoxingPassword = () => loadChaoxingStoredPassword()

  const isLikelyStudentId = isValidStudentId

  const resolveAutoLoginStudentId = async (payload: Record<string, unknown>) => {
    const payloadSid = String(payload?.student_id || payload?.studentId || '').trim()
    if (isLikelyStudentId(payloadSid)) return payloadSid
    const cachedSid = String(localStorage.getItem('hbu_username') || '').trim()
    if (isLikelyStudentId(cachedSid)) return cachedSid
    try {
      const info = await invoke('fetch_student_info')
      const sid = String(
        info?.student_id || info?.studentId || info?.data?.student_id || info?.data?.xh || ''
      ).trim()
      if (isLikelyStudentId(sid)) return sid
    } catch (e) {
      console.warn('[Session] 自动重登学号解析失败:', e)
    }
    return ''
  }

  /**
   * #1061：目标账号专属自动恢复。
   *
   * 只使用**该账号自身**的凭据来源，按优先级尝试：
   * 1. Rust 侧该账号的存储凭据（`has_restorable_credentials` + `auto_relogin_from_stored`）；
   * 2. 前端本地记住密码，但账号必须与目标账号一致。
   *
   * 任一来源返回的身份与目标账号不一致即拒绝采纳（绝不串号）；无匹配凭据时
   * 直接判定「需要重新登录」，不回退到其他账号的凭据。
   */
  const tryTargetScopedRelogin = async (targetSid: string): Promise<boolean> => {
    const restorable = await invoke<boolean>('has_restorable_credentials', {
      studentId: targetSid,
      student_id: targetSid
    }).catch(() => false)

    const attempts: Array<() => Promise<unknown>> = []
    if (restorable) {
      attempts.push(() =>
        invoke('auto_relogin_from_stored', { studentId: targetSid, student_id: targetSid })
      )
    }
    const localCreds = await getStoredPassword().catch(() => null)
    if (localCreds && String(localCreds.username || '').trim() === targetSid) {
      attempts.push(() =>
        invoke('login', {
          username: targetSid,
          password: localCreds.password,
          captcha: '',
          lt: '',
          execution: ''
        })
      )
    }
    if (attempts.length === 0) {
      state.jwxtSessionLastError.value = '目标账号未保存可用登录凭据，需要重新登录'
      return false
    }

    for (const attempt of attempts) {
      try {
        const userInfo = await runExclusiveLogin(attempt, { method: LOGIN_METHOD_PORTAL_PASSWORD })
        if (!matchesCurrentTarget(userInfo as Record<string, unknown>)) {
          state.jwxtSessionLastError.value = '自动重登返回的账号与目标账号不一致，已拒绝采纳'
          console.warn('[Session] 目标账号专属自动重登身份不一致，已拒绝')
          return false
        }
        await persistSessionCookies()
        applyRestoredIdentity({ ...(userInfo as Record<string, unknown>), student_id: targetSid })
        noteLoginSuccess()
        return true
      } catch (e) {
        state.jwxtSessionLastError.value = formatSessionError(e)
        console.warn('[Session] 目标账号专属自动重登失败:', e)
      }
    }
    return false
  }

  // #931：冷却窗口内让路后，在冷却结束时刻补一次静默恢复。
  // 必要性：登录后 2.5s 的 quiet 探测失败时不会自行启动轮询（relogged=false 直接返回），
  // 若不给这一次调度，恢复要等到下一个 keep-alive 周期（20 分钟）才可能发生。
  let cooldownResumeTimer: number | null = null
  const scheduleCooldownResume = () => {
    if (cooldownResumeTimer !== null) return
    const delay = loginCooldownRemainingMs() + 2000
    if (delay <= 2000) return
    cooldownResumeTimer = window.setTimeout(() => {
      cooldownResumeTimer = null
      void attemptOnlineRecovery({ silent: true }).then((ok) => {
        // attemptOnlineRecovery 入口即把状态置为 recovering，而静默路径失败时不弹横幅
        // 也不回落状态 —— 必须显式落回，否则 Dashboard 会话点会一直闪到下一个
        // keep-alive 周期（20 分钟）才被修正。让路（仍有登录在飞）同样按未成功处理。
        if (!ok) {
          markJwxtMaintenance(sessionFailureHint('会话恢复失败，稍后自动重试'), {
            phase: 'failed'
          })
        }
      })
    }, delay)
  }

  const attemptAutoRelogin = async () => {
    if (isTestAccountSession()) return restoreTestAccountSession()
    if (!hasTauri) return false
    if (isManualLogout()) {
      return false
    }
    // #1146 E1：设备离线时立即失败 —— 不发起任何登录请求（单请求 30s HTTP 超时是
    // 断网时恢复链的主要耗时来源），等网络恢复后由 online 事件即时重试
    if (isDeviceOffline()) return false
    // #931：门户登录成功后 Rust 侧有 60s 冷却门（http_client/mod.rs 的
    // LOGIN_COOLDOWN），窗口内的重登必然被拒并产生 ERROR 日志与维护横幅噪音。
    // 已登记冷却时直接让路，并补一次「冷却结束即恢复」的调度。
    if (isLoginCooldownActive()) {
      scheduleCooldownResume()
      return false
    }
    const method = String(localStorage.getItem(LOGIN_METHOD_KEY) || '').trim()
    if (method.startsWith('chaoxing_')) {
      const chaoxingCreds = await getStoredChaoxingPassword()
      if (!chaoxingCreds) return false
      const targetSid = String(state.studentId.value || '').trim()
      const storedAccount = String(chaoxingCreds.account || '').trim()
      const boundSid = String(localStorage.getItem('hbu_cx_bound_sid') || '').trim()
      // #1061：学习通凭据必须归属目标账号，禁止跨学号串号；
      // 同时学习通账号常为 11 位手机号（不等于 10 位学号），需核对绑定的学号 hbu_cx_bound_sid，
      // 并在重登返回后严格核验真实学号 === targetSid。
      const accountMatchesTarget =
        !targetSid ||
        storedAccount === targetSid ||
        (boundSid !== '' && boundSid === targetSid) ||
        (boundSid === '' && !isLikelyStudentId(storedAccount))
      if (!accountMatchesTarget) {
        state.jwxtSessionLastError.value = '本地学习通凭据与目标账号不一致，已跳过自动重登'
        return false
      }
      try {
        // #659：自动重登与手动登录互斥单飞 —— 已有登录在飞时复用同一请求
        const payload = await runExclusiveLogin(
          () =>
            invoke('chaoxing_password_login', {
              account: chaoxingCreds.account,
              password: chaoxingCreds.password
            }),
          { method: LOGIN_METHOD_CHAOXING_PASSWORD }
        )
        const sid = await resolveAutoLoginStudentId(payload as Record<string, unknown>)
        if (!sid) {
          throw new Error('学习通自动登录未解析到有效学号')
        }
        if (targetSid && sid !== targetSid) {
          throw new Error('学习通自动登录返回的账号与目标账号不一致，已拒绝采纳')
        }
        state.studentId.value = sid
        localStorage.setItem('hbu_cx_bound_sid', sid)
        saveRememberedUsername(sid)
        await persistSessionCookies()
        return true
      } catch (e) {
        state.jwxtSessionLastError.value = formatSessionError(e)
        console.warn('[Session] 学习通自动登录失败:', e)
        return false
      }
    }

    // #1061：存在明确目标账号时，只允许用**该账号自身**在本机存储的凭据重登；
    // 绝不回退到全局记住密码（可能是上一个账号的凭据）——这是禁止串号的关键。
    const targetSid = String(state.studentId.value || '').trim()
    if (targetSid) {
      return tryTargetScopedRelogin(targetSid)
    }

    const creds = await getStoredPassword()
    if (!creds) {
      state.jwxtSessionLastError.value = '本地未找到融合门户记住密码'
      return false
    }

    // #520：前端密钥环无凭据但后端 DB 无条件保存过密码（未勾记住密码也落库），
    // 直接调用后端 auto_relogin_from_stored 走完整 CAS 登录，立即恢复而非等轮询。
    if (creds.backendRestorable) {
      try {
        const userInfo = await runExclusiveLogin(
          () =>
            invoke('auto_relogin_from_stored', {
              studentId: creds.username
            }),
          { method: LOGIN_METHOD_PORTAL_PASSWORD }
        )
        await persistSessionCookies()
        const sid = String(
          userInfo?.student_id || userInfo?.studentId || creds.username || ''
        ).trim()
        if (sid) {
          applyRestoredIdentity({ ...userInfo, student_id: sid })
        }
        // #931：后端凭据走完整 CAS 登录，同样进入 Rust 冷却窗口
        noteLoginSuccess()
        return true
      } catch (e) {
        state.jwxtSessionLastError.value = formatSessionError(e)
        console.warn('[Session] 后端存储凭据自动登录失败:', e)
        return false
      }
    }

    const doLogin = () =>
      // #659：invoke('login') 走全局单飞门 —— 与手动登录互斥复用，
      // 绝不在已有登录请求在飞时再次触发
      runExclusiveLogin(
        async () => {
          const userInfo = await invoke('login', {
            username: creds.username,
            password: creds.password,
            captcha: '',
            lt: '',
            execution: ''
          })
          await persistSessionCookies()
          const sid = String(userInfo?.student_id || creds.username || '').trim()
          if (sid) {
            applyRestoredIdentity({ ...userInfo, student_id: sid })
          }
          return userInfo
        },
        { method: LOGIN_METHOD_PORTAL_PASSWORD }
      )

    try {
      await doLogin()
      // #931：门户登录成功即进入 Rust 冷却窗口，登记后让恢复链在窗口内让路
      noteLoginSuccess()
      return true
    } catch (e) {
      // 检测登录冷却错误，等待后重试一次
      const msg = String((e as Error)?.message || e || '')
      const cooldownMatch = msg.match(/登录频率过高，请(\d+)秒后再试/)
      if (cooldownMatch) {
        // #931：按服务端给出的剩余时长登记冷却，避免后续恢复链继续撞门
        noteLoginCooldownFromError(msg)
        const waitSec = parseInt(cooldownMatch[1], 10)
        if (waitSec > 0 && waitSec <= 120) {
          console.info(`[Session] 登录冷却中，${waitSec}秒后重试...`)
          state.jwxtSessionLastError.value = `登录冷却中，${waitSec} 秒后重试`
          markJwxtMaintenance(`登录冷却，${waitSec} 秒后自动重试…`, {
            phase: 'recovering',
            detail: state.jwxtSessionLastError.value
          })
          await new Promise((r) => window.setTimeout(r, (waitSec + 2) * 1000))
          try {
            await doLogin()
            return true
          } catch (e2) {
            state.jwxtSessionLastError.value = formatSessionError(e2)
            console.warn('[Session] 冷却后重试仍失败:', e2)
            return false
          }
        }
      }
      state.jwxtSessionLastError.value = formatSessionError(e)
      console.warn('[Session] 自动登录失败:', e)
      return false
    }
  }

  // 会话刷新错误分类：网络类错误 ≠ 会话过期，避免误报「会话已过期」诱导用户反复登录
  const classifySessionError = (err: unknown): 'network' | 'auth' | 'unknown' => {
    const raw = String((err as Error)?.message || err || '').toLowerCase()
    if (
      /error sending request|timed? ?out|timeout|connection|connect |network|econnrefused|econnreset|dns |resolve|socket|eof|broken pipe|failed to fetch|fetch failed|offline|网络|无法连接|断开连接|无网络/i.test(raw)
    ) {
      return 'network'
    }
    if (/login|401|403|unauthorized|session|expired|cookie|not logged|会话.{0,4}(失效|过期)|登录.{0,4}(失效|过期)|请重新登录|未登录|身份验证失败/i.test(raw)) {
      return 'auth'
    }
    return 'unknown'
  }

  // #587：网络/DNS 错误 ≠ 登录失败，提示文案区分，避免误导用户反复登录
  const sessionFailureHint = (fallback: string): string => {
    if (classifySessionError(state.jwxtSessionLastError.value) === 'network') {
      return '网络异常，无法连接教务系统，稍后自动重试。'
    }
    return fallback
  }

  // #623：敏感 scope（student.identity）授权前的在线会话校验。
  // 与 refreshSessionSilently 不同：返回是否验证成功（true = 学校会话在线可验证），
  // 失败时不触发自动重登/维护横幅风暴（由 Identity 流程决定后续 restore/login）。
  const refreshSessionVerified = async (options: { quiet?: boolean } = {}): Promise<boolean> => {
    void options
    if (isTestAccountSession()) return true
    const cookies = localStorage.getItem(SESSION_COOKIE_KEY)
    if (!cookies) return false
    if (!hasTauri) return false
    try {
      await invoke('refresh_session')
      await persistSessionCookies()
      return true
    } catch (e) {
      state.jwxtSessionLastError.value = formatSessionError(e)
      return false
    }
  }

  const refreshSessionSilently = async (options: { quiet?: boolean } = {}) => {
    if (isTestAccountSession()) return
    const cookies = localStorage.getItem(SESSION_COOKIE_KEY)
    if (!cookies) return
    if (!hasTauri) return
    // #1146 E1：设备离线时整体跳过刷新 —— 不 invoke('refresh_session')（避免 30s 空等
    // HTTP 超时），也不走失败分支（自动重登 / 恢复轮询）；网络恢复后由 online 事件
    // 触发即时恢复（attemptOnlineRecovery）
    if (isDeviceOffline()) {
      console.warn('[Session] 设备离线，跳过本次会话刷新（等待网络恢复后即时重试）')
      return
    }

    try {
      await invoke('refresh_session')
      await persistSessionCookies()
    } catch (e) {
      state.jwxtSessionLastError.value = formatSessionError(e)
      const kind = classifySessionError(e)
      const temporary = isTemporaryLoginSession()
      if (temporary && kind === 'auth') {
        console.warn('[Session] 临时登录会话被明确拒绝，自动退出:', e)
        void runtime.auth.handleLogout({
          manual: false,
          reason: TEMP_SESSION_EXPIRED_REASON,
          notice: '扫码临时登录会话已失效，请重新登录。'
        })
        return
      }
      if (kind === 'network' || (temporary && kind === 'unknown')) {
        // 临时会话遇到网络/未知故障时先撤销在线权限，保留本地身份并等待恢复。
        if (temporary) {
          state.onlineSessionState.value = state.studentId.value ? 'cached_offline' : 'unknown'
          startJwxtRecoveryPolling()
        }
        console.warn('[Session] 会话刷新暂不可用，稍后重试:', e)
        return
      }
      if (options.quiet) {
        // 登录成功后的首次探测：失败时静默后台恢复，不立即弹「会话失效」横幅（用户刚登录，勿误导）
        console.warn('[Session] 登录后会话探测未通过，静默后台恢复:', e)
        const relogged = await attemptAutoRelogin()
        if (relogged) {
          clearJwxtMaintenance()
          startSessionKeepAlive()
          // #1061：教师身份不得启动学生专属电费保活。
          if (!isTeacherRoleValue(state.role.value)) startElectricityKeepAlive()
          await persistSessionCookies()
          notifySessionOnline('auto-relogin')
        }
        return
      }
      console.warn('[Session] 会话刷新失败，尝试自动登录:', e)
      markJwxtMaintenance('会话失效，正在后台自动登录…', {
        phase: 'recovering',
        detail: state.jwxtSessionLastError.value
      })
      const relogged = await attemptAutoRelogin()
      if (!relogged) {
        stopSessionKeepAlive()
        markJwxtMaintenance(sessionFailureHint('后台自动登录未成功，将定时重试。当前为缓存数据。'), {
          phase: 'failed',
          detail: state.jwxtSessionLastError.value
        })
        startJwxtRecoveryPolling()
      } else {
        // #962：attemptAutoRelogin 成功 = 真实 CAS 登录成功（显式会话确认信号）。
        // 本分支没有后续 notifySessionOnline（不派发 hbu-session-online，维持既有刷新
        // 行为零变化），因此这里用 confirmOnline 显式升级 online，而非依赖清理函数的
        // 无验证推导。
        clearJwxtMaintenance({ confirmOnline: true })
        // 后台重登录成功后自动上传成绩和设置到云端（不含自定义课程）
        if (state.studentId.value && !isTeacherRoleValue(state.role.value)) {
          resetCloudSyncCooldownForSession(state.studentId.value)
          runAutoCloudSyncAfterLogin({
            studentId: state.studentId.value,
            latestGrades: []
          }).catch((e) => {
            console.warn('[CloudSync] 后台重登录后自动同步失败:', e)
          })
        }
      }
    }
  }

  // ── keep-alive 定时器 ────────────────────────────────────────────────
  const startSessionKeepAlive = () => {
    stopSessionKeepAlive()
    state.mutable.sessionKeepAliveTimer = window.setInterval(refreshSessionSilently, SESSION_REFRESH_INTERVAL)
  }

  const stopSessionKeepAlive = () => {
    if (state.mutable.sessionKeepAliveTimer) {
      window.clearInterval(state.mutable.sessionKeepAliveTimer)
      state.mutable.sessionKeepAliveTimer = null
    }
  }

  const startElectricityKeepAlive = () => {
    stopElectricityKeepAlive()
    // 教师工号没有学生电费授权，不得启动学生专属定时任务。
    if (isTeacherRoleValue(state.role.value)) return
    state.mutable.electricityKeepAliveTimer = window.setInterval(async () => {
      try {
        await invoke('refresh_electricity_token')
      } catch (e) {
        console.warn('[Electricity] Token refresh failed:', e)
      }
    }, ELECTRICITY_REFRESH_INTERVAL)
  }

  const stopElectricityKeepAlive = () => {
    if (state.mutable.electricityKeepAliveTimer) {
      window.clearInterval(state.mutable.electricityKeepAliveTimer)
      state.mutable.electricityKeepAliveTimer = null
    }
  }

  // ── 后台恢复轮询 ─────────────────────────────────────────────────────
  const stopJwxtRecoveryPolling = () => {
    if (state.mutable.jwxtRecoveryTimer) {
      window.clearInterval(state.mutable.jwxtRecoveryTimer)
      state.mutable.jwxtRecoveryTimer = null
    }
    state.mutable.jwxtRecoveryInFlight = false
  }

  // ── #1146 E1：设备 online/offline 监听 ────────────────────────────────────
  // 由 useAppRuntime 在 onMounted 安装（installNetworkStateListeners 幂等）；
  // offline → 停掉无效恢复轮询 + 记录离线态；online → 立即恢复（不等 65s 轮询）。
  let networkListenersInstalled = false

  const handleDeviceOffline = () => {
    runtime.stores.auth.deviceOnline = false
    // 离线期间 65s 恢复轮询每轮都是无效空等，先停掉（网络恢复后由 online 事件重新拉起）
    if (state.studentId.value && !isManualLogout()) {
      stopJwxtRecoveryPolling()
    }
  }

  const handleDeviceOnline = () => {
    runtime.stores.auth.deviceOnline = true
    if (state.studentId.value && !isManualLogout()) {
      // 网络恢复即恢复：立即跑一次完整恢复链（不等轮询周期）；失败则回落 65s 轮询
      void attemptOnlineRecovery({ silent: true }).then((ok) => {
        if (!ok) startJwxtRecoveryPolling()
      })
    }
  }

  const installNetworkStateListeners = () => {
    if (typeof window === 'undefined') return
    // 防重复注册：dev 环境组件重挂载 / 重复调用时只装一次
    if (networkListenersInstalled) return
    networkListenersInstalled = true
    window.addEventListener('offline', handleDeviceOffline)
    window.addEventListener('online', handleDeviceOnline)
  }

  const removeNetworkStateListeners = () => {
    if (typeof window === 'undefined') return
    if (!networkListenersInstalled) return
    networkListenersInstalled = false
    window.removeEventListener('offline', handleDeviceOffline)
    window.removeEventListener('online', handleDeviceOnline)
  }

  const attemptOnlineRecovery = async (options: { silent?: boolean } = {}) => {
    if (isTestAccountSession()) return restoreTestAccountSession()
    if (!hasTauri || isManualLogout()) return false
    // #659：手动/自动登录已在飞时，恢复链让路（下轮轮询再试），
    // 避免「后台恢复」与「正在进行的登录」并发双请求
    if (isLoginInFlight()) return false
    if (state.mutable.jwxtRecoveryInFlight) return false
    // #1146 E1：设备离线时立即失败 —— 不 invoke 任何网络命令（restore/login 都会空等
    // 30s 超时）；非静默路径给出明确的离线语义横幅，静默路径（轮询/启动恢复）不弹
    if (isDeviceOffline()) {
      if (!options.silent) {
        markJwxtMaintenance('当前设备已离线，网络恢复后自动重试。', {
          phase: 'failed',
          detail: '设备离线，无可用网络'
        })
      }
      return false
    }
    state.mutable.jwxtRecoveryInFlight = true
    // 在线会话状态：进入恢复即明确「正在后台恢复」（轮询 silent 也如实记录）
    state.onlineSessionState.value = 'recovering'
    if (!options.silent) {
      state.jwxtRecoveryPhase.value = 'recovering'
    }
    try {
      let restored = await tryRestoreSession()
      if (!restored) {
        restored = await tryRestoreLatestSession()
      }
      let relogged = false
      if (!restored && !isTemporaryLoginSession()) {
        relogged = await attemptAutoRelogin()
      }
      const success = restored || relogged
      if (success) {
        clearJwxtMaintenance()
        startSessionKeepAlive()
        // #1061：教师身份不得启动学生专属电费保活（恢复后按目标身份隔离）。
        if (!isTeacherRoleValue(state.role.value)) startElectricityKeepAlive()
        if (state.studentId.value && !isTeacherRoleValue(state.role.value)) {
          startNotificationMonitor({ studentId: state.studentId.value }).catch((e) => {
            console.warn('[Notify] 恢复后启动通知监控失败:', e)
          })
        }
        await persistSessionCookies()
        stopJwxtRecoveryPolling()
        notifySessionOnline(relogged ? 'auto-relogin' : 'session-restore')
        // 后台恢复/重登录成功后自动上传成绩和设置到云端（不含自定义课程）
        if (relogged && state.studentId.value && !isTeacherRoleValue(state.role.value)) {
          resetCloudSyncCooldownForSession(state.studentId.value)
          runAutoCloudSyncAfterLogin({
            studentId: state.studentId.value,
            latestGrades: []
          }).catch((e) => {
            console.warn('[CloudSync] 恢复后自动同步失败:', e)
          })
        }
      } else if (!options.silent) {
        markJwxtMaintenance('会话暂不可用，当前展示缓存数据。', {
          phase: 'failed',
          detail: state.jwxtSessionLastError.value || '恢复未成功'
        })
      }
      return success
    } catch (e) {
      state.jwxtSessionLastError.value = formatSessionError(e)
      if (!options.silent) {
        markJwxtMaintenance('恢复会话失败', {
          phase: 'failed',
          detail: state.jwxtSessionLastError.value
        })
      }
      return false
    } finally {
      state.mutable.jwxtRecoveryInFlight = false
    }
  }

  const startJwxtRecoveryPolling = () => {
    if (isTestAccountSession()) return
    if (isManualLogout() || !state.studentId.value) return
    // #1146 E1：设备离线期间不启动 65s 恢复轮询（每轮都会空等超时）；
    // 网络恢复时由 online 事件先做一次即时恢复，失败才回落到轮询
    if (isDeviceOffline()) return
    stopJwxtRecoveryPolling()
    state.mutable.jwxtRecoveryTimer = window.setInterval(() => {
      attemptOnlineRecovery({ silent: true }).then((ok) => {
        if (ok) return
        markJwxtMaintenance(sessionFailureHint('后台自动登录仍未成功，将继续重试。'), {
          phase: 'failed',
          detail: state.jwxtSessionLastError.value || '恢复失败'
        })
      }).catch((e) => {
        console.warn('[Session] 教务恢复轮询失败:', e)
        state.jwxtSessionLastError.value = formatSessionError(e)
        markJwxtMaintenance('后台恢复异常', {
          phase: 'failed',
          detail: state.jwxtSessionLastError.value
        })
      })
    }, JWXT_RECOVERY_INTERVAL)
  }

  // ── 配置访问守卫 ─────────────────────────────────────────────────────
  const ensureConfigAccess = () => {
    if (state.currentView.value === 'config' && !state.isConfigAdmin.value) {
      runtime.navigation.applyViewState('me')
      runtime.navigation.replaceHistorySnapshot('me')
    }
  }

  // ── JWXT 维护状态 ────────────────────────────────────────────────────
  const formatCheckTime = (ts = Date.now()) => {
    try {
      return new Date(ts).toLocaleString()
    } catch {
      return ''
    }
  }

  const normalizeRecoveryPhase = (phase: unknown, fallback = 'maintenance') => {
    const p = String(phase || '').trim()
    if (['idle', 'recovering', 'failed', 'need_login', 'maintenance'].includes(p)) return p
    return fallback
  }

  const markJwxtMaintenance = (hint = '', options: Record<string, unknown> = {}) => {
    if (!state.studentId.value && !options.force) return
    const detail = String(options.detail || state.jwxtSessionLastError.value || '').trim()
    const phase = normalizeRecoveryPhase(options.phase, detail ? 'failed' : 'maintenance')
    // #659：维护/恢复相位与在线会话状态联动
    if (phase === 'recovering') {
      state.onlineSessionState.value = 'recovering'
    } else if (phase === 'need_login') {
      state.onlineSessionState.value = 'needs_login'
    } else if (phase === 'failed') {
      // 在线会话明确未恢复：只要本地身份仍在，就如实标记「缓存离线」
      state.onlineSessionState.value = state.studentId.value ? 'cached_offline' : 'unknown'
    }
    state.jwxtMaintenanceMode.value = true
    state.jwxtLastCheckTime.value = formatCheckTime()
    state.jwxtMaintenanceHint.value = hint || '教务系统正在维护或暂时不可用，当前为缓存数据。'
    state.jwxtMaintenanceDetail.value = detail
    state.jwxtRecoveryPhase.value = phase
    if (detail) state.jwxtSessionLastError.value = detail
    try {
      localStorage.setItem(JWXT_MAINTENANCE_KEY, '1')
      localStorage.setItem(JWXT_MAINTENANCE_TIME_KEY, String(Date.now()))
      if (state.jwxtMaintenanceHint.value) {
        localStorage.setItem(JWXT_MAINTENANCE_HINT_KEY, state.jwxtMaintenanceHint.value)
      }
      if (detail) {
        localStorage.setItem(JWXT_MAINTENANCE_DETAIL_KEY, detail.slice(0, 800))
      }
      localStorage.setItem(JWXT_MAINTENANCE_PHASE_KEY, phase)
    } catch {
      // ignore
    }
  }

  /**
   * #962：维护态清理与会话确认**解耦**。
   *
   * 默认（无 `confirmOnline`）：只清理维护态展示与 localStorage，**绝不改动
   * `onlineSessionState`** —— `cached_offline`（离线缓存身份）在没有真实网络验证
   * （登录成功 / cookie 恢复成功 / 会话刷新成功）时必须保持原状，等待恢复链的
   * `notifySessionOnline` 确认；`online` 的所有写入点都必须可追溯到「会话确认」信号
   * （issue #962 验收标准）。此前「本地有学号且非 unknown 即升级 online」的推导已收紧：
   * 它会把 `cached_offline` 无验证升级为「会话已确认」，与教务维护解除这一无关事件耦合。
   *
   * `confirmOnline: true` 仅用于**已伴随真实登录成功**的内部调用点
   * （refreshSessionSilently 的后台重登成功分支 —— 该分支没有后续 notifySessionOnline）；
   * 其余登录/恢复成功路径一律由 `notifySessionOnline` 显式写入 `online`。
   *
   * 例外（保留 #659 登出收口语义）：身份已清空（登出）→ 回到 `unknown`。
   */
  const clearJwxtMaintenance = (options: { confirmOnline?: boolean } = {}) => {
    if (options.confirmOnline === true) {
      if (state.studentId.value && state.onlineSessionState.value !== 'unknown') {
        state.onlineSessionState.value = 'online'
      }
    }
    if (!state.studentId.value) {
      state.onlineSessionState.value = 'unknown'
    }
    state.jwxtMaintenanceMode.value = false
    state.jwxtMaintenanceHint.value = ''
    state.jwxtLastCheckTime.value = ''
    state.jwxtMaintenanceDetail.value = ''
    state.jwxtSessionLastError.value = ''
    state.jwxtRecoveryPhase.value = 'idle'
    try {
      localStorage.removeItem(JWXT_MAINTENANCE_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_TIME_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_HINT_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_DETAIL_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_PHASE_KEY)
    } catch {
      // ignore
    }
  }

  const notifySessionOnline = (source = 'recovery') => {
    if (!state.studentId.value) return
    // #659：会话在线信号是「在线会话已建立」的权威状态源
    state.onlineSessionState.value = 'online'
    clearJwxtMaintenance()
    window.dispatchEvent(new CustomEvent('hbu-session-online', {
      detail: {
        studentId: state.studentId.value,
        source
      }
    }))
  }

  const syncJwxtMaintenanceFromStorage = () => {
    const active = localStorage.getItem(JWXT_MAINTENANCE_KEY) === '1'
    if (!active) {
      state.jwxtMaintenanceMode.value = false
      state.jwxtMaintenanceHint.value = ''
      state.jwxtLastCheckTime.value = ''
      state.jwxtMaintenanceDetail.value = ''
      state.jwxtRecoveryPhase.value = 'idle'
      return
    }

    state.jwxtMaintenanceMode.value = true
    const hint = String(localStorage.getItem(JWXT_MAINTENANCE_HINT_KEY) || '').trim()
    state.jwxtMaintenanceHint.value = hint || '教务系统正在维护或暂时不可用，当前为缓存数据。'
    state.jwxtMaintenanceDetail.value = String(localStorage.getItem(JWXT_MAINTENANCE_DETAIL_KEY) || '').trim()
    state.jwxtRecoveryPhase.value = normalizeRecoveryPhase(
      localStorage.getItem(JWXT_MAINTENANCE_PHASE_KEY),
      'maintenance'
    )
    const ts = Number(localStorage.getItem(JWXT_MAINTENANCE_TIME_KEY) || Date.now())
    state.jwxtLastCheckTime.value = formatCheckTime(ts)
  }

  const handleJwxtMaintenanceEvent = (event: unknown) => {
    const detail = (event as { detail?: Record<string, unknown> })?.detail || {}
    if (detail.active) {
      const hint = String(detail.hint || '').trim()
      markJwxtMaintenance(hint, {
        detail: detail.detail || detail.error || '',
        phase: detail.phase || 'maintenance'
      })
      if (state.studentId.value && !isManualLogout()) {
        startJwxtRecoveryPolling()
      }
      return
    }
    // #962：维护解除事件（active:false）只是「教务系统维护结束」的外部通知，
    // **不含任何会话验证** —— 不再把 cached_offline 无验证升级为 online；
    // 会话是否真正在线由恢复链（refreshSessionSilently / attemptOnlineRecovery /
    // notifySessionOnline）的真实网络结果决定。
    clearJwxtMaintenance()
    stopJwxtRecoveryPolling()
  }

  const formatSessionError = (err: unknown) => {
    const raw = String((err as Error)?.message || err || '').trim()
    if (!raw) return ''
    // 截断过长堆栈，保留用户可读摘要
    const firstLine = raw.split(/[\r\n]/)[0] || raw
    return firstLine.length > 280 ? `${firstLine.slice(0, 280)}…` : firstLine
  }

  const handleRetrySessionRecovery = async () => {
    if (isManualLogout() || !state.studentId.value) {
      runtime.auth.handleRequireLogin()
      return
    }
    state.jwxtRecoveryPhase.value = 'recovering'
    markJwxtMaintenance('正在后台恢复会话…', {
      phase: 'recovering',
      detail: state.jwxtSessionLastError.value || ''
    })
    try {
      const ok = await attemptOnlineRecovery({ silent: false })
      if (!ok) {
        const hasPortal = !!(await getStoredPassword().catch(() => null))
        const hasCx = !!(await getStoredChaoxingPassword().catch(() => null))
        if (!hasPortal && !hasCx) {
          markJwxtMaintenance('会话已过期，本地未保存密码，请手动登录融合门户。', {
            phase: 'need_login',
            detail: state.jwxtSessionLastError.value || '无可用记住密码'
          })
        } else {
          markJwxtMaintenance(sessionFailureHint('自动登录未成功，将继续在后台重试。当前展示缓存数据。'), {
            phase: 'failed',
            detail: state.jwxtSessionLastError.value || '恢复失败'
          })
          startJwxtRecoveryPolling()
        }
      }
    } catch (e) {
      state.jwxtSessionLastError.value = formatSessionError(e)
      markJwxtMaintenance('恢复会话时出错，请稍后重试或手动登录。', {
        phase: 'failed',
        detail: state.jwxtSessionLastError.value
      })
    }
  }

  return {
    restoreCachedIdentityFromLocal,
    tryRestoreSession,
    tryRestoreLatestSession,
    attemptAutoRelogin,
    attemptOnlineRecovery,
    refreshSessionSilently,
    refreshSessionVerified,
    persistSessionCookies,
    startSessionKeepAlive,
    stopSessionKeepAlive,
    startElectricityKeepAlive,
    stopElectricityKeepAlive,
    markLoginSessionToken,
    isTemporaryLoginSession,
    isManualLogout,
    restoreTestAccountSession,
    ensureConfigAccess,
    startJwxtRecoveryPolling,
    stopJwxtRecoveryPolling,
    installNetworkStateListeners,
    removeNetworkStateListeners,
    markJwxtMaintenance,
    clearJwxtMaintenance,
    syncJwxtMaintenanceFromStorage,
    handleJwxtMaintenanceEvent,
    handleRetrySessionRecovery,
    notifySessionOnline,
    formatSessionError
  }
}
