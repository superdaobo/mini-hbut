<script setup>
import { ref, computed, onMounted, onActivated, onDeactivated, onBeforeUnmount, watch } from 'vue'
import axios from 'axios'
import { fetchRemoteConfig, applyOcrRuntimeConfig, getStoredOcrConfig } from '../utils/remote_config.js'
import { invokeNative as invoke, isTauriRuntime } from '../platform/native'
import { useLoginQrFlows, withTimeout } from '../features/auth/composables/useLoginQrFlows'
import { pushDebugLog } from '../utils/debug_logger'
import { setCachedData } from '../utils/api.js'
import { friendlyLoginError } from '../utils/login_errors.js'
import {
  TEST_ACCOUNT,
  TEST_ACCOUNT_LOGIN_METHOD,
  isTestAccountCredentials,
  markTestAccountSession
} from '../utils/test_account.js'
import {
  getTestAccountGrades,
  seedTestAccountCaches
} from '../utils/test_account_fixtures.js'
import {
  buildHbutAccountKey,
  loadChaoxingRememberedPassword,
  loadPortalRememberedPassword,
  saveRememberedCredential,
  syncPortalRememberCredential
} from '../utils/credential_storage.js'
import {
  CHAOXING_ACCOUNT_KEY,
  CHAOXING_REMEMBER_KEY,
  persistChaoxingCredentials,
  resolveChaoxingStudentId as resolveChaoxingStudentIdHelper,
  writeChaoxingBoundSid
} from '../utils/chaoxing_login_helper'
import {
  NON_OFFICIAL_DISCLAIMER_EN,
  NON_OFFICIAL_DISCLAIMER_ZH
} from '../config/app_store_policy'
import { saveRememberedUsername } from '../utils/remembered_username.js'
import { normalizePortalAccountId } from '../utils/portal_account.js'
import { normalizeLoginRole, readLoginFormAccount, readLoginRole, writeLoginFormAccount, writeLoginRole } from '../utils/login_role.js'
import {
  isLoginInFlight,
  loginInFlightMethod,
  releaseTimedOutLoginGate,
  resetLoginGateIfStale,
  runExclusiveLogin,
  waitForInFlightLogin
} from '../app/coordinators/sessionGate'
import { noteLoginSuccess, noteLoginCooldownFromError, loginCooldownRemainingMs } from '../app/coordinators/loginCooldown'
import {
  LOGIN_METHOD_CHAOXING_PASSWORD,
  LOGIN_METHOD_CHAOXING_QR,
  LOGIN_METHOD_PORTAL_PASSWORD,
  LOGIN_METHOD_PORTAL_QR,
  normalizePortalLoginOutcome,
  publishPortalLoginSucceeded,
  triggersLoginCooldown
} from '../app/coordinators/loginOutcome'
import { useAuthStore } from '../stores'
import { useLocale } from '../utils/app_i18n'

const { t } = useLocale()

/**
 * i18n 占位符插值：将 key 字典中的 {name} 占位替换为实际值。
 * 仅用于字典内模板文案（如「二维码剩余 {n} 秒」）。
 */
const tr = (key, params = {}) => {
  let text = t(key)
  for (const [name, value] of Object.entries(params)) {
    text = text.split(`{${name}}`).join(String(value))
  }
  return text
}

const props = defineProps({
  loginMode: { type: String, default: 'portal' }
})

const authStore = useAuthStore()
/** 手动登录成功：在线会话已建立（与后台恢复路径的 notifySessionOnline 对齐） */
const markLoginOnline = () => {
  authStore.onlineSessionState = 'online'
}

const emit = defineEmits(['success', 'switchMode', 'showLegal'])

const LOGIN_METHOD_KEY = 'hbu_login_method'
const LOGIN_MODE_PREF_KEY = 'hbu_login_entry_mode'
const LOGIN_TEMP_FLAG_KEY = 'hbu_login_temporary'
const LOGOUT_REASON_KEY = 'hbu_logout_reason'
const TEMP_SESSION_EXPIRED_REASON = 'temp_session_expired'

const LOGIN_MODES = [
  {
    key: 'portal',
    titleKey: 'login.mode.portalTitle',
    descKey: 'login.mode.portalDesc'
  },
  {
    key: 'chaoxing',
    titleKey: 'login.mode.chaoxingTitle',
    descKey: 'login.mode.chaoxingDesc'
  }
]

/**
 * 登录身份：学生端 / 教师端。
 *
 * 教师与学生**共用同一套门户 CAS 登录**（门户登录框本身即「请输入学号/工号」），
 * 所以这里的入口选择**不决定身份**，只决定 UI 形态：
 * - 教师端不提供「学习通」入口（教师不使用学习通）；
 * - 登录成功后一律以教务系统返回的身份为准（见 `applyPortalLoginResult`），
 *   用户选错入口也不会导致功能可见性错误。
 */
const IDENTITY_ROLES = [
  { key: 'student', labelKey: 'login.role.student' },
  { key: 'teacher', labelKey: 'login.role.teacher' }
]

const loginRole = ref(readLoginRole())
const isTeacherRole = computed(() => loginRole.value === 'teacher')

/**
 * 登录表单「上次使用的账号」按身份分开记忆（实现见 `utils/login_role.js`）。
 *
 * 学生与教师共用同一个门户登录接口，但**账号体系不同**（学号 / 工号）：
 * 若共用一个键，学生保存的账号密码会出现在教师端输入框里（反之亦然）。
 * 注意：凭据本身（`hbut:<账号>`）本来就按账号存储、天然隔离，
 * 这里修的只是**表单预填**这一个入口。
 */
