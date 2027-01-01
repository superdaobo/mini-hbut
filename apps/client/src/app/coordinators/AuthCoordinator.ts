/**
 * 认证 Coordinator（Phase 5：#574）
 *
 * 从 App.vue 迁出的登录成功 / 登出 / 登录模式切换 / 登录提示逻辑。
 * 登录态以 AuthStore 为生产状态源（studentId / userUuid / isLoggedIn），
 * 通过 state 读写，模板变量名保持不变。
 */
import axios from 'axios'
import type { AccountSwitchOutcome, AppRuntime, AuthCoordinator } from '../contracts/runtime'
import { clearSessionReference } from './sessionCheckpoint'
import { API_BASE, LOGIN_METHOD_VIEW_KEY, LOGIN_METHOD_KEY, LOGIN_TEMP_FLAG_KEY, LOGOUT_REASON_KEY, LOGIN_SESSION_TOKEN_KEY } from '../state/constants'
import {
  clearScheduleRenderSnapshot,
  SCHEDULE_POPUP_PENDING_KEY,
  SCHEDULE_SWITCH_PENDING_KEY
} from '../../utils/schedule_prefetch.js'
import { fetchWithCache, clearUserScopedCaches, clearGameIdentityCaches, clearCacheByPrefix, setCachedData } from '../../utils/api.js'
import { clearDailyAccessGrant } from '../../utils/daily_access_key.js'
import { preservePortalRememberedPasswordOnLogout } from '../../utils/credential_storage.js'
import {
  TEST_ACCOUNT,
  clearTestAccountSession,
  isTestAccountSession
} from '../../utils/test_account.js'
import { getTestAccountGrades, seedTestAccountCaches } from '../../utils/test_account_fixtures.js'
import { clearHomeRoutine } from '../../features/home/homeRoutine'
import { clearWidgetForLogout } from '../../utils/widget_bridge'
import { startNotificationMonitor, stopNotificationMonitor } from '../../utils/notify_center.js'
import { ensureRememberedPasswordCached } from '../../utils/credential_storage.js'
import {
  resetCloudSyncCooldownForSession,
  runAutoCloudSyncAfterLogin
} from '../../utils/cloud_sync.js'
import {
  initUsageTracker,
  setUsageTrackingStudentId
} from '../../utils/usage_tracker.js'
import { scheduleUsageUpload } from '../../utils/usage_uploader.js'
import { capturePrivacySession } from '../../utils/privacy_options'
import { reconcileLocalReminders, clearRemindersForLogout } from '../../utils/local_reminder_scheduler'
import { subscribePortalLoginSucceeded } from './loginOutcome'
import { saveRememberedUsername, getRememberedUsername } from '../../utils/remembered_username'
import { isTeacherRoleValue, normalizeLoginRole, writeLoginFormAccount } from '../../utils/login_role'
// #1061/#1065：登出 / 切号时必须丢弃教师只读快照与在途请求，避免跨账号残留
import { clearTeacherSnapshotScope } from '../../features/teacher/cache/teacherSnapshotStore'
import { resetStudyDeadlines } from '../../utils/study_deadlines'
import { clearTeacherFetchInFlight } from '../../features/teacher/api/teacherApi'
import { normalizePortalAccountId } from '../../utils/portal_account.js'
import { invokeNative, isTauriRuntime } from '../../platform/native'
import { clearAllSessionCredentials } from '../../utils/session_credentials'
import {
  resetSilentIdentityBootstrapState,
  triggerSilentIdentityBootstrap
} from '../../utils/identity_silent_session'

/** 登录后成绩补拉的等待上限：超时以空快照兜底继续云同步，不无限等待 */
const LOGIN_GRADES_TIMEOUT_MS = 20 * 1000

/** 同一次登录被「组件交付 + 复用交付」两条路径重复投递的去重时间窗 */
const LOGIN_DELIVERY_DEDUPE_WINDOW_MS = 5 * 1000

