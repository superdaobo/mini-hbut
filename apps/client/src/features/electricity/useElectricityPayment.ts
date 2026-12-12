import { computed, onScopeDispose, ref, watch } from 'vue'
import { captureAcademicSession } from '../academic/academicSession'
import { t } from '../../utils/app_i18n'
import { openExternal } from '../../utils/external_link'
import { prepareOneCodeAppOpen } from '../../utils/one_code_open.js'
import { qrToDataURL } from '../../utils/qrcode.js'
import { isTestAccountSession, isTestAccountStudentId } from '../../utils/test_account.js'
import { showToast } from '../../utils/toast'

export function useElectricityPayment(account: () => string, room: () => string[]) {
  const payLoading = ref(false)
  const payQr = ref('')
  const showPayQr = computed(() => !!payQr.value)
  const unavailable = () => !account() || isTestAccountStudentId(account()) || isTestAccountSession()
  const payDisabled = computed(() => unavailable() || payLoading.value)
  let generation = 0
  function cancel() {
    generation++
    payLoading.value = false
    payQr.value = ''
  }
  watch([account, room], cancel, { flush: 'sync' })
  onScopeDispose(cancel)

  async function prepare(mode: 'browser' | 'qr') {
    if (unavailable() || payLoading.value) return
    const session = captureAcademicSession(account())
    if (!session.current()) return
    const request = ++generation
    const current = () => generation === request && session.current() && !unavailable()
    payLoading.value = true
    payQr.value = ''
    const failure = mode === 'browser' ? 'electricity.pay.openFailed' : 'electricity.pay.qrFailed'
    try {
      // The browser consumes its ticket. A QR must use a separate, freshly issued link.
      const { openUrl } = await prepareOneCodeAppOpen({ appCode: 'electric', appName: t('electricity.oneCode.appName') })
      if (!current()) return
      if (!openUrl) throw new Error(t(failure))
      if (mode === 'browser') {
        await openExternal(openUrl)
      } else {
        const image = await qrToDataURL(openUrl, { width: 180 })
        if (current()) payQr.value = image
      }
    } catch {
      if (current()) showToast(t(failure))
    } finally {
      if (request === generation) payLoading.value = false
    }
  }
  return {
    payLoading, payDisabled, showPayQr, payQr,
    openElectricityPay: () => prepare('browser'),
    togglePayQr: () => showPayQr.value ? cancel() : prepare('qr')
  }
}