const switchRole = (role) => {
  const next = IDENTITY_ROLES.some((item) => item.key === role) ? role : 'student'
  if (next === loginRole.value) return
  loginRole.value = next
  writeLoginRole(next)
  statusMsg.value = ''
  clearDebugLogs()
  // 教师端只支持门户账号密码；从教师端切回学生端时保留用户原先选择的模式
  if (next === 'teacher') {
    switchMode('portal')
  }
  // 切换身份后必须按新身份重新预填：两个身份的账号体系不同，
  // 不能把上一个身份的账号密码留在输入框里
  void hydrateRememberedCredentials(next)
}

const normalizeModeKey = (mode) => {
  const raw = String(mode || '').trim()
  if (!raw) return ''
  if (raw === 'portal' || raw.startsWith('portal_')) return 'portal'
  if (raw === 'chaoxing' || raw.startsWith('chaoxing_')) return 'chaoxing'
  return raw
}

const isKnownMode = (mode) => LOGIN_MODES.some((item) => item.key === mode)
const resolveInitialMode = () => {
  // 教师端只提供门户账号密码（教师不使用学习通）
  if (isTeacherRole.value) return 'portal'
  const fromProp = normalizeModeKey(props.loginMode)
  if (isKnownMode(fromProp)) return fromProp
  const fromStorage = normalizeModeKey(localStorage.getItem(LOGIN_MODE_PREF_KEY))
  if (isKnownMode(fromStorage)) return fromStorage
  return 'portal'
}

const activeMode = ref(resolveInitialMode())
// 登录入口元信息（t() 化，模板里经 currentModeMeta 展示）
const currentModeMeta = computed(() => {
  const meta = LOGIN_MODES.find((item) => item.key === activeMode.value) || LOGIN_MODES[0]
  return {
    key: meta.key,
    title: t(meta.titleKey),
    desc: t(meta.descKey)
  }
})
const username = ref('')
const password = ref('')
const chaoxingAccount = ref('')
const chaoxingPassword = ref('')
const rememberMe = ref(true)
const agreePolicy = ref(true)
// #932：登录期间切走再切回时，沿用模块级单飞门的在飞状态，避免丢失「登录中」
const loading = ref(!resetLoginGateIfStale() && isLoginInFlight())
const cooldownSeconds = ref(0)
let cooldownTimer = null

/** 前台也遵守 Rust 返回的登录冷却时间；已发送的请求不因计时器消失而重发。 */
const refreshLoginCooldown = () => {
  if (cooldownTimer !== null) {
    window.clearTimeout(cooldownTimer)
    cooldownTimer = null
  }
  cooldownSeconds.value = Math.ceil(loginCooldownRemainingMs() / 1000)
  if (cooldownSeconds.value > 0) {
    cooldownTimer = window.setTimeout(refreshLoginCooldown, 1000)
  }
}

const statusMsg = ref('')
const ocrConfigMode = ref(t('login.ocr.local'))
const debugLogs = ref([])
const OCR_READY_REUSE_MS = 90 * 1000
/**
 * #929：登录提交的前端超时兜底。正常链路（含验证码 OCR 与 CAS 补偿）约 9s，
 * 最坏不超过 HttpClient 单请求 30s；超过该值视为本次等待已不可靠，放行界面重试。
 */
const LOGIN_SUBMIT_TIMEOUT_MS = 60 * 1000
let ocrReadyInFlight = null
let ocrReadyAt = 0

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const CHAOXING_FORGET_PWD_URL = 'https://passport2.chaoxing.com/pwd/findpwd?version=1&fid=0&flushCookie=true&independentId=0&refer=https%3A%2F%2Fi.chaoxing.com'

const isPortalMode = computed(() => activeMode.value === 'portal')
const isChaoxingMode = computed(() => activeMode.value === 'chaoxing')
const canSubmitPasswordLogin = computed(() => {
  // 仅提交中禁用；账号/密码/协议未满足时保持可点击，由 handlePasswordLogin
  // 给出明确提示（否则按钮灰置时用户看不到任何原因说明）。
  return !loading.value && cooldownSeconds.value === 0
})
const canSubmitChaoxingPasswordLogin = computed(() => {
  return !loading.value
})

const resolveChaoxingStudentId = (payload = null) =>
  resolveChaoxingStudentIdHelper({
    payload,
    accountHint: chaoxingAccount.value,
    apiBase: API_BASE,
    onDebug: pushDebug
  })

/**
 * 归一化登录方式标记：写入本地存储的值只会是下面几个字面量之一。
 *
 * 显式白名单而非直接透传入参：`applyLoginMethodStorage` 现在会收到来自
 * 「复用路径」的变量（门内标注的登录方式），白名单既保证存储值恒可枚举，
 * 也让静态分析能确认落入 localStorage 的不会是任意内容（CodeQL
 * js/clear-text-storage-of-sensitive-data）。
 */
const resolveStoredLoginMethod = (mode) => {
  // 演示会话标记：test_account.js 以该值判定「测试账号会话」，不可被归一化掉
  if (mode === TEST_ACCOUNT_LOGIN_METHOD) return 'test_account'
  if (mode === LOGIN_METHOD_PORTAL_QR) return 'portal_qr_temp'
  if (mode === LOGIN_METHOD_CHAOXING_PASSWORD) return 'chaoxing_password'
  if (mode === LOGIN_METHOD_CHAOXING_QR) return 'chaoxing_qr_temp'
  return 'portal_password'
}

