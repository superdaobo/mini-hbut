import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { LOW_METER_KWH, meterCacheKey, meterReading } from '../../domain/electricity'
import { createAcademicRequests } from '../academic/academicRequests'
import { fetchWithCache, isSessionInvalidError, type ApiPayload } from '../../utils/api'
import { useAppSettings } from '../../utils/app_settings'
import { t, tf } from '../../utils/app_i18n'
import axios from '../../utils/axios_adapter.js'
import { readStoredEntry } from '../../utils/local_cache_storage'
import { isTestAccountSession } from '../../utils/test_account.js'
import { writeElectricityToWidget } from '../../utils/widget_bridge'

export interface MeterTarget {
  area: string
  building: string
  layer: string
  room: string
}

interface Reading extends ApiPayload {
  balance?: unknown
  quantity?: unknown
  status?: unknown
}

export interface MeterResult {
  data: Reading
  timestamp: number
  offline: boolean
}

const API_BASE = import.meta.env.VITE_API_BASE || '/api'

function retryDelay(ms: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
    if (signal?.aborted) done()
  })
}

function validTime(timestamp: number) {
  return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Date.now() + 60_000
}

function publish(primary: MeterResult | null, ac: MeterResult | null, room: string) {
  if (isTestAccountSession() || !primary || primary.offline || !validTime(primary.timestamp)) return
  const quantity = meterReading(primary.data.quantity)
  if (quantity === null || quantity < 0) return
  const secondary = ac && !ac.offline && validTime(ac.timestamp) ? meterReading(ac.data.quantity) : null
  const acQuantity = secondary !== null && secondary >= 0 ? secondary : undefined
  const time = acQuantity !== undefined && ac ? Math.min(ac.timestamp, primary.timestamp) : primary.timestamp
  void writeElectricityToWidget({
    room, quantity, ...(acQuantity === undefined ? {} : { acQuantity }),
    isLow: quantity < LOW_METER_KWH || (acQuantity !== undefined && acQuantity < LOW_METER_KWH),
    updated_at: new Date(time).toISOString()
  }).catch(() => {})
}

export function useMeterBalances(
  account: () => string, targets: ComputedRef<MeterTarget[]>, roomLabel: () => string
) {
  const app = useAppSettings()
  const requests = createAcademicRequests<'balance'>(account)
  const primary = shallowRef<MeterResult | null>(null)
  const secondary = shallowRef<MeterResult | null>(null)
  const loading = ref(false)
  const acLoading = ref(false)
  const errorMsg = ref('')
  const offlineReading = computed(() =>
    [primary.value, secondary.value].find(item => item?.offline)
  )
  const syncTime = computed(() => {
    const entry = offlineReading.value
    if (!entry) return ''
    if (entry.data.sync_time) return String(entry.data.sync_time)
    return validTime(entry.timestamp) ? new Date(entry.timestamp).toISOString() : ''
  })

  watch([account, targets], () => {
    requests.cancel('balance')
    primary.value = secondary.value = null
    errorMsg.value = ''
    loading.value = acLoading.value = false
  }, { flush: 'sync' })
  onScopeDispose(requests.dispose)

  async function fetchBalance({ forceNetwork = false } = {}) {
    const [main, air] = targets.value
    if (!main) return
    const sid = account()
    const demo = isTestAccountSession()
    const request = requests.begin('balance')
    const active = () => request.current() && demo === isTestAccountSession()
    if (!active()) return
    const label = roomLabel()
    loading.value = true
    acLoading.value = !!air
    errorMsg.value = ''

    async function read(meter: MeterTarget, mainMeter: boolean): Promise<MeterResult | null> {
      const { area, building, layer, room } = meter
      const key = meterCacheKey(sid, area, building, layer, room)
      const payload = { area_id: area, building_id: building, layer_id: layer, room_id: room, student_id: sid }
      const fetcher = async (): Promise<Reading> => {
        const result = await axios.post(`${API_BASE}/v2/electricity/balance`, payload)
        const data = result.data as Reading
        if (data?.success && meterReading(data.quantity) === null && meterReading(data.balance) === null) {
          return { success: false, error: t('electricity.error.queryFailed') }
        }
        return data
      }
      let retries = 0
      while (active()) {
        try {
          const result = await fetchWithCache(key, fetcher, { forceRemote: forceNetwork, signal: request.signal })
          if (!active()) return null
          if (result.data?.success) {
            return { data: result.data, timestamp: result.timestamp, offline: !!(result.stale || result.data.offline) }
          }
          if (isSessionInvalidError({ message: result.data?.error || result.data?.message })) return null
          break
        } catch (error) {
          if (!active()) return null
          const err = error as { response?: { status?: number }; message?: string }
          const status = err?.response?.status
          if (isSessionInvalidError(error)) return null
          const retryable = status === 502 || status === 504 || err?.message?.includes('Network Error')
          if (!retryable || retries >= app.retry.electricity) break
          retries += 1
          if (mainMeter) errorMsg.value = tf('electricity.error.retrying', { n: retries, max: app.retry.electricity })
          await retryDelay(app.retryDelayMs, request.signal)
        }
      }
      const cached = active() && !demo ? readStoredEntry<Reading>(key) : null
      return cached?.data?.success ? { ...cached, offline: true } : null
    }

    const loadPrimary = read(main, true).then(result => {
      if (!active()) return
      primary.value = result
      errorMsg.value = result ? '' : t('electricity.error.queryFailed')
      loading.value = false
    })
    const loadSecondary = air ? read(air, false).then(result => {
      if (!active()) return
      secondary.value = result
      acLoading.value = false
    }) : undefined
    await Promise.all([loadPrimary, loadSecondary])
    if (active() && !demo) publish(primary.value, secondary.value, label)
  }

  return {
    fetchBalance, loading, acLoading, errorMsg, syncTime, primary, secondary,
    offline: computed(() => !!offlineReading.value),
    balanceData: computed(() => primary.value?.data ?? null),
    acBalanceData: computed(() => secondary.value?.data ?? null)
  }
}
