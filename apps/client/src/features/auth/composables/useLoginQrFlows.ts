/**
 * 登录页双扫码状态机（门户扫码 + 学习通扫码）。
 * 从 LoginV3.vue 抽离，负责二维码生成、倒计时、轮询、取消/重置与确认提交协调，
 * 具体登录成功后的会话落盘仍由调用方通过回调注入，保持职责边界清晰。
 */
import { onBeforeUnmount, ref, type ComputedRef, type Ref } from 'vue'
import { invokeNative as invoke, isNativeHostRuntime } from '../../../platform/native'
import { friendlyLoginError } from '../../../utils/login_errors.js'

export const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(timeoutMessage))
    }, timeoutMs)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export const normalizeInvokePayload = (raw: unknown): Record<string, any> => {
  if (raw && typeof raw === 'object') return raw as Record<string, any>
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return {}
    try {
      return JSON.parse(text)
    } catch {
      return { raw: text }
    }
  }
  return {}
}

export const pickText = (payload: Record<string, any> | null | undefined, keys: string[]): string => {
  if (!payload || typeof payload !== 'object') return ''
  const containers = [payload, payload.data, payload.result].filter(Boolean)
  for (const container of containers) {
    for (const key of keys) {
      const value = container?.[key]
      if (value === 0) return '0'
      if (value === false) return 'false'
      if (value === null || value === undefined) continue
      const text = String(value).trim()
      if (text) return text
    }
  }
  return ''
}

export const normalizeQrImageSource = (raw: unknown): string => {
  const value = String(raw || '').trim()
  if (!value) return ''
  if (value.startsWith('data:image/')) return value
  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('/')) return value
  return `data:image/png;base64,${value}`
}

export interface LoginQrFlowsOptions {
  agreePolicy: Ref<boolean>
  statusMsg: Ref<string>
  isPortalMode: ComputedRef<boolean>
  isChaoxingMode: ComputedRef<boolean>
  t: (key: string) => string
  tr: (key: string, params?: Record<string, unknown>) => string
  isPortalPendingError: (err: unknown) => boolean
  pushDebug: (msg: string) => void
  pushDebugList: (list: unknown) => void
  onConfirmPortalQr: (uuid: string) => Promise<void>
  onConfirmChaoxingQr: (uuid: string, enc: string) => Promise<void>
}