const applyLoginMethodStorage = (mode) => {
  const safeMode = resolveStoredLoginMethod(String(mode || ''))
  const isTemp = safeMode.endsWith('_temp')
  localStorage.setItem(LOGIN_METHOD_KEY, safeMode)
  localStorage.setItem(LOGIN_TEMP_FLAG_KEY, isTemp ? '1' : '0')
}

const pushDebug = (message) => {
  const text = String(message || '').trim()
  if (!text) return
  const ts = new Date().toLocaleTimeString()
  debugLogs.value = [`[${ts}] ${text}`, ...debugLogs.value].slice(0, 30)
  pushDebugLog('Login', text, 'debug')
}

const pushDebugList = (items) => {
  if (!Array.isArray(items)) return
  items.forEach((item) => pushDebug(item))
}

const clearDebugLogs = () => {
  debugLogs.value = []
}

/**
 * 判断后端门户 pending 错误：匹配 Rust 侧下发的中文错误 message 原文。
 * 注意：这里匹配的是后端数据值（不可翻译），与界面文案无关。
 */
const isPortalPendingError = (err) => {
  const msg = String(err?.message || err || '').toLowerCase()
  return msg.includes('未完成') || msg.includes('not complete') || msg.includes('等待')
}

const resolveOcrModeLabel = (status, endpoint) => {
  const activeSource = String(status?.active_source || '').trim()
  if (activeSource.includes('fallback') || activeSource.includes('local')) return t('login.ocr.local')
  if (activeSource && activeSource !== 'unknown') return t('login.ocr.remote')

  const configured = String(status?.configured_endpoint || '').trim()
  if (configured || endpoint) return t('login.ocr.remote')
  if (status?.fallback_used) return t('login.ocr.local')
  return t('login.ocr.local')
}

const refreshOcrMode = async (endpointHint = '') => {
  try {
    const runtime = await invoke('get_ocr_runtime_status')
    ocrConfigMode.value = resolveOcrModeLabel(runtime, endpointHint)
    const activeSource = String(runtime?.active_source || '')
    pushDebugLog(
      'Login',
      `OCR运行态 mode=${ocrConfigMode.value} source=${activeSource || 'unknown'}`,
      'debug'
    )
  } catch {
    ocrConfigMode.value = endpointHint ? t('login.ocr.remote') : t('login.ocr.local')
    pushDebugLog('Login', '获取 OCR 运行态失败，使用本地模式显示', 'warn')
  }
}

const ensureOcrEndpointReady = async ({ force = false } = {}) => {
  if (!force && ocrReadyInFlight) {
    return ocrReadyInFlight
  }
  if (!force && ocrReadyAt > 0 && Date.now() - ocrReadyAt < OCR_READY_REUSE_MS) {
    return
  }
  const task = (async () => {
    let endpointHint = ''
    try {
      const cfg = await fetchRemoteConfig()
      await applyOcrRuntimeConfig(cfg)
      endpointHint = String(cfg?.ocr?.endpoint || '').trim()
      pushDebugLog('Login', `OCR配置已应用（远程配置）：${endpointHint || '未返回主端点'}`, 'info')
    } catch (e) {
      console.warn('[OCR] 拉取远程配置失败，改用本地 OCR 配置:', e)
      pushDebugLog('Login', 'OCR远程配置拉取失败，切换本地配置', 'warn', e)
      const localCfg = getStoredOcrConfig()
      await applyOcrRuntimeConfig({
        ocr: {
          enabled: true,
          endpoint: localCfg.endpoint,
          endpoints: localCfg.endpoints,
          local_fallback_endpoints: localCfg.local_fallback_endpoints
        }
      })
      endpointHint = localCfg.endpoint
      pushDebugLog('Login', `OCR配置已应用（本地配置）：${endpointHint || '未配置主端点'}`, 'info')
    }
    await refreshOcrMode(endpointHint)
    ocrReadyAt = Date.now()
  })()
  ocrReadyInFlight = task
  try {
    await task
  } finally {
    if (ocrReadyInFlight === task) {
      ocrReadyInFlight = null
    }
  }
}

const handleOcrConfigUpdated = () => {
  const localCfg = getStoredOcrConfig()
  refreshOcrMode(String(localCfg.endpoint || '').trim())
}

/**
 * 登录结果落地（手动提交与「登录中切回页面」复用两条路径共用）。
 *
 * `method` 标注本次登录方式：复用路径必须先读取门内标注（loginInFlightMethod），
 * 否则扫码/学习通登录会被错误落成门户密码登录 —— 临时会话标记与自动重登的凭据
 * 选择都会跟着错；且只有门户密码登录才应登记 Rust 侧登录冷却。
 *
 * @returns 是否登录成功
 */
const applyPortalLoginResult = async (result, { method = LOGIN_METHOD_PORTAL_PASSWORD } = {}) => {
  if (!result?.success) {
    const error = result?.error || ''
    if (noteLoginCooldownFromError(error) > 0) refreshLoginCooldown()
    statusMsg.value = `❌ ${friendlyLoginError(error)}`
    return false
  }

  // 后端返回的工号与角色是唯一可信来源；不能把教师入口偏好当成认证角色。
  const role = normalizeLoginRole(result?.data?.role)
  const sid = normalizePortalAccountId(
    result?.data?.student_id ?? result?.data?.studentId, role
  )
  if (!sid) {
    statusMsg.value = '❌ 登录结果缺少有效账号，请重新登录'
    return false
  }

  // 密钥环可能响应较慢：捕获本次凭据快照，不让本地写入阻塞已确认的 CAS 登录。
  const credentials = { account: username.value, secret: password.value, remember: rememberMe.value }

  // 先一次性确认前端的身份/在线会话，再投递成功通知；本地存储异常也不阻断。
  authStore.establishSession({ studentId: sid, role })
  saveRememberedUsername(sid, role)
  loginRole.value = writeLoginRole(role)
  writeLoginFormAccount(role, sid)
  applyLoginMethodStorage(method)
  localStorage.removeItem(LOGOUT_REASON_KEY)
  markLoginOnline()
  if (triggersLoginCooldown(method)) {
    noteLoginSuccess()
  }
  statusMsg.value = t('login.status.signInSuccessSyncing')
  publishPortalLoginSucceeded({ studentId: sid, method })
  // 本地凭据保存不影响会话成功反馈；即使用户切页，快照仍独立完成。
  void (async () => {
    try {
      await savePortalCredentials(credentials)
      await syncPortalRememberCredential({
        username: credentials.account,
        studentId: sid,
        password: credentials.secret,
        remember: credentials.remember
      })
    } catch {
      pushDebugLog('Login', '登录成功，但保存本地凭据失败', 'warn')
    }
  })()
  return true
}