/** Promise 超时包装：超时即抛错，迟到结果被丢弃（不中止底层请求） */
const waitPromiseWithTimeout = <T>(
  task: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null
  return Promise.race([
    task,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export const createAuthCoordinator = (runtime: AppRuntime): AuthCoordinator => {
  const { state } = runtime
  const hasTauri = isTauriRuntime()
  // 旧账号的异步网络验证可能晚于新账号切换/登出返回；以递增序号阻止迟到结果升级在线态。
  let accountSwitchEpoch = 0

  const clearTestAccountRuntimeCaches = () => {
    clearCacheByPrefix(`grades:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`schedule:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`classroom:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`studentinfo:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`student_info:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`exams:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`ranking:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`calendar:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`academic:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`training:options:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`training:jys:${TEST_ACCOUNT.studentId}`)
    clearCacheByPrefix(`electricity:${TEST_ACCOUNT.studentId}`)
  }

  /**
   * F2：登出 / 换号链路上的本地清理一律**尽力而为** —— 限制存储（隐私模式 / 权限拒绝）下
   * 任何 `localStorage` 访问都可能抛 `SecurityError`；清理失败绝不能成为「登出不收口」
   * （学号未置空、UI 仍停留「已登录」）的原因。失败只记录日志，不向上抛。
   */
  const runLogoutCleanupSafely = (label: string, action: () => void) => {
    try {
      action()
    } catch (error) {
      console.warn(`[Session] ${label}失败（不影响登出 / 换号）:`, error)
    }
  }

  /** #1253 / #1409：登出或切号时销毁应用中心全部独立子窗口并清理持久化 SSO 容器，防止跨账号残留第三方登录态 */
  const closeAppCenterWindowsSafely = (studentId?: string) => {
    if (!isTauriRuntime()) return
    // #1536：登出或切号同步销毁游乐场零 IPC 容器并通知 BFF 登出，杜绝跨账号残留会话。
    void invokeNative('mini_app_close', {}).catch(() => {})
    const sidToClear = typeof studentId === 'string' ? studentId.trim() : ''
    void invokeNative('app_center_clear_profile_data', {
      studentId: sidToClear || null
    }).catch(() => {
      void invokeNative('app_center_close_all_windows').catch(() => {})
    })
  }

  /** 登录后云同步（成绩快照作为学业缓存权威输入，见 cloud_sync primeAcademicCaches） */
  const syncAfterLogin = (sid: string, grades: unknown[]) => {
    runAutoCloudSyncAfterLogin({
      studentId: sid,
      latestGrades: grades
    }).catch((e) => {
      console.warn('[CloudSync] 登录后自动同步失败:', e)
    })
  }

  /**
   * #928：登录后补拉成绩（不阻塞界面）→ 回填首页成绩态 → 再触发云同步。
   *
   * 登录组件已不再等待成绩同步（原先让登录按钮多转约 10s），因此这里承担
   * 「拿到成绩再同步」的时序，避免用空数组顶替 latestGrades 污染学业缓存。
   *
   * 补拉期间可能发生切号/登出，故前后都以传入学号校验归属：迟到结果既不写入
   * 当前账号的成绩态，也不触发以当前账号为目标的云同步（防跨账号数据污染）。
   */
  const loadGradesThenSyncAfterLogin = async (sid: string) => {
    // 教师身份不参与学生成绩链路：`/v2/quick_fetch` 是**学生**成绩接口
    // （Epic #1018 明确要求「教师端不请求学生成绩查询」），教师会话调用会被服务端
    // 拒绝，且会以工号写学生域本地台账。这里直接跳过补拉及学生域云同步。
    if (isTeacherRoleValue(state.role.value)) {
      // 教师账号不进入学生成绩与学生云同步链路。
      return
    }
    const syncSession = capturePrivacySession('cloudSync', sid)
    let grades: unknown[] = []
    try {
      const res = await waitPromiseWithTimeout(
        axios.post<Record<string, any>>(`${API_BASE}/v2/quick_fetch`, { student_id: sid }),
        LOGIN_GRADES_TIMEOUT_MS,
        '登录后成绩同步超时'
      )
      if (res.data?.success && Array.isArray(res.data.data)) {
        grades = res.data.data as unknown[]
        if (state.studentId.value === sid) state.gradeData.value = grades
      }
    } catch (e) {
      console.warn('[Session] 登录后成绩同步未完成，仍继续云同步:', e)
    }
    if (state.studentId.value !== sid || !syncSession?.isCurrent()) return
    syncAfterLogin(sid, grades)
  }

  // 处理登录成功
  const handleLoginSuccess = (data: unknown) => {
    accountSwitchEpoch += 1
    // 登录成功事件中携带后端账号；禁止反读可能尚未落盘的 localStorage 作为唯一依据。
    const incomingId = data && typeof data === 'object' && !Array.isArray(data)
      ? String((data as { studentId?: unknown }).studentId || '')
      : ''
    const sid = String(incomingId || getRememberedUsername() || state.studentId.value || '').trim()
    if (!sid) {
      console.warn('[Auth] 登录结果无有效账号，已拒绝跳转首页')
      return
    }
    resetStudyDeadlines()
    state.gradeData.value = Array.isArray(data) ? data : []
    state.studentId.value = sid
    state.gradeTeacherCache.value = null
    state.gradeTeacherCacheSid.value = state.studentId.value
    // #623：Identity 授权登录恢复 hook —— 登录成功后通知 IdentityCoordinator
    // 继续等待中的授权请求（pending IdentityIntent 仅内存保留，不要求用户重新点击网页按钮）。
    if (state.studentId.value) {
      try {
        window.dispatchEvent(new CustomEvent('hbu-identity-login-resumed', {
          detail: { studentId: state.studentId.value }
        }))
      } catch {
        // 事件派发失败不影响登录主流程
      }
      // #1442：学生真实登录后后台静默建号/换票（零弹窗、不阻塞首页；会自动等待前序清理收口）
      if (!isTestAccountSession() && !isTeacherRoleValue(state.role.value)) {
        void triggerSilentIdentityBootstrap(state.studentId.value, 'login-success')
      }
    }
    // 跳转到 Dashboard 显示所有模块
    runtime.navigation.applyViewState('home')
    runtime.navigation.replaceHistorySnapshot('home')

    if (state.studentId.value) runtime.session.markLoginSessionToken()
    // 只允许学生预取学生培养方案；教师工号不应请求学生专属接口。
    if (state.studentId.value && !isTeacherRoleValue(state.role.value)) {
      if (isTestAccountSession()) {
        seedTestAccountCaches(setCachedData, state.studentId.value)
        state.gradeData.value = getTestAccountGrades()
      }

      void fetchWithCache<Record<string, any>>(`training:options:${state.studentId.value}`, async () => {
        const res = await axios.post<Record<string, any>>(`${API_BASE}/v2/training_plan/options`, {
          student_id: state.studentId.value
        })
        if (res.data?.success && !isTestAccountSession()) {
          localStorage.setItem('hbu_training_options', JSON.stringify({
            options: res.data.options || {},
            defaults: res.data.defaults || {}
          }))
        }
        return res.data
      })
    }

    localStorage.removeItem('hbu_manual_logout')
    localStorage.removeItem(LOGOUT_REASON_KEY)
    if (!isTestAccountSession()) {
      void runtime.session.persistSessionCookies()
      runtime.session.startSessionKeepAlive()
      if (!isTeacherRoleValue(state.role.value)) runtime.session.startElectricityKeepAlive()
      if (state.studentId.value) {
        void ensureRememberedPasswordCached(state.studentId.value).catch((e) => {
          console.warn('[Session] 登录后缓存记住密码失败:', e)
        })
        if (!isTeacherRoleValue(state.role.value)) {
          startNotificationMonitor({ studentId: state.studentId.value }).catch((e) => {
            console.warn('[Notify] 启动通知监控失败:', e)
          })
          // #610：登录/本地身份恢复后触发系统预调度 reconcile（补建窗口内提醒）
          void reconcileLocalReminders({
            studentId: state.studentId.value,
            reason: 'login'
          }).catch((e) => {
            console.warn('[Reminder] 登录后预调度 reconcile 失败:', e)
          })
          resetCloudSyncCooldownForSession(state.studentId.value)
          // #928：登录事件不再携带成绩（登录组件已先放行界面）——有成绩直接同步，
          // 否则后台补拉成绩后再同步，保证学业快照的输入不被空数组顶替。
          const gradesSnapshot = Array.isArray(data) ? (data as unknown[]) : []
          if (gradesSnapshot.length > 0) {
            syncAfterLogin(state.studentId.value, gradesSnapshot)
          } else {
            void loadGradesThenSyncAfterLogin(state.studentId.value)
          }
          setUsageTrackingStudentId(state.studentId.value)
          initUsageTracker({ studentId: state.studentId.value })
          scheduleUsageUpload({ studentId: state.studentId.value, reason: 'login', force: true })
        } else {
          // 教师不复用学生的通知、提醒、成绩、用量追踪任务。
          setUsageTrackingStudentId('')
        }
      }
    }
    // #962：清理函数不再改动 onlineSessionState —— 手动登录的 online 已由
    // LoginV3.markLoginOnline() 在 emit/publish 登录成功事件**之前**显式写入
    //（两条投递链时序均已确认），这里只负责清维护横幅。
    runtime.session.clearJwxtMaintenance()
    runtime.session.stopJwxtRecoveryPolling()
    // #520：登录成功后主动探测教务会话是否真正恢复（刷新学习通短票/CAS 桥接）。
    // 若探测失败，refreshSessionSilently 内部会自动进入后台重登 + 定时重试，
    // 避免用户重新登录后仍长期停留在「会话已过期」状态。
    if (!isTestAccountSession() && hasTauri) {
      window.setTimeout(() => {
        // 登录成功后探测静默：失败不立即弹「会话失效」横幅，仅后台恢复（#586 Bug2）
        void runtime.session.refreshSessionSilently({ quiet: true })
      }, 2500)
    }
    runtime.lifecycle.recoverViewportAfterTransition()
  }

  // #932：门户登录成功订阅应用级通道 —— 登录组件在「登录中被切走」时会随视图
  // 卸载，Vue 会丢弃已卸载实例的 emit，全局事件才能保证结果仍被应用层接收。
  // 测试环境下 window 被 stub（无 addEventListener），此处做了能力守卫。
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    // 去重：同一次登录可能被两条路径交付 —— 发起提交的组件（publish 不受组件卸载
    // 影响）与「登录中切回页面」的新实例（复用同一请求后又交付一次）。按学号+方式+
    // 时间窗判定为同一次登录，避免整套登录后初始化被重复执行。
    let lastHandledKey = ''
    let lastHandledAt = 0
    subscribePortalLoginSucceeded((detail) => {
      const key = `${detail?.studentId || ''}|${detail?.method || ''}`
      const now = Date.now()
      if (key === lastHandledKey && now - lastHandledAt < LOGIN_DELIVERY_DEDUPE_WINDOW_MS) {
        return
      }
      lastHandledKey = key
      lastHandledAt = now
      handleLoginSuccess({ studentId: detail?.studentId })
    })
  }

  // 处理登出
  const handleLogout = async (options: Record<string, unknown> = {}) => {
    accountSwitchEpoch += 1
    const payload = options && typeof options === 'object' ? options : {}
    const manual = payload.manual !== false
    const reason = String(payload.reason || '').trim()
    const notice = String(payload.notice || '').trim()
    const logoutSid = String(state.studentId.value || localStorage.getItem('hbu_username') || '').trim()
    resetStudyDeadlines()
    const wasTestAccountSession = isTestAccountSession()

    if (!wasTestAccountSession) {
      try {
        await preservePortalRememberedPasswordOnLogout()
      } catch (e) {
        console.warn('[Session] 退出前同步记住密码失败:', e)
      }
    }

    if (manual && logoutSid) {
      // F2：清缓存 / 渲染快照同样是 localStorage 访问，限制存储下会抛错；
      // 逐项尽力而为，确保「登出收口」（学号置空 / 回到首页）不被清理异常打断。
      runLogoutCleanupSafely('用户级缓存清理', () => clearUserScopedCaches(logoutSid))
      runLogoutCleanupSafely('课表渲染快照清理', () => clearScheduleRenderSnapshot(logoutSid))
      // #610：手动登出 = 取消该系统预调度提醒（确定的产品会话策略）；
      // 自动登出（会话过期）不清除，恢复后提醒仍有效。
      void clearRemindersForLogout(logoutSid).catch((e) => {
        console.warn('[Reminder] 登出清理预调度提醒失败:', e)
      })
    }

    // #1442：无论手动或自动登出（manual:false），必须无条件清理静默建号状态 + 全域凭据（AT/bridge/keyring OIDC）并广播登出事件
    runLogoutCleanupSafely('统一身份凭据清理', () => {
      resetSilentIdentityBootstrapState()
      clearAllSessionCredentials()
    })
    runLogoutCleanupSafely('清除首页使用习惯', () => clearHomeRoutine(logoutSid))
    runLogoutCleanupSafely('登出事件派发', () => {
      window.dispatchEvent(new CustomEvent('hbu-session-logout', {
        detail: { studentId: logoutSid, manual }
      }))
    })

    // P0：游戏落盘身份必须在**每次**登出时清理（手动登出已由 clearUserScopedCaches 覆盖，
    // 这里补齐会话失效的自动登出路径）。登出后学号归零，但设备级的 `<gameId>_rank_context_v1`
    // 与模块中心学生档案仍是上一位用户的昵称/班级快照 —— 未登录时打开模块会被当作
    // 「当前用户」展示、甚至以其身份提交成绩。只清游戏身份，不动教务缓存（离线展示仍可用）。
    // 尽力而为（F2）：限制存储环境下清理抛错不得打断登出流程，必须在 state 重置之前就被吞掉。
    runLogoutCleanupSafely('游戏落盘身份清理', () => clearGameIdentityCaches(logoutSid))

    // #1065/#1061：教师只读业务快照（课程名 / 教学班 / 监考考试安排 / 通知正文）按
    // `teacher:{工号}:{学期}:*` 持久化在 localStorage，登出后仍可读。与游戏身份同理，
    // 必须在**每次**登出（手动 + 会话失效自动）按账号清理，并丢弃在途的教师请求，
    // 否则设备共享时下一位用户会看到上一位教师的只读数据。尽力而为，不得打断登出。
    runLogoutCleanupSafely('教师快照清理', () => {
      clearTeacherFetchInFlight()
      clearTeacherSnapshotScope(logoutSid)
    })

    runtime.navigation.applyViewState('home')
    state.gradeData.value = []
    state.gradeTeacherCache.value = null
    state.gradeTeacherCacheSid.value = ''
    state.studentId.value = ''
    state.userUuid.value = ''
    // 退出后解除教师身份（本地教师入口偏好不能继续驱动教师首页）。
    if (typeof state.setIdentityRole === 'function') state.setIdentityRole('student')
    // 契约 D：登出必须把在线会话态一并重置为未确认（`unknown`）。只清学号会留下
    // 「sessionVerified=true 但身份为空」的不一致态 —— 当前虽无身份可注入，但任何
    // studentId 回填（缓存/恢复链）都会立刻被当作「已确认会话」放行游戏身份。
    // 复用认证状态层的既有状态机（同一 ref，见 appState 的 authRefs.onlineSessionState）。
    state.onlineSessionState.value = 'unknown'
    runtime.navigation.replaceHistorySnapshot('home')

    runtime.session.stopSessionKeepAlive()
    runtime.session.stopElectricityKeepAlive()
    void stopNotificationMonitor()
    runtime.session.stopJwxtRecoveryPolling()
    runtime.session.clearJwxtMaintenance()
    clearSessionReference()
    localStorage.removeItem(LOGIN_SESSION_TOKEN_KEY)
    localStorage.removeItem(LOGIN_METHOD_KEY)
    localStorage.removeItem(LOGIN_TEMP_FLAG_KEY)
    localStorage.removeItem(SCHEDULE_POPUP_PENDING_KEY)
    localStorage.removeItem(SCHEDULE_SWITCH_PENDING_KEY)
    clearDailyAccessGrant()
    if (reason) {
      localStorage.setItem(LOGOUT_REASON_KEY, reason)
    } else {
      localStorage.removeItem(LOGOUT_REASON_KEY)
    }
    if (manual) {
      localStorage.setItem('hbu_manual_logout', 'true')
    } else {
      localStorage.removeItem('hbu_manual_logout')
    }
    if (wasTestAccountSession) {
      clearTestAccountRuntimeCaches()
      clearTestAccountSession()
    } else {
      closeAppCenterWindowsSafely(logoutSid)
      invokeNative('logout').catch(() => {})
    }
    if (notice) {
      window.setTimeout(() => {
        window.alert(notice)
      }, 80)
    }
    // Widget 快照属于真实账号设备状态，演示账号退出时不触发 native/plugin 清理。
    if (!wasTestAccountSession) {
      clearWidgetForLogout().catch(() => {})
    }
    // 清除跨天定时器
    runtime.notification.stopWidgetCrossDayTimer()
  }

  // 切换登录模式
  const handleSwitchLoginMode = (mode: string) => {
    state.loginMode.value = mode
    localStorage.setItem(LOGIN_METHOD_VIEW_KEY, mode)
  }

  // #1048 / #1061：切号结果来自 Rust 已恢复并在线的目标账号，角色与工号必须一起交付。
  // 本地 Cookie 注入（local_activated）不等于在线可用：只有 Rust 在线确认
  // （online_ready）才开放在线业务，否则明确提示「目标账号需要重新登录」或
  // 以缓存离线态自动重试；绝不静默换回旧账号、绝不虚报在线成功。
  const handleAccountSwitch = (account: AccountSwitchOutcome) => {
    const role = normalizeLoginRole(account?.role)
    const sid = normalizePortalAccountId(account?.studentId, role)
    if (!sid) return
    const epoch = ++accountSwitchEpoch
    const isCurrent = () => accountSwitchEpoch === epoch
      && state.studentId.value === sid && state.role.value === role
    const previousSid = String(state.studentId.value || '').trim()
    resetStudyDeadlines()

    // 先停止旧账号后台任务，避免其迟到的学生通知/电费刷新污染教师新会话。
    stopNotificationMonitor()
    runtime.session.stopSessionKeepAlive()
    runtime.session.stopElectricityKeepAlive()
    runtime.session.stopJwxtRecoveryPolling()
    if (previousSid !== sid) {
      if (previousSid) {
        // #1442：切号立即同步清理旧账号内存 AT、bridge 令牌、静默建号状态与 keyring OIDC 会话，彻底防串号
        runLogoutCleanupSafely('切号清理旧身份凭据', () => {
          resetSilentIdentityBootstrapState()
          clearAllSessionCredentials()
        })
        runLogoutCleanupSafely('清除首页使用习惯', () => clearHomeRoutine(previousSid))
        runLogoutCleanupSafely('切号派发旧会话登出事件', () => {
          window.dispatchEvent(new CustomEvent('hbu-session-logout', {
            detail: { studentId: previousSid, manual: false, reason: 'account-switch' }
          }))
        })
      }
      closeAppCenterWindowsSafely(previousSid)
      runLogoutCleanupSafely('游戏落盘身份清理', () => clearGameIdentityCaches(previousSid))
      clearScheduleRenderSnapshot()
      // #1061/#1065：切到别的账号时丢弃上一账号在途的教师只读请求，避免其迟到结果
      // 被目标账号的 singleflight 复用/覆盖（快照本身按 `teacher:{工号}:...` 键隔离，
      // 故这里只清在途表，不清目标账号自己的快照）。
      clearTeacherFetchInFlight()
    }
    state.studentId.value = sid
    state.setIdentityRole(role)
    state.onlineSessionState.value = 'recovering'
    state.userUuid.value = ''
    state.gradeData.value = []
    state.gradeTeacherCache.value = null
    state.gradeTeacherCacheSid.value = sid
    saveRememberedUsername(sid, role)
    writeLoginFormAccount(role, sid)
    // 前端旧账号的设备级快照不是目标账号的 cookie。验证失败时后台恢复会
    // 优先读取此键，必须先清掉，否则可能用旧账号 Cookie 悄悄恢复错号。
    // Rust DB 中各账号的加密会话不受影响；目标账号确认在线后会重新写入。
    clearSessionReference()
    localStorage.removeItem('hbu_training_options')
    setUsageTrackingStudentId('')
    localStorage.removeItem('hbu_manual_logout')
    localStorage.removeItem(LOGOUT_REASON_KEY)
    runtime.navigation.applyViewState('home')
    runtime.navigation.replaceHistorySnapshot('home')
    if (isTestAccountSession()) {
      state.onlineSessionState.value = 'online'
      return
    }

    const onlineReady = account?.onlineReady === true
    const needsLogin = account?.needsLogin === true
    const failureReason = String(account?.failureReason || '').trim()

    // 未在线就绪：目标身份已切换，但在线业务保持关闭（渐进开放）。
    if (!onlineReady) {
      if (needsLogin) {
        // 目标账号凭据缺失/失效：明确要求重新登录，且不启动自动恢复轮询
        //（避免用其他账号凭据或反复无效重试掩盖问题）。
        state.onlineSessionState.value = 'needs_login'
        runtime.session.markJwxtMaintenance(
          `已切换到 ${sid}，该账号需要重新登录后才能使用在线功能。`,
          { phase: 'need_login', detail: failureReason || '目标账号需要重新登录' }
        )
      } else {
        // 网络/维护故障：可重试，保留缓存身份并后台恢复，不诱导用户重新登录。
        state.onlineSessionState.value = 'cached_offline'
        runtime.session.markJwxtMaintenance(
          '已切换账号，在线验证暂不可用，当前展示缓存数据，将自动重试。',
          { phase: 'failed', detail: failureReason || '在线验证未完成' }
        )
        runtime.session.startJwxtRecoveryPolling()
      }
      return
    }

    // 在线就绪：开放在线业务；教师身份不复用学生的电费/通知/成绩任务。
    void (async () => {
      try {
        if (!isCurrent()) return
        await runtime.session.persistSessionCookies()
        if (!isCurrent()) return
        runtime.session.startSessionKeepAlive()
        runtime.session.notifySessionOnline('account-switch')
        if (isTeacherRoleValue(role)) {
          setUsageTrackingStudentId('')
          return
        }
        // #1442：学生新账号在线确认后后台静默建号/换票（同号单飞，不与 hbu-session-online 重复发请求）
        void triggerSilentIdentityBootstrap(sid, 'account-switch')
        runtime.session.startElectricityKeepAlive()
        void runtime.grade.handleRefreshGrades()
        startNotificationMonitor({ studentId: sid }).catch((e) => {
          console.warn('[Notify] 切换账号后启动通知监控失败:', e)
        })
        void reconcileLocalReminders({ studentId: sid, reason: 'account-switch' }).catch((e) => {
          console.warn('[Reminder] 切换账号后预调度 reconcile 失败:', e)
        })
        resetCloudSyncCooldownForSession(sid)
        runAutoCloudSyncAfterLogin({ studentId: sid, latestGrades: [] }).catch((e) => {
          console.warn('[CloudSync] 切换账号后自动同步失败:', e)
        })
        setUsageTrackingStudentId(sid)
      } catch (e) {
        // 在线已确认，后续初始化失败不得回退为「未在线」；仅记录日志。
        console.warn('[Session] 切换账号后初始化在线业务失败:', e)
      }
    })()
  }

  const handleRequireLogin = () => {
    state.showLoginPrompt.value = true
    setTimeout(() => {
      state.showLoginPrompt.value = false
    }, 2200)
  }

  return {
    handleLoginSuccess,
    handleLogout,
    handleSwitchLoginMode,
    handleRequireLogin,
    handleAccountSwitch
  }
}