export function useLoginQrFlows(options: LoginQrFlowsOptions) {
  const {
    agreePolicy,
    statusMsg,
    isPortalMode,
    isChaoxingMode,
    t,
    tr,
    isPortalPendingError,
    pushDebug,
    pushDebugList,
    onConfirmPortalQr,
    onConfirmChaoxingQr
  } = options

  const portalQrVisible = ref(false)
  const chaoxingQrVisible = ref(false)

  const qrUuid = ref('')
  const qrImageBase64 = ref('')
  const qrState = ref('idle')
  const qrStateMessage = ref('')
  const qrSubmitting = ref(false)
  const qrExpiresAt = ref(0)
  const qrRemainingSeconds = ref(0)
  let qrTimer: ReturnType<typeof setTimeout> | null = null
  let qrPollingBusy = false
  let portalQrInitSeq = 0

  const cxQrUuid = ref('')
  const cxQrEnc = ref('')
  const cxQrImageBase64 = ref('')
  const cxQrState = ref('idle')
  const cxQrStateMessage = ref('')
  const cxQrSubmitting = ref(false)
  const cxQrExpiresAt = ref(0)
  const cxQrRemainingSeconds = ref(0)
  const cxQrContext = ref<Record<string, any> | null>(null)
  let cxQrTimer: ReturnType<typeof setTimeout> | null = null
  let cxQrPollingBusy = false
  let chaoxingQrInitSeq = 0
  let disposed = false
  let paused = false

  const clearQrTimer = () => {
    if (qrTimer) {
      clearTimeout(qrTimer)
      qrTimer = null
    }
  }

  const clearCxQrTimer = () => {
    if (cxQrTimer) {
      clearTimeout(cxQrTimer)
      cxQrTimer = null
    }
  }

  const resetQrState = () => {
    clearQrTimer()
    portalQrInitSeq += 1
    qrUuid.value = ''
    qrImageBase64.value = ''
    qrState.value = 'idle'
    qrStateMessage.value = ''
    qrExpiresAt.value = 0
    qrRemainingSeconds.value = 0
    qrSubmitting.value = false
    qrPollingBusy = false
  }

  const resetCxQrState = () => {
    clearCxQrTimer()
    chaoxingQrInitSeq += 1
    cxQrUuid.value = ''
    cxQrEnc.value = ''
    cxQrImageBase64.value = ''
    cxQrState.value = 'idle'
    cxQrStateMessage.value = ''
    cxQrExpiresAt.value = 0
    cxQrRemainingSeconds.value = 0
    cxQrSubmitting.value = false
    cxQrContext.value = null
    cxQrPollingBusy = false
  }

  const updateQrCountdown = () => {
    if (!qrExpiresAt.value) {
      qrRemainingSeconds.value = 0
      return
    }
    const remain = Math.max(0, Math.ceil((qrExpiresAt.value - Date.now()) / 1000))
    qrRemainingSeconds.value = remain
    if (remain === 0 && qrState.value !== 'success') {
      qrState.value = 'expired'
      qrStateMessage.value = t('login.qr.expired')
      clearQrTimer()
    }
  }

  const updateCxQrCountdown = () => {
    if (!cxQrExpiresAt.value) {
      cxQrRemainingSeconds.value = 0
      return
    }
    const remain = Math.max(0, Math.ceil((cxQrExpiresAt.value - Date.now()) / 1000))
    cxQrRemainingSeconds.value = remain
    if (remain === 0 && cxQrState.value !== 'success') {
      cxQrState.value = 'expired'
      cxQrStateMessage.value = t('login.cx.qr.expired')
      clearCxQrTimer()
    }
  }

  const scheduleQrPoll = () => {
    clearQrTimer()
    qrTimer = setTimeout(() => {
      pollPortalQrStatus().catch((e) => {
        console.warn('[QR] 轮询状态失败:', e)
      })
    }, 1000)
  }

  const scheduleCxQrPoll = () => {
    clearCxQrTimer()
    cxQrTimer = setTimeout(() => {
      pollChaoxingQrStatus().catch((e: any) => {
        pushDebug(`学习通二维码轮询异常: ${e?.message || e}`)
      })
    }, 1200)
  }

  const confirmPortalQrLogin = async ({ allowPending = false } = {}) => {
    if (disposed || !qrUuid.value || qrSubmitting.value) return false
    qrSubmitting.value = true
    clearQrTimer()

    try {
      await onConfirmPortalQr(qrUuid.value)
      if (disposed) return true
      qrState.value = 'success'
      qrStateMessage.value = t('login.qr.successSyncing')
      return true
    } catch (e) {
      if (disposed) return false
      if (allowPending && isPortalPendingError(e)) {
        qrState.value = 'scanned'
        qrStateMessage.value = t('login.qr.scannedConfirmOnPhone')
        return false
      }
      qrState.value = 'error'
      // #984：扫码登录失败也必须走可读化映射
      qrStateMessage.value = tr('login.qr.signInFailed', { err: friendlyLoginError(e) })
      return false
    } finally {
      qrSubmitting.value = false
    }
  }

  const pollPortalQrStatus = async () => {
    if (disposed || paused || !qrUuid.value || !isPortalMode.value || !portalQrVisible.value) return
    if (qrSubmitting.value || qrPollingBusy) return
    const seq = portalQrInitSeq
    const uuid = qrUuid.value
    const isCurrent = () =>
      !disposed &&
      !paused &&
      seq === portalQrInitSeq &&
      uuid === qrUuid.value &&
      isPortalMode.value &&
      portalQrVisible.value

    updateQrCountdown()
    if (qrState.value === 'expired') return

    qrPollingBusy = true
    try {
      const payload = (await invoke('portal_qr_check_status', { uuid })) as any
      if (!isCurrent()) return
      const code = String(payload?.status_code || '').trim()

      if (code === '1') {
        qrState.value = 'confirming'
        qrStateMessage.value = t('login.qr.confirming')
        await confirmPortalQrLogin()
        return
      }
      if (code === '2') {
        qrState.value = 'scanned'
        qrStateMessage.value = t('login.qr.scanned')
        const submitted = await confirmPortalQrLogin({ allowPending: true })
        if (submitted || !isCurrent()) return
      } else if (code === '3') {
        qrState.value = 'expired'
        qrStateMessage.value = t('login.qr.expired')
        clearQrTimer()
        return
      } else {
        qrState.value = 'waiting'
        qrStateMessage.value = t('login.qr.waiting')
      }
    } catch (e) {
      if (!isCurrent()) return
      qrState.value = 'error'
      // #984：登录链路任何环节失败都要展示可读中文，不能把 Rust / reqwest 原文直接抛给用户
      qrStateMessage.value = tr('login.qr.statusFailed', { err: friendlyLoginError(e) })
    } finally {
      if (seq === portalQrInitSeq) qrPollingBusy = false
    }

    if (!isCurrent()) return
    updateQrCountdown()
    if (qrState.value !== 'expired' && qrState.value !== 'success') {
      scheduleQrPoll()
    }
  }

  const initPortalQrLogin = async () => {
    if (disposed || qrSubmitting.value || qrState.value === 'loading') return
    if (!agreePolicy.value) {
      statusMsg.value = t('login.error.agreePolicy')
      return
    }
    if (!isNativeHostRuntime()) {
      statusMsg.value = t('login.qr.notSupported')
      return
    }

    paused = false
    portalQrVisible.value = true
    statusMsg.value = ''
    qrSubmitting.value = false
    qrState.value = 'loading'
    qrStateMessage.value = t('login.qr.generating')
    clearQrTimer()
    const currentSeq = ++portalQrInitSeq
    qrPollingBusy = false
    qrUuid.value = ''

    try {
      const rawPayload = await withTimeout(
        invoke('portal_qr_init_login', {
          service: 'https://e.hbut.edu.cn/login#/'
        }),
        20000,
        t('login.qr.initTimeout')
      )
      if (disposed || paused || currentSeq !== portalQrInitSeq) return
      const payload = normalizeInvokePayload(rawPayload)
      const uuid = pickText(payload, ['uuid', 'qr_uuid'])
      const qrImg = normalizeQrImageSource(
        pickText(payload, [
          'qr_image_base64',
          'qrImageBase64',
          'qr_image',
          'qrImage',
          'image_base64',
          'imageBase64',
          'image'
        ])
      )

      if (!uuid || !qrImg) {
        throw new Error(t('login.qr.dataIncomplete'))
      }

      qrUuid.value = uuid
      qrImageBase64.value = qrImg
      qrExpiresAt.value = Date.now() + 180 * 1000
      qrState.value = 'waiting'
      qrStateMessage.value = t('login.qr.defaultHint')
      updateQrCountdown()
      scheduleQrPoll()
    } catch (e) {
      if (disposed || paused || currentSeq !== portalQrInitSeq) return
      qrState.value = 'error'
      qrStateMessage.value = tr('login.qr.generateFailed', { err: friendlyLoginError(e) })
    }
  }

  const openPortalQrPanel = async (refresh = false) => {
    if (disposed) return
    if (refresh || !qrImageBase64.value || qrState.value === 'expired') {
      await initPortalQrLogin()
      return
    }
    portalQrVisible.value = true
    updateQrCountdown()
    if (!paused && qrState.value !== 'expired' && qrState.value !== 'success') {
      scheduleQrPoll()
    }
  }

  const closePortalQrPanel = () => {
    portalQrVisible.value = false
    resetQrState()
  }

  const confirmChaoxingQrLogin = async () => {
    if (disposed || !cxQrUuid.value || !cxQrEnc.value || cxQrSubmitting.value) return
    cxQrSubmitting.value = true
    clearCxQrTimer()

    try {
      await onConfirmChaoxingQr(cxQrUuid.value, cxQrEnc.value)
      if (disposed) return
      cxQrState.value = 'success'
      cxQrStateMessage.value = t('login.cx.qr.successSyncing')
    } catch (e: any) {
      if (disposed) return
      cxQrState.value = 'error'
      cxQrStateMessage.value = tr('login.cx.qr.signInFailed', { err: friendlyLoginError(e) })
      pushDebug(`学习通扫码登录失败: ${e?.message || e}`)
    } finally {
      cxQrSubmitting.value = false
    }
  }

  const pollChaoxingQrStatus = async () => {
    if (disposed || paused || !cxQrUuid.value || !cxQrEnc.value || !isChaoxingMode.value || !chaoxingQrVisible.value) return
    if (cxQrSubmitting.value || cxQrPollingBusy) return
    const seq = chaoxingQrInitSeq
    const uuid = cxQrUuid.value
    const enc = cxQrEnc.value
    const isCurrent = () =>
      !disposed &&
      !paused &&
      seq === chaoxingQrInitSeq &&
      uuid === cxQrUuid.value &&
      enc === cxQrEnc.value &&
      isChaoxingMode.value &&
      chaoxingQrVisible.value

    updateCxQrCountdown()
    if (cxQrState.value === 'expired') return

    cxQrPollingBusy = true
    try {
      const payload = (await invoke('chaoxing_qr_check_status', {
        uuid,
        enc,
        forbidotherlogin: String(cxQrContext.value?.forbidotherlogin || '0'),
        doubleFactorLogin: String(cxQrContext.value?.double_factor_login || '0'),
        double_factor_login: String(cxQrContext.value?.double_factor_login || '0')
      })) as any
      if (!isCurrent()) return
      pushDebugList(payload?.debug)
      const typeCode = String(payload?.type_code || '').trim()
      if (payload?.should_finish_login) {
        cxQrState.value = 'confirming'
        cxQrStateMessage.value = t('login.cx.qr.confirming')
        await confirmChaoxingQrLogin()
        return
      }
      if (typeCode === '4') {
        cxQrState.value = 'scanned'
        cxQrStateMessage.value = payload?.nickname
          ? tr('login.cx.qr.scannedWithNickname', { nickname: payload.nickname })
          : t('login.cx.qr.scanned')
      } else if (typeCode === '6') {
        cxQrState.value = 'expired'
        cxQrStateMessage.value = t('login.cx.qr.cancelled')
        clearCxQrTimer()
        return
      } else if (typeCode === '7') {
        cxQrState.value = 'expired'
        cxQrStateMessage.value = payload?.message || t('login.cx.qr.abnormal')
        clearCxQrTimer()
        return
      } else {
        cxQrState.value = 'waiting'
        cxQrStateMessage.value = payload?.message || t('login.cx.qr.defaultHint')
      }
    } catch (e: any) {
      if (!isCurrent()) return
      cxQrState.value = 'error'
      cxQrStateMessage.value = tr('login.cx.qr.statusFailed', { err: friendlyLoginError(e) })
      pushDebug(`学习通二维码状态失败: ${e?.message || e}`)
    } finally {
      if (seq === chaoxingQrInitSeq) cxQrPollingBusy = false
    }

    if (!isCurrent()) return
    updateCxQrCountdown()
    if (cxQrState.value !== 'expired' && cxQrState.value !== 'success') {
      scheduleCxQrPoll()
    }
  }

  const initChaoxingQrLogin = async (preferRefresh = false) => {
    if (disposed || cxQrSubmitting.value || cxQrState.value === 'loading') return
    if (!agreePolicy.value) {
      statusMsg.value = t('login.error.agreePolicy')
      return
    }
    if (!isNativeHostRuntime()) {
      statusMsg.value = t('login.cx.qr.notSupported')
      return
    }

    paused = false
    chaoxingQrVisible.value = true
    statusMsg.value = ''
    cxQrSubmitting.value = false
    cxQrState.value = 'loading'
    cxQrStateMessage.value = t('login.cx.qr.generating')
    clearCxQrTimer()
    const currentSeq = ++chaoxingQrInitSeq
    cxQrPollingBusy = false

    try {
      const command = preferRefresh && cxQrUuid.value ? 'chaoxing_qr_refresh_login' : 'chaoxing_qr_init_login'
      const rawPayload = await withTimeout(invoke(command), 20000, t('login.cx.qr.initTimeout'))
      if (disposed || paused || currentSeq !== chaoxingQrInitSeq) return
      const payload = normalizeInvokePayload(rawPayload)
      const uuid = pickText(payload, ['uuid', 'qr_uuid'])
      const enc = pickText(payload, ['enc', 'encrypt'])
      const qrImg = normalizeQrImageSource(
        pickText(payload, [
          'qr_image_base64',
          'qrImageBase64',
          'qr_image',
          'qrImage',
          'image_base64',
          'imageBase64',
          'image'
        ])
      )
      if (!uuid || !enc || !qrImg) {
        throw new Error(t('login.cx.qr.dataIncomplete'))
      }

      cxQrUuid.value = uuid
      cxQrEnc.value = enc
      cxQrImageBase64.value = qrImg
      cxQrContext.value = payload?.context || null
      const ttl = Number(payload?.expires_in_seconds || 150)
      cxQrExpiresAt.value = Date.now() + Math.max(60, ttl) * 1000
      cxQrState.value = 'waiting'
      cxQrStateMessage.value = t('login.cx.qr.defaultHint')
      updateCxQrCountdown()
      scheduleCxQrPoll()
      pushDebugList(payload?.debug)
    } catch (e: any) {
      if (disposed || paused || currentSeq !== chaoxingQrInitSeq) return
      cxQrState.value = 'error'
      cxQrStateMessage.value = tr('login.cx.qr.generateFailed', { err: friendlyLoginError(e) })
      pushDebug(`学习通二维码生成失败: ${e?.message || e}`)
    }
  }

  const openChaoxingQrPanel = async (refresh = false) => {
    if (disposed) return
    if (refresh || !cxQrImageBase64.value || cxQrState.value === 'expired') {
      await initChaoxingQrLogin(refresh || !!cxQrImageBase64.value)
      return
    }
    chaoxingQrVisible.value = true
    updateCxQrCountdown()
    if (!paused && cxQrState.value !== 'expired' && cxQrState.value !== 'success') {
      scheduleCxQrPoll()
    }
  }

  const closeChaoxingQrPanel = () => {
    chaoxingQrVisible.value = false
    resetCxQrState()
  }

  // KeepAlive 停用时暂停轮询并作废在途状态检查，保留未过期的二维码画面以便切回恢复
  const pauseQrPolling = () => {
    paused = true
    clearQrTimer()
    clearCxQrTimer()
    portalQrInitSeq += 1
    chaoxingQrInitSeq += 1
    qrPollingBusy = false
    cxQrPollingBusy = false
    if (qrState.value === 'loading') {
      portalQrVisible.value = false
      qrState.value = 'idle'
      qrStateMessage.value = ''
    }
    if (cxQrState.value === 'loading') {
      chaoxingQrVisible.value = false
      cxQrState.value = 'idle'
      cxQrStateMessage.value = ''
    }
  }

  const resumeQrPolling = () => {
    if (disposed) return
    paused = false
    if (portalQrVisible.value && isPortalMode.value && qrUuid.value && qrState.value !== 'success') {
      updateQrCountdown()
      if (qrState.value !== 'expired') scheduleQrPoll()
    }
    if (chaoxingQrVisible.value && isChaoxingMode.value && cxQrUuid.value && cxQrEnc.value && cxQrState.value !== 'success') {
      updateCxQrCountdown()
      if (cxQrState.value !== 'expired') scheduleCxQrPoll()
    }
  }

  const cleanupQrTimers = () => {
    disposed = true
    paused = true
    portalQrVisible.value = false
    chaoxingQrVisible.value = false
    resetQrState()
    resetCxQrState()
  }

  onBeforeUnmount(cleanupQrTimers)

  return {
    portalQrVisible,
    chaoxingQrVisible,
    qrUuid,
    qrImageBase64,
    qrState,
    qrStateMessage,
    qrSubmitting,
    qrExpiresAt,
    qrRemainingSeconds,
    cxQrUuid,
    cxQrEnc,
    cxQrImageBase64,
    cxQrState,
    cxQrStateMessage,
    cxQrSubmitting,
    cxQrExpiresAt,
    cxQrRemainingSeconds,
    cxQrContext,
    clearQrTimer,
    clearCxQrTimer,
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
  }
}