/** 组件实例内的恢复序号：新一次恢复/提交会让在途的恢复结果失效 */
let resumeWatchSeq = 0

/**
 * #932：挂载时若单飞门已有登录在飞（登录期间切走再切回），
 * 复用同一请求并把结果同步到界面，避免回到空白表单或永久停留在「登录中」。
 */
const resumeInFlightLogin = async () => {
  if (resetLoginGateIfStale()) {
    loading.value = false
    return
  }
  if (!isLoginInFlight()) return
  // 门内在飞期间读取登录方式（请求结束会在 finally 中清理该标记）
  const method = loginInFlightMethod()
  const seq = ++resumeWatchSeq
  const isChaoxingInFlight =
    method === LOGIN_METHOD_CHAOXING_PASSWORD || method === LOGIN_METHOD_CHAOXING_QR
  loading.value = true
  statusMsg.value = isChaoxingInFlight ? t('login.error.cx.signingIn') : t('login.status.signingIn')
  try {
    // #929：等待同样带上限 —— 门内可能是已失联的死 promise，
    // 界面必须在有限时间内恢复可交互，而不是永久转圈。
    const outcome = await withTimeout(
      waitForInFlightLogin(),
      LOGIN_SUBMIT_TIMEOUT_MS,
      t('login.error.submitTimeout')
    )
    if (seq !== resumeWatchSeq || outcome === null) return
    // 按门内标注的登录方式落地，避免把扫码/学习通登录落成门户密码登录（N2）
    if (isChaoxingInFlight) {
      await handleChaoxingLoginSuccess(outcome, method)
    } else {
      await applyPortalLoginResult(normalizePortalLoginOutcome(outcome), { method })
    }
  } catch (e) {
    if (seq !== resumeWatchSeq) return
    const errMsg = e?.response?.data?.error || e?.message || t('login.error.unknown')
    statusMsg.value = `⚠️ ${friendlyLoginError(errMsg)}`
    if (errMsg === t('login.error.submitTimeout')) {
      releaseTimedOutLoginGate(LOGIN_SUBMIT_TIMEOUT_MS - 1000)
    } else {
      resetLoginGateIfStale()
    }
  } finally {
    if (seq === resumeWatchSeq) loading.value = false
  }
}

const savePortalCredentials = async ({ account, secret, remember }) => {
  if (remember) {
    localStorage.setItem('hbu_remember', 'true')
    await saveRememberedCredential(buildHbutAccountKey(account), secret)
    localStorage.removeItem('hbu_credentials')
  } else {
    localStorage.removeItem('hbu_credentials')
    localStorage.setItem('hbu_remember', 'false')
    await saveRememberedCredential(buildHbutAccountKey(account), '')
  }
}

const saveChaoxingCredentials = (snapshot = null) =>
  persistChaoxingCredentials({
    account: String(snapshot?.account ?? chaoxingAccount.value ?? '').trim(),
    secret: String(snapshot?.secret ?? chaoxingPassword.value ?? ''),
    remember: snapshot ? Boolean(snapshot.remember) : rememberMe.value,
    studentId: String(snapshot?.studentId ?? '').trim()
  })

const handleTestAccountLogin = async () => {
  loading.value = true
  statusMsg.value = t('login.status.enteringDemo')
  try {
    markTestAccountSession()
    username.value = TEST_ACCOUNT.studentId
    authStore.establishSession({ studentId: TEST_ACCOUNT.studentId, role: 'student' })
    saveRememberedUsername(TEST_ACCOUNT.studentId)
    localStorage.setItem('hbu_remember', 'false')
    localStorage.setItem('hbu_login_entry_mode', 'portal')
    applyLoginMethodStorage(TEST_ACCOUNT_LOGIN_METHOD)
    localStorage.removeItem('hbu_manual_logout')
    localStorage.removeItem(LOGOUT_REASON_KEY)
    seedTestAccountCaches(setCachedData, TEST_ACCOUNT.studentId)
    markLoginOnline()
    statusMsg.value = t('login.status.demoLoaded')
    emit('success', getTestAccountGrades())
  } finally {
    loading.value = false
  }
}

