import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { meterCacheKey, meterText } from '../../domain/electricity'
import { invokeNative, isNativeHostRuntime } from '../../platform/native'
import { t } from '../../utils/app_i18n'
import { hasUsageCurve, type UsageStatsLike } from '../../utils/electricity_usage_ui'
import { isTestAccountSession } from '../../utils/test_account.js'
import { showToast } from '../../utils/toast'
import { createAcademicRequests } from '../academic/academicRequests'
import { rememberUsage, usageEstimate } from './meterHistory'
import type { MeterTarget, MeterResult } from './useMeterBalances'

type Meter = 'light' | 'ac'
type Trend = UsageStatsLike & {
  source?: string
  room_verify?: string
  requested_room_verify?: string
  alternate_meter?: boolean
  meter_verified?: boolean
  room_name?: string
  bound_updated?: boolean
  binding_unconfirmed?: boolean
  offline?: boolean
}

interface Slot {
  data: Trend | null
  loading: boolean
  at: number
  failed?: boolean
}

const empty = (): Slot => ({ data: null, loading: false, at: 0 })
const meterKey = (sid: string, target: MeterTarget) =>
  meterCacheKey(sid, target.area, target.building, target.layer, target.room)

export function useMeterTrends(
  account: () => string, targets: ComputedRef<MeterTarget[]>, roomLabel: (kind: Meter) => string,
  primary: Ref<MeterResult | null>, secondary: Ref<MeterResult | null>
) {
  const requests = createAcademicRequests<Meter>(account)
  const slots = { light: shallowRef(empty()), ac: shallowRef(empty()) }
  const activeMeter = ref<Meter>('light')
  const bindingUnconfirmed = ref(false)
  const slot = computed(() => slots[activeMeter.value].value)
  const reading = computed(() => (activeMeter.value === 'ac' ? secondary : primary).value)
  const usageLoading = computed(() => slot.value.loading)
  const usageStats = computed<Trend | null>(() => {
    const { data, failed } = slot.value
    // Both the balance and the trend use the selected meter. An unavailable
    // curve should not cause another account query or hide a valid balance.
    if (failed && !data && reading.value) {
      const { balance, quantity } = reading.value.data
      return {
        success: true, source: 'selected', balance: meterText(balance), quantity: meterText(quantity),
        offline: reading.value.offline
      }
    }
    return data
  })
  const usageError = computed(() => {
    if (!slot.value.failed) return ''
    if (slot.value.data) return t('electricity.usage.keptHistory')
    return targets.value.length ? t('electricity.usage.loadFailed') : t('electricity.usage.errorNoData')
  })

  const expiry = ref(0)
  const forecast = computed(() => {
    const item = reading.value
    const target = targets.value[activeMeter.value === 'ac' ? 1 : 0]
    if (!target || !item || item.offline || !slot.value.data || slot.value.failed || slot.value.loading) return null
    return usageEstimate(meterKey(account(), target), item.data.quantity, item.timestamp, Math.max(Date.now(), expiry.value))
  })
  watch(forecast, (value, _, cleanup) => {
    if (!value) return
    const timer = setTimeout(() => { expiry.value = value.until }, Math.max(1, value.until - Date.now()))
    cleanup(() => clearTimeout(timer))
  })

  async function loadUsageStats({ updateBinding = false, useRecent = false } = {}) {
    const demo = isTestAccountSession()
    if (!isNativeHostRuntime() && !demo) return
    const sid = account()
    const kind = activeMeter.value
    const target = targets.value[kind === 'ac' ? 1 : 0]
    const state = slots[kind]
    const age = Date.now() - state.value.at
    if (!updateBinding && state.value.loading) return
    if (useRecent && !state.value.failed && state.value.data && age >= 0 && age < 300_000) return
    const previous = state.value.data
    const request = requests.begin(kind)
    const current = () => request.current() && demo === isTestAccountSession()
    if (!current()) return
    const bind = updateBinding === true && kind === 'light' && !!target && !demo
    state.value = { ...empty(), data: previous, loading: true }
    let result: Trend | null = null
    try {
      result = await invokeNative<Trend>('electricity_usage_stats', {
        studentId: sid,
        roomPath: target ? [target.area, target.building, target.layer, target.room] : null,
        roomVerify: target?.room || null,
        roomLabel: roomLabel(kind) || null,
        updateBinding: bind,
        localSnapshot: !!target
      })
    } catch {
      // The view can still show the independently fetched balance.
    }
    if (!current()) return
    const at = Date.now()
    // A reply from the old bound room must never inherit the active meter's label.
    if (target && result && (result.source === 'bound' || result.alternate_meter ||
        (result.requested_room_verify || result.room_verify || target.room) !== target.room)) {
      result = null
    }
    const failed = !result || result.success === false
    if (target) rememberUsage(sid, meterKey(sid, target), target.room, failed ? null : result, at)
    const data = failed ? (hasUsageCurve(previous) ? previous : null) : result
    state.value = { data, loading: false, at, failed }
    if (bind) {
      bindingUnconfirmed.value = !result || !!result.binding_unconfirmed
      if (result?.bound_updated) showToast(t('electricity.binding.updated'), 'success')
    }
  }

  function switchMeter(kind: Meter) {
    if (kind === activeMeter.value || (kind === 'ac' && !targets.value[1])) return
    activeMeter.value = kind
    void loadUsageStats({ useRecent: true })
  }

  watch([account, targets], () => {
    requests.clear()
    slots.light.value = empty()
    slots.ac.value = empty()
    activeMeter.value = 'light'
    bindingUnconfirmed.value = false
  }, { flush: 'sync' })
  onScopeDispose(requests.dispose)

  return { usageStats, usageLoading, usageError, forecast, activeMeter, bindingUnconfirmed, switchMeter, loadUsageStats }
}
