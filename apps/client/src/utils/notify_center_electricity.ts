import { dormLayers, meterReading } from '../domain/electricity'
import axios from './axios_adapter.js'
import {
  APP_BOOT_ID,
  NotifySettingsFull,
  POWER_ALERT_THRESHOLD,
  getDormSelection,
  getRequestTimeoutMs,
  nowIso,
  powerStateKeyFor,
  readJSON,
  toApiUrl,
  toSafeText,
  writeJSON
} from './notify_center_util.js'
import { t, tf } from './app_i18n'

interface NoticeItem {
  title?: unknown
  body?: unknown
  targetView?: unknown
  eventKey?: unknown
  domain?: unknown
}

export interface ElectricityCheckResult extends Record<string, unknown> {
  success: boolean
  configured: boolean
  selectedPath: string[]
  quantity?: number | null
  balance?: number | null
  acQuantity?: number | null
  acBalance?: number | null
  isDual?: boolean
  status?: string
  isLow?: boolean
  sync_time?: string
  error?: string
}

export const checkElectricity = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[],
  launchCheck = false,
  isCurrent = () => true
): Promise<ElectricityCheckResult> => {
  const timeoutMs = getRequestTimeoutMs()
  const selectedPath = getDormSelection()
  if (selectedPath.length !== 4) {
    return {
      success: false,
      configured: false,
      selectedPath: [],
      error: t('notify.electricity.noRoomSelected')
    }
  }

  const sameRoom = () => isCurrent() && JSON.stringify(getDormSelection()) === JSON.stringify(selectedPath)
  const inactive = { success: false, configured: true, selectedPath, error: 'session-changed' }
  const [area_id, building_id, layer_id, room_id] = selectedPath
  const roomKey = selectedPath.join('-')
  const powerStateKey = powerStateKeyFor(studentId, roomKey)

  // 判断是否为双计费模式（照明+空调分开）
  const { lightLayerId, acLayerId } = dormLayers(layer_id)
  const isDual = !!(lightLayerId && acLayerId)
  if (!lightLayerId) {
    return { success: false, configured: false, selectedPath, error: t('notify.electricity.noRoomSelected') }
  }

  // 空调房间值从 localStorage 读取（ElectricityView 选择时已存储）
  let acRoomValue = isDual ? toSafeText(readJSON<string>('last_dorm_ac_room', '')) : null
  // 回退：如果未存储空调房间值，从 room_id 推导（替换 layer_id + 房间号前缀1）
  if (isDual && !acRoomValue && acLayerId) {
    const m = String(room_id).match(/^(.+?)--(\d+)-(\d+)$/)
    if (m) {
      acRoomValue = `${m[1]}--${acLayerId}-1${m[3]}`
    }
  }

  try {
    // 照明查询（非双计费时直接用原值）
    const lightRes = await axios.post(
      toApiUrl('/v2/electricity/balance'),
      {
        area_id,
        building_id,
        layer_id: lightLayerId,
        room_id,
        student_id: studentId
      },
      { timeout: timeoutMs }
    )
    if (!sameRoom()) return inactive
    const lightData = lightRes?.data as {
      success?: boolean
      offline?: boolean
      error?: unknown
      quantity?: unknown
      balance?: unknown
      status?: unknown
      sync_time?: unknown
    } | null
    if (!lightData?.success || lightData.offline) {
      return {
        success: false,
        configured: true,
        selectedPath,
        error: toSafeText(lightData?.error || t('notify.error.electricityLight'))
      }
    }

    const quantity = meterReading(lightData.quantity)
    const balance = meterReading(lightData.balance)

    // 空调查询（仅双计费时）
    let acQuantity: number | null = null
    let acBalance: number | null = null
    if (isDual && acLayerId && acRoomValue) {
      try {
        const acRes = await axios.post(
          toApiUrl('/v2/electricity/balance'),
          {
            area_id,
            building_id,
            layer_id: acLayerId,
            room_id: acRoomValue,
            student_id: studentId
          },
          { timeout: timeoutMs }
        )
        const acData = acRes?.data as { success?: boolean; offline?: boolean; quantity?: unknown; balance?: unknown } | null
        if (acData?.success && !acData.offline) {
          acQuantity = meterReading(acData.quantity)
          acBalance = meterReading(acData.balance)
        }
      } catch {
        // 空调查询失败不阻塞主流程
      }
    }

    if (!sameRoom()) return inactive
    if (quantity === null && acQuantity === null) {
      return { success: false, configured: true, selectedPath, error: t('notify.error.electricityCheck') }
    }
    const isLightLow = quantity !== null && quantity < POWER_ALERT_THRESHOLD
    const isAcLow = acQuantity !== null && acQuantity < POWER_ALERT_THRESHOLD
    const isLow = isLightLow || isAcLow
    const state = readJSON<Record<string, unknown>>(powerStateKey, {})

    // 低电提醒去重策略
    let shouldNotify = false
    if (settings.enablePowerNotice && isLow) {
      if (launchCheck) {
        shouldNotify = toSafeText(state?.last_launch_boot) !== APP_BOOT_ID
      } else {
        shouldNotify = !state?.was_low
      }
    }

    if (shouldNotify) {
      let bodyText
      if (isDual) {
        const parts: string[] = []
        if (isLightLow) parts.push(tf('notify.electricity.lightPart', { quantity: quantity !== null ? quantity.toFixed(2) : String(lightData.quantity) }))
        if (isAcLow) parts.push(tf('notify.electricity.acPart', { quantity: acQuantity !== null ? acQuantity.toFixed(2) : '?' }))
        bodyText = tf('notify.electricity.lowDualBody', { parts: parts.join(t('notify.electricity.partsJoin')), threshold: POWER_ALERT_THRESHOLD })
      } else {
        bodyText = tf('notify.electricity.lowBody', {
          quantity: quantity !== null ? quantity.toFixed(2) : String(lightData.quantity),
          threshold: POWER_ALERT_THRESHOLD
        })
      }
      queue.push({
        title: t('notify.electricity.lowTitle'),
        body: bodyText,
        targetView: 'electricity'
      })
    }

    // A missing meter cannot confirm recovery. Keep the previous alert deduplication state.
    const incomplete = quantity === null || (isDual && acQuantity === null)
    writeJSON(powerStateKey, {
      was_low: isLow || (incomplete && !!state?.was_low),
      last_quantity: quantity,
      last_balance: balance,
      ac_quantity: acQuantity,
      ac_balance: acBalance,
      is_dual: isDual,
      last_launch_boot:
        launchCheck && isLow && settings.enablePowerNotice ? APP_BOOT_ID : toSafeText(state?.last_launch_boot),
      last_notified_at:
        shouldNotify ? nowIso() : toSafeText(state?.last_notified_at),
      updated_at: nowIso()
    })

    return {
      success: true,
      configured: true,
      selectedPath,
      quantity,
      balance,
      acQuantity,
      acBalance,
      isDual,
      status: toSafeText(lightData.status),
      isLow,
      sync_time: toSafeText(lightData.sync_time)
    }
  } catch (error) {
    return {
      success: false,
      configured: true,
      selectedPath,
      error: toSafeText((error as Error | undefined)?.message || error || t('notify.error.electricityCheck'))
    }
  }
}