const handlePasswordLogin = async () => {
  if (loading.value) return
  if (loginCooldownRemainingMs() > 0) {
    refreshLoginCooldown()
    statusMsg.value = friendlyLoginError(`⚠️ 登录冷却中，请 ${cooldownSeconds.value} 秒后再试`)
    return
  }
  if (isLoginInFlight() && !resetLoginGateIfStale()) {
    void resumeInFlightLogin()
    return
  }
  if (!username.value || !password.value) {
    statusMsg.value = t('login.error.enterCredentials')
    return
  }
  if (!agreePolicy.value) {
    statusMsg.value = t('login.error.agreePolicy')
    return
  }

  if (isTestAccountCredentials(username.value, password.value)) {
    await handleTestAccountLogin()
    return
  }

  loading.value = true
  statusMsg.value = t('login.status.signingIn')
  void ensureOcrEndpointReady().catch((e) => {
    pushDebugLog('Login', '登录前 OCR 配置刷新失败（已忽略）', 'warn', e)
  })
  try {
    // #929：提交带超时兜底 —— 单飞门复用（后台重登在飞）或原生侧失联时，
    // 界面也能在有限时间内恢复可交互，而不是永久转圈且无任何提示。
    const res = await withTimeout(
      axios.post(`${API_BASE}/v2/start_login`, {
        username: username.value,
        password: password.value,
        captcha: '',
        lt: '',
        execution: ''
      }),
      LOGIN_SUBMIT_TIMEOUT_MS,
      t('login.error.submitTimeout')
    )
    await applyPortalLoginResult(res.data)
  } catch (e) {
    const errMsg = e.response?.data?.error || e.message || t('login.error.unknown')
    if (noteLoginCooldownFromError(errMsg) > 0) refreshLoginCooldown()
    statusMsg.value = `⚠️ ${friendlyLoginError(errMsg)}`
    // #929：超时/失败后，若门内请求已超过失联阈值则立即清理，
    // 让用户的下一次点击能发起真实登录，而不是继续复用同一个死 promise。
    resetLoginGateIfStale()
  } finally {
    loading.value = false
    await refreshOcrMode(String(getStoredOcrConfig().endpoint || '').trim())
  }
}

const handleChaoxingLoginSuccess = async (payload, modeKey, credentialsSnapshot = null) => {
  const sid = await resolveChaoxingStudentId(payload)
  if (!sid) {
    throw new Error(t('login.error.cx.noStudentId'))
  }
  const credentials = credentialsSnapshot ?? {
    account: chaoxingAccount.value,
    secret: chaoxingPassword.value,
    remember: rememberMe.value
  }
  username.value = sid
  authStore.establishSession({ studentId: sid, role: 'student' })
  saveRememberedUsername(sid)
  const effectiveAccount = String(payload?.account || credentials.account || '').trim()
  if (modeKey === LOGIN_METHOD_CHAOXING_PASSWORD && effectiveAccount) {
    writeChaoxingBoundSid(effectiveAccount, sid)
  }
  applyLoginMethodStorage(modeKey)
  localStorage.removeItem('hbu_manual_logout')
  localStorage.removeItem(LOGOUT_REASON_KEY)
  markLoginOnline()
  statusMsg.value =
    modeKey === LOGIN_METHOD_CHAOXING_QR
      ? t('login.cx.qr.successSyncing')
      : t('login.status.signInSuccessSyncing')
  pushDebugList(payload?.debug)
  // #932：与门户登录保持一致，走应用级通道交付结果，登录期间切页也不会丢失成功事件
  publishPortalLoginSucceeded({ studentId: sid, method: modeKey })
  // 密钥环写入异步不阻塞登录收口（与 applyPortalLoginResult 对齐）
  if (modeKey === LOGIN_METHOD_CHAOXING_PASSWORD) {
    void saveChaoxingCredentials({ ...credentials, studentId: sid }).catch(() => {
      pushDebugLog('Login', '学习通登录成功，但保存本地凭据失败', 'warn')
    })
  }
}

const handleChaoxingPasswordLogin = async () => {
  if (loading.value) return
  if (isLoginInFlight() && !resetLoginGateIfStale()) {
    void resumeInFlightLogin()
    return
  }
  if (!chaoxingAccount.value || !chaoxingPassword.value) {
    statusMsg.value = t('login.error.cx.enterCredentials')
    return
  }
  if (!agreePolicy.value) {
    statusMsg.value = t('login.error.agreePolicy')
    return
  }
  if (!isTauriRuntime()) {
    statusMsg.value = t('login.error.cx.notSupportedNative')
    return
  }

  const credentialsSnapshot = {
    account: chaoxingAccount.value,
    secret: chaoxingPassword.value,
    remember: rememberMe.value
  }
  loading.value = true
  statusMsg.value = t('login.error.cx.signingIn')
  try {
    // 带前端超时兜底与失联清理，杜绝原生命令慢/失联时界面无限转圈
    const payload = await withTimeout(
      runExclusiveLogin(
        () =>
          invoke('chaoxing_password_login', {
            account: credentialsSnapshot.account,
            password: credentialsSnapshot.secret
          }),
        { method: LOGIN_METHOD_CHAOXING_PASSWORD }
      ),
      LOGIN_SUBMIT_TIMEOUT_MS,
      t('login.error.submitTimeout')
    )
    await handleChaoxingLoginSuccess(payload, LOGIN_METHOD_CHAOXING_PASSWORD, credentialsSnapshot)
  } catch (e) {
    const rawMsg = e?.message || String(e || '')
    statusMsg.value = tr('login.error.cx.signInFailed', { err: friendlyLoginError(rawMsg) })
    pushDebug(`学习通密码登录失败: ${rawMsg}`)
    if (rawMsg === t('login.error.submitTimeout')) {
      releaseTimedOutLoginGate(LOGIN_SUBMIT_TIMEOUT_MS - 1000)
    }
    resetLoginGateIfStale()
  } finally {
    loading.value = false
  }
}

// #1445：门户扫码与学习通扫码状态机收敛至 useLoginQrFlows，业务落地由回调注入。
const {
  portalQrVisible,
  chaoxingQrVisible,
  qrImageBase64,
  qrState,
  qrStateMessage,
  qrSubmitting,
  qrRemainingSeconds,
  cxQrImageBase64,
  cxQrState,
  cxQrStateMessage,
  cxQrSubmitting,
  cxQrRemainingSeconds,
  resetQrState,
  resetCxQrState,
  initPortalQrLogin,
  openPortalQrPanel,
  closePortalQrPanel,
  confirmPortalQrLogin,
  initChaoxingQrLogin,
  openChaoxingQrPanel,
  closeChaoxingQrPanel,
  confirmChaoxingQrLogin,
  pauseQrPolling,
  resumeQrPolling,
  cleanupQrTimers
} = useLoginQrFlows({
  agreePolicy,
  statusMsg,
  isPortalMode,
  isChaoxingMode,
  t,
  tr,
  isPortalPendingError,
  pushDebug,
  pushDebugList,
  onConfirmPortalQr: async (uuid) => {
    const userInfo = await runExclusiveLogin(
      () =>
        invoke('portal_qr_confirm_login', {
          uuid,
          service: 'https://e.hbut.edu.cn/login#/'
        }),
      { method: LOGIN_METHOD_PORTAL_QR }
    )
    const role = normalizeLoginRole(userInfo?.role)
    const sid = normalizePortalAccountId(userInfo?.student_id, role)
    if (!sid) {
      throw new Error(t('login.qr.noStudentId'))
    }
    username.value = sid
    authStore.establishSession({ studentId: sid, role })
    saveRememberedUsername(sid, role)
    loginRole.value = writeLoginRole(role)
    writeLoginFormAccount(role, sid)
    applyLoginMethodStorage('portal_qr_temp')
    localStorage.removeItem('hbu_manual_logout')
    localStorage.removeItem(LOGOUT_REASON_KEY)
    markLoginOnline()
    // #928：不再等待成绩同步；#932：走应用级通道，避免登录期间切走时结果丢失
    publishPortalLoginSucceeded({ studentId: sid, method: LOGIN_METHOD_PORTAL_QR })
  },
  onConfirmChaoxingQr: async (uuid, enc) => {
    try {
      const payload = await withTimeout(
        runExclusiveLogin(
          () =>
            invoke('chaoxing_qr_confirm_login', {
              uuid,
              enc,
              accountHint: chaoxingAccount.value || undefined,
              account_hint: chaoxingAccount.value || undefined
            }),
          { method: LOGIN_METHOD_CHAOXING_QR }
        ),
        LOGIN_SUBMIT_TIMEOUT_MS,
        t('login.error.submitTimeout')
      )
      await handleChaoxingLoginSuccess(payload, LOGIN_METHOD_CHAOXING_QR)
    } catch (e) {
      if ((e?.message || String(e || '')) === t('login.error.submitTimeout')) {
        releaseTimedOutLoginGate(LOGIN_SUBMIT_TIMEOUT_MS - 1000)
      }
      resetLoginGateIfStale()
      throw e
    }
  }
})

const switchMode = (mode) => {
  if (!isKnownMode(mode) || activeMode.value === mode) return
  // 教师端不提供学习通入口，防止绕过 UI 直接切过去
  if (isTeacherRole.value && mode !== 'portal') return
  activeMode.value = mode
  statusMsg.value = ''
  clearDebugLogs()
  if (mode !== 'portal') {
    portalQrVisible.value = false
    resetQrState()
  }
  if (mode !== 'chaoxing') {
    chaoxingQrVisible.value = false
    resetCxQrState()
  }
}

const handleKeyPress = (event) => {
  if (event.key !== 'Enter' || loading.value) return
  if (isPortalMode.value) {
    handlePasswordLogin()
    return
  }
  if (isChaoxingMode.value) {
    handleChaoxingPasswordLogin()
  }
}

watch(
  () => props.loginMode,
  (mode) => {
    if (isTeacherRole.value) return
    const nextMode = normalizeModeKey(mode)
    if (isKnownMode(nextMode) && nextMode !== activeMode.value) {
      activeMode.value = nextMode
    }
  }
)

watch(activeMode, (mode) => {
  localStorage.setItem(LOGIN_MODE_PREF_KEY, mode)
  emit('switchMode', mode)
})

let credentialsHydration = 0

const hydrateRememberedCredentials = async (role = loginRole.value) => {
  const hydration = ++credentialsHydration
  const requests = []
  const savedUsername = readLoginFormAccount(role)
  const savedRemember = localStorage.getItem('hbu_remember')
  if (savedRemember !== 'false' && savedUsername) {
    if (username.value !== savedUsername) password.value = ''
    username.value = savedUsername
    rememberMe.value = true
    const previousPassword = password.value
    requests.push(loadPortalRememberedPassword(savedUsername).then((saved) => {
      if (hydration === credentialsHydration && role === loginRole.value &&
          username.value === savedUsername && password.value === previousPassword) password.value = saved
    }))
  } else {
    // 该身份没有保存过账号：必须清空，否则会残留上一个身份的账号密码
    username.value = ''
    password.value = ''
  }

  const savedCxRemember = localStorage.getItem(CHAOXING_REMEMBER_KEY)
  const savedCxAccount = localStorage.getItem(CHAOXING_ACCOUNT_KEY)
  if (savedCxRemember !== 'false' && savedCxAccount) {
    if (chaoxingAccount.value !== savedCxAccount) chaoxingPassword.value = ''
    chaoxingAccount.value = savedCxAccount
    rememberMe.value = true
    const previousPassword = chaoxingPassword.value
    requests.push(loadChaoxingRememberedPassword(savedCxAccount).then((saved) => {
      if (hydration === credentialsHydration && chaoxingAccount.value === savedCxAccount &&
          chaoxingPassword.value === previousPassword) chaoxingPassword.value = saved
    }))
  }
  await Promise.all(requests)
}

onMounted(async () => {
  const savedMode = normalizeModeKey(localStorage.getItem(LOGIN_MODE_PREF_KEY))
  if (isKnownMode(savedMode) && savedMode !== activeMode.value) {
    activeMode.value = savedMode
  }

  const reason = String(localStorage.getItem(LOGOUT_REASON_KEY) || '').trim()
  if (reason === TEMP_SESSION_EXPIRED_REASON) {
    statusMsg.value = t('login.status.tempSessionExpired')
    localStorage.removeItem(LOGOUT_REASON_KEY)
  }

  await hydrateRememberedCredentials()
  refreshLoginCooldown()

  void ensureOcrEndpointReady().catch((e) => {
    console.warn('[Login] OCR 初始化失败（后台重试）:', e)
  })
  window.addEventListener('hbu-ocr-config-updated', handleOcrConfigUpdated)
  // #932：登录仍在进行中（登录期间切走再切回）时恢复「登录中」并按结果落地
  void resumeInFlightLogin()
})

const appIconSmUrl = `${import.meta.env.BASE_URL}splash/app_icon_sm.webp`

onActivated(() => {
  window.removeEventListener('hbu-ocr-config-updated', handleOcrConfigUpdated)
  window.addEventListener('hbu-ocr-config-updated', handleOcrConfigUpdated)
  refreshLoginCooldown()
  resumeQrPolling()
})

onDeactivated(() => {
  if (cooldownTimer !== null) {
    window.clearTimeout(cooldownTimer)
    cooldownTimer = null
  }
  pauseQrPolling()
  window.removeEventListener('hbu-ocr-config-updated', handleOcrConfigUpdated)
})

onBeforeUnmount(() => {
  credentialsHydration += 1
  if (cooldownTimer !== null) {
    window.clearTimeout(cooldownTimer)
    cooldownTimer = null
  }
  cleanupQrTimers()
  window.removeEventListener('hbu-ocr-config-updated', handleOcrConfigUpdated)
})
</script>

<template>
  <div class="login-container">
    <div class="logo">
      <img class="logo-img" :src="appIconSmUrl" alt="Mini-HBUT" />
    </div>
    <h2>{{ t('login.title') }}</h2>
    <p class="subtitle">{{ t('login.subtitle') }}</p>

    <div class="entry-switch role-switch" role="tablist" :aria-label="t('login.role.switchAria')">
      <span class="entry-slider" :class="{ 'is-teacher': isTeacherRole }"></span>
      <button
        v-for="roleOption in IDENTITY_ROLES"
        :key="roleOption.key"
        class="entry-btn"
        :class="{ active: loginRole === roleOption.key }"
        @click="switchRole(roleOption.key)"
      >
        {{ t(roleOption.labelKey) }}
      </button>
    </div>
    <div v-if="!isTeacherRole" class="entry-switch" role="tablist" :aria-label="t('login.entry.switchAria')">
      <span class="entry-slider" :class="{ 'is-chaoxing': isChaoxingMode }"></span>
      <button
        class="entry-btn"
        :class="{ active: isPortalMode }"
        @click="switchMode('portal')"
      >
        {{ t('login.mode.portal') }}
      </button>
      <button
        class="entry-btn"
        :class="{ active: isChaoxingMode }"
        @click="switchMode('chaoxing')"
      >
        {{ t('login.mode.chaoxing') }}
      </button>
    </div>
    <p class="mode-capsule">{{ isTeacherRole ? t('login.role.teacherCapsule') : currentModeMeta.title }}</p>

    <div v-if="loading" class="progress-container">
      <div class="loading-spinner">
        <div class="spinner"></div>
      </div>
      <p class="status-msg">{{ statusMsg }}</p>
    </div>

    <div v-else class="form-container">
      <template v-if="isPortalMode">
        <div class="input-group">
          <label>{{ isTeacherRole ? t('login.label.teacherId') : t('login.label.studentId') }}</label>
          <input
            v-model="username"
            type="text"
            :placeholder="isTeacherRole ? t('login.placeholder.teacherId') : t('login.placeholder.studentId')"
            maxlength="10"
            @keypress="handleKeyPress"
          />
        </div>

        <div class="input-group">
          <label>{{ t('login.label.password') }}</label>
          <input
            v-model="password"
            type="password"
            :placeholder="t('login.placeholder.password')"
            @keypress="handleKeyPress"
          />
        </div>

        <div class="checkbox-group">
          <label class="checkbox-label">
            <input type="checkbox" v-model="rememberMe" class="real-checkbox" />
            <span class="custom-checkbox"></span>
            {{ t('login.rememberPassword') }}
          </label>
        </div>

        <button
          class="login-btn"
          :disabled="!canSubmitPasswordLogin"
          @click="handlePasswordLogin"
        >
          {{ t('login.btn.signIn') }}
        </button>

        <div class="action-pills">
          <a
            class="action-pill action-pill-link"
            href="https://auth.hbut.edu.cn/retrieve-password/retrievePassword/index.html?service=https%3A%2F%2Fe.hbut.edu.cn%2Flogin%23%2F#/"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('login.btn.forgotPassword') }}
          </a>
          <button class="action-pill action-pill-btn" @click="openPortalQrPanel()">
            {{ t('login.btn.qrSignIn') }}
          </button>
        </div>

        <transition name="fade-slide">
          <div v-if="portalQrVisible" class="qr-panel">
            <div class="qr-panel-head">
              <span class="qr-panel-title">{{ t('login.qr.panelTitle') }}</span>
              <button class="qr-close-btn" type="button" @click="closePortalQrPanel">{{ t('login.qr.collapse') }}</button>
            </div>
            <div class="qr-image-box">
              <img v-if="qrImageBase64" :src="qrImageBase64" :alt="t('login.qr.imageAlt')" class="qr-image" />
              <div v-else class="qr-placeholder">
                {{ qrState === 'error' ? (qrStateMessage || t('login.qr.loadFailed')) : t('login.qr.generating') }}
              </div>
            </div>
            <p class="qr-status">{{ qrStateMessage || t('login.qr.defaultHint') }}</p>
            <p v-if="qrRemainingSeconds > 0" class="qr-countdown">{{ tr('login.qr.remaining', { n: qrRemainingSeconds }) }}</p>
            <button class="login-btn" :disabled="qrSubmitting" @click="openPortalQrPanel(true)">
              {{ qrImageBase64 ? t('login.qr.refresh') : t('login.qr.generate') }}
            </button>
          </div>
        </transition>

        <div class="mode-info">
          <span class="info-text">{{ t('login.ocr.configPrefix') }}{{ ocrConfigMode }}</span>
        </div>
      </template>

      <template v-else-if="isChaoxingMode">
        <div class="input-group">
          <label>{{ t('login.label.cxAccount') }}</label>
          <input
            v-model="chaoxingAccount"
            type="text"
            :placeholder="t('login.placeholder.cxAccount')"
            maxlength="40"
            @keypress="handleKeyPress"
          />
        </div>

        <div class="input-group">
          <label>{{ t('login.label.cxPassword') }}</label>
          <input
            v-model="chaoxingPassword"
            type="password"
            :placeholder="t('login.placeholder.password')"
            maxlength="40"
            @keypress="handleKeyPress"
          />
        </div>

        <div class="checkbox-group">
          <label class="checkbox-label">
            <input type="checkbox" v-model="rememberMe" class="real-checkbox" />
            <span class="custom-checkbox"></span>
            {{ t('login.rememberPassword') }}
          </label>
        </div>

        <button
          class="login-btn"
          :disabled="!canSubmitChaoxingPasswordLogin"
          @click="handleChaoxingPasswordLogin"
        >
          {{ t('login.btn.signIn') }}
        </button>

        <div class="action-pills">
          <a
            class="action-pill action-pill-link"
            :href="CHAOXING_FORGET_PWD_URL"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('login.btn.forgotPassword') }}
          </a>
          <button class="action-pill action-pill-btn" @click="openChaoxingQrPanel()">
            {{ t('login.btn.qrSignIn') }}
          </button>
          <span class="action-pill action-pill-note">{{ t('login.cx.limitedBadge') }}</span>
        </div>

        <transition name="fade-slide">
          <div v-if="chaoxingQrVisible" class="qr-panel">
            <div class="qr-panel-head">
              <span class="qr-panel-title">{{ t('login.cx.qr.panelTitle') }}</span>
              <button class="qr-close-btn" type="button" @click="closeChaoxingQrPanel">{{ t('login.qr.collapse') }}</button>
            </div>
            <div class="qr-image-box">
              <img v-if="cxQrImageBase64" :src="cxQrImageBase64" :alt="t('login.cx.qr.imageAlt')" class="qr-image" />
              <div v-else class="qr-placeholder">
                {{ cxQrState === 'error' ? (cxQrStateMessage || t('login.cx.qr.loadFailed')) : t('login.cx.qr.generating') }}
              </div>
            </div>
            <p class="qr-status">{{ cxQrStateMessage || t('login.cx.qr.defaultHint') }}</p>
            <p v-if="cxQrRemainingSeconds > 0" class="qr-countdown">{{ tr('login.qr.remaining', { n: cxQrRemainingSeconds }) }}</p>
            <button class="login-btn" :disabled="cxQrSubmitting" @click="openChaoxingQrPanel(true)">
              {{ cxQrImageBase64 ? t('login.cx.qr.refresh') : t('login.cx.qr.generate') }}
            </button>
          </div>
        </transition>

        <div class="mode-info mode-info-warn">
          <span class="info-text">{{ t('login.cx.restrictedNote') }}</span>
        </div>
      </template>

      <div class="checkbox-group agreement">
        <label class="checkbox-label checkbox-label--agreement">
          <input type="checkbox" v-model="agreePolicy" class="real-checkbox" />
          <span class="custom-checkbox"></span>
          <span class="agreement-text">{{ t('login.agreement.prefix') }}</span>
          <button type="button" class="link-btn" @click="emit('showLegal', 'disclaimer')">{{ t('login.agreement.disclaimer') }}</button>
          <span class="agreement-text">{{ t('login.agreement.and') }}</span>
          <button type="button" class="link-btn" @click="emit('showLegal', 'privacy')">{{ t('login.agreement.privacy') }}</button>
        </label>
      </div>

      <p class="non-official-disclaimer">{{ NON_OFFICIAL_DISCLAIMER_ZH }}</p>
      <p class="non-official-disclaimer non-official-disclaimer--en">{{ NON_OFFICIAL_DISCLAIMER_EN }}</p>

      <p
        v-if="statusMsg"
        class="status-msg"
        :class="{ error: statusMsg.includes('⚠️') || statusMsg.includes('❌') }"
      >
        {{ statusMsg }}
      </p>
    </div>
  </div>
</template>

<style src="../styles/views/LoginV3.scoped.css" scoped></style>
