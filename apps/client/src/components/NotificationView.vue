<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
defineOptions({ name: 'NotificationView' })
import { useBackgroundSync } from '../features/notification/useBackgroundSync'
import NotificationActivity from '../features/notification/NotificationActivity.vue'
import GlassSwitch from '../features/appearance/glass/GlassSwitch.vue'
import NotificationSettingsSheet from '../features/notification/NotificationSettingsSheet.vue'
import { useModalOverlay } from '../composables/useModalOverlay'
import { createNotificationChannels, isNotificationChannelAllowed } from '../features/notification/channels'
import { selectNotificationSnapshot } from '../features/notification/notificationActivity'
import { isViewAllowed } from '../config/app_store_policy'
import { getDormSelection, pickGradePreview, STORAGE_KEYS } from '../utils/notify_center_util'
import { isTestAccountSession } from '../utils/test_account.js'
import { resolveTestAccountCachePayload } from '../utils/test_account_fixtures.js'
import { enableBackgroundPowerLock, disableBackgroundPowerLock } from '../utils/power_guard'
import { invokeNative as invoke, isTauriRuntime } from '../platform/native'
import { getRuntime, platformBridge } from '../platform'
import { isAndroidLike, isIOSLike } from '../platform/runtime'
import { retainOverlayBack } from '../platform/overlayBack'
import { buildDefaultWorkspaceLayout } from '../config/ui_settings'
import { cloneWorkspaceLayout, flushUiSettings, useLiquidGlassState, useUiSettings } from '../utils/ui_settings'
import { captureLayoutSlotAnchors, moveLayoutItemToIndex, resolveLayoutSlotTarget } from '../utils/layout_drag.js'
import {
  advanceLayoutCollisionFx,
  createLayoutCollisionBurst,
  resolveCollisionPalette,
  resolveRelativeCollisionPoint
} from '../utils/layout_collision_fx.js'
import LayoutCollisionFxLayer from './LayoutCollisionFxLayer.vue'
import SortableSurface from './SortableSurface.vue'
import {
  NOTIFY_SNAPSHOT_EVENT,
  getLastNotifySnapshot,
  getNotificationMonitorSettings,
  runNotificationCheck
} from '../utils/notify_center.js'
import { reconcileLocalReminders } from '../utils/local_reminder_scheduler'
import { tf, useLocale } from '../utils/app_i18n'
import { useGlassSurface, useGlassToolbar } from '../features/appearance/glass/useGlassKit'

const props = defineProps({
  studentId: String
})

const emit = defineEmits(['back', 'openWorkspaceLayout', 'navigate'])

// #1228：近期消息卡片点击 → 跳转对应功能页。view 按卡片语义确定，
// 统一经 App.vue 的 handleNavigate 导航（内含成绩页数据加载与版本/角色/登录门禁）。
const channels = createNotificationChannels((view) => {
  if (isViewAllowed(view)) emit('navigate', view)
})
const uiSettings = useUiSettings()
const liquid = useLiquidGlassState()
const isLiquid = computed(() => uiSettings.appearanceTheme === 'liquid-glass')
useGlassToolbar(() => isLiquid.value)
// #790：响应式 locale + 取词函数（语言切换即时生效）
const { locale, t: tLocale } = useLocale()
const vGlass = useGlassSurface()
const settingsOpen = ref(false)
const settingsToggle = ref(null)
const inlineSettings = computed(() => settingsOpen.value && !liquid.controls)
const demo = ref(isTestAccountSession())
const checkStatus = ref('')
const checkFailed = ref(false)
const settingsUnavailable = ref(false)
const leadMinuteOptions = [5, 10, 15, 20, 30, 45, 60]
const intervals = computed(() => [
  { value: 15, label: tf('notify.sync.intervalMinutes', { n: 15 }) },
  { value: 30, label: tf('notify.sync.intervalMinutes', { n: 30 }) },
  { value: 60, label: tLocale('notify.sync.intervalHourly') }
])
const appIconSmUrl = `${import.meta.env.BASE_URL}splash/app_icon_sm.webp`
const NOTIFICATION_LAYOUT_LONG_PRESS_MS = 380
const NOTIFICATION_LAYOUT_LONG_PRESS_DISTANCE = 14
const NOTIFICATION_LAYOUT_SCROLL_OFFSET_PX = 12

const enableBackground = ref(false)
const enableExamReminders = ref(true)
const enableGradeNotices = ref(true)
const enablePowerNotices = ref(true)
const enableClassReminders = ref(true)
const enableSchoolInboxNotices = ref(true)
// #715：学习通通知独立渠道开关
const enableChaoxingInboxNotices = ref(true)
const backgroundSync = useBackgroundSync()
const bgNativeState = backgroundSync?.state ?? ref(null)
const classLeadMinutes = ref(30)
const checkInterval = ref(30)
const showBatteryPrompt = ref(false)
const backgroundLockEnabled = ref(false)
const backgroundLockSource = ref('')
const aggressiveKeepAliveSupported = ref(false)
const keepAliveReason = ref('')

const permissionState = ref('unknown')
const statusMessage = ref('')
const lastError = ref('')
const sending = ref(false)
const checking = ref(false)
const snapshot = ref(null)
const selectedPath = ref([])
const currentRuntime = ref(getRuntime())
const notificationLayoutRef = ref(null)
const isNotificationLayoutEditing = ref(false)
const draftNotificationCardsOrder = ref([...cloneWorkspaceLayout(uiSettings.workspaceLayout).notifications.cardsOrder])
const draggingNotificationKey = ref('')
const hoverNotificationKey = ref('')
const notificationCollisionFx = ref([])

// 平台判断统一收敛到 src/platform/runtime.ts（单一来源）
const isAndroid = isAndroidLike

const isAclDeniedError = (err) => {
  const text = String(err || '')
  return text.includes('not allowed by ACL') || text.includes('plugin:notification')
}

const saveSettings = (key, value) => {
  // 演示时只更新当前界面的预览，不能替真实账号开启后台检查。
  if (demo.value) return true
  // 只写刚修改的一项。配额不足时回读旧值，不要把失败的变更同步给原生端。
  try {
    localStorage.setItem(key, String(value))
    statusMessage.value = ''
    lastError.value = ''
  } catch {
    updateSettingsFromStorage()
    statusMessage.value = tLocale('notify.msg.saveFailed')
    return false
  }
  // 与登录恢复/切号共用同一串行同步流程，避免较旧的回执覆盖新设置。
  if ([STORAGE_KEYS.bg, STORAGE_KEYS.grade, STORAGE_KEYS.exam, STORAGE_KEYS.schoolInbox, STORAGE_KEYS.interval].includes(key)) {
    void backgroundSync?.preferencesChanged()
  }
  // #610：通知设置变化（开关/提前分钟数）后触发系统预调度 reconcile，
  // 旧 pending 按新设置准确取消/补建
  if (props.studentId) {
    void reconcileLocalReminders({
      studentId: props.studentId,
      reason: 'notification-settings'
    }).catch(() => {})
  }
  return true
}

const updateSettingsFromStorage = () => {
  let settings
  try {
    settings = getNotificationMonitorSettings()
    settingsUnavailable.value = false
  } catch {
    settingsUnavailable.value = true
    statusMessage.value = tLocale('notify.msg.saveFailed')
    return
  }
  enableBackground.value = !!settings.enableBackground
  enableExamReminders.value = !!settings.enableExamReminder
  enableGradeNotices.value = !!settings.enableGradeNotice
  enablePowerNotices.value = !!settings.enablePowerNotice
  enableClassReminders.value = !!settings.enableClassReminder
  enableSchoolInboxNotices.value = settings.enableSchoolInbox !== false
  enableChaoxingInboxNotices.value = settings.enableChaoxingInbox !== false
  classLeadMinutes.value = leadMinuteOptions.includes(Number(settings.classLeadMinutes))
    ? Number(settings.classLeadMinutes)
    : 30
  checkInterval.value = [15, 30, 60].includes(settings.intervalMinutes)
    ? settings.intervalMinutes
    : 30
}

const permissionLabel = computed(() => {
  if (permissionState.value === 'granted') return tLocale('notify.permission.granted')
  if (permissionState.value === 'denied') return tLocale('notify.permission.denied')
  if (permissionState.value === 'default') return tLocale('notify.permission.default')
  if (permissionState.value === 'unsupported') return tLocale('notify.permission.unsupported')
  return tLocale('notify.permission.unknown')
})

// #615：per-feature 后台检测状态（真实来源：#609 BackgroundCheckState + 最近快照）
const bgFeatureStatusText = computed(() => {
  const state = bgNativeState.value
  if (!state) return tLocale('notify.status.statusUnknown')
  if (!state?.supported) return state?.reason || tLocale('notify.bg.unsupported')
  if (state?.scheduler?.status === 'unavailable') return tLocale('notify.bg.schedulerUnavailable')
  if (state.scheduler?.status === 'disabled') return tLocale('notify.bg.schedulerDisabled')
  const lastResult = String(state?.lastResult || 'unknown')
  const errorText = state?.lastError ? tf('notify.bg.lastErrorSuffix', { error: state.lastError }) : ''
  return tf('notify.bg.schedulerStatus', {
    kind: state?.scheduler?.kind || 'unknown',
    result: lastResult
  }) + errorText
})

const backgroundLockStatusText = computed(() => {
  if (backgroundLockEnabled.value) {
    return tf('notify.keepalive.enabled', { source: backgroundLockSource.value || tLocale('notify.keepalive.system') })
  }
  if (aggressiveKeepAliveSupported.value) {
    return tLocale('notify.keepalive.canEnable')
  }
  if (keepAliveReason.value) {
    return tf('notify.keepalive.disabledReason', { reason: keepAliveReason.value })
  }
  if (currentRuntime.value === 'tauri') {
    return tLocale('notify.keepalive.desktopAvailable')
  }
  return tLocale('notify.keepalive.notEnabled')
})

const notificationCardsOrder = computed(() =>
  isNotificationLayoutEditing.value
    ? draftNotificationCardsOrder.value
    : uiSettings.workspaceLayout.notifications.cardsOrder
)

const channelSettings = {
  class_reminder: { enabled: enableClassReminders, storage: STORAGE_KEYS.class },
  electricity: { enabled: enablePowerNotices, storage: STORAGE_KEYS.power },
  grades: { enabled: enableGradeNotices, storage: STORAGE_KEYS.grade },
  exams: { enabled: enableExamReminders, storage: STORAGE_KEYS.exam },
  school_inbox: { enabled: enableSchoolInboxNotices, storage: STORAGE_KEYS.schoolInbox },
  chaoxing_inbox: { enabled: enableChaoxingInboxNotices, storage: STORAGE_KEYS.chaoxingInbox }
}
const orderedInfoCards = computed(() =>
  notificationCardsOrder.value
    .filter((key) => Object.prototype.hasOwnProperty.call(channels, key) && isNotificationChannelAllowed(key))
    .map((key) => ({ key, ...channels[key], ...channelSettings[key] }))
)

let notificationLayoutLongPressTimer = null
let notificationLayoutLongPressStart = { x: 0, y: 0 }
let notificationDragAnchors = []
let notificationDragTargetIndex = -1
let notificationCollisionFxRaf = 0
let notificationCollisionFxLastTs = 0

const syncNotificationLayoutDraft = () => {
  const snapshot = cloneWorkspaceLayout(uiSettings.workspaceLayout)
  draftNotificationCardsOrder.value = [...snapshot.notifications.cardsOrder]
}

const getNotificationCollisionPalette = (activeKey, targetKey = '') => {
  const paletteMap = {
    class_reminder: ['#5b8cff', '#8fd6ff', '#c4b5fd'],
    electricity: ['#22c55e', '#86efac', '#bef264'],
    grades: ['#f59e0b', '#fcd34d', '#fdba74'],
    exams: ['#ef4444', '#fda4af', '#fbbf24'],
    school_inbox: ['#6366f1', '#a5b4fc', '#c4b5fd'],
    chaoxing_inbox: ['#14b8a6', '#5eead4', '#99f6e4']
  }
  return resolveCollisionPalette(paletteMap[activeKey], paletteMap[targetKey], '#8fd6ff')
}

const stopNotificationCollisionFxLoop = () => {
  if (notificationCollisionFxRaf) {
    cancelAnimationFrame(notificationCollisionFxRaf)
    notificationCollisionFxRaf = 0
  }
  notificationCollisionFxLastTs = 0
  if (notificationCollisionFx.value.length > 0) {
    notificationCollisionFx.value = []
  }
}

const tickNotificationCollisionFx = (timestamp) => {
  const previousTs = notificationCollisionFxLastTs || timestamp
  notificationCollisionFxLastTs = timestamp
  notificationCollisionFx.value = advanceLayoutCollisionFx(
    notificationCollisionFx.value,
    timestamp - previousTs
  )
  if (notificationCollisionFx.value.length === 0) {
    stopNotificationCollisionFxLoop()
    return
  }
  notificationCollisionFxRaf = requestAnimationFrame(tickNotificationCollisionFx)
}

const ensureNotificationCollisionFxLoop = () => {
  if (notificationCollisionFxRaf) return
  notificationCollisionFxLastTs = performance.now()
  notificationCollisionFxRaf = requestAnimationFrame(tickNotificationCollisionFx)
}

const spawnNotificationCollisionFx = (activeKey, target) => {
  const root = notificationLayoutRef.value
  const rootRect = root?.getBoundingClientRect?.()
  if (!rootRect || !target?.rect) return
  const sourceRect = notificationDragAnchors.find((item) => item.id === activeKey)?.rect || null
  const origin = resolveRelativeCollisionPoint({
    rootRect,
    sourceRect,
    targetRect: target.rect
  })
  const burst = createLayoutCollisionBurst({
    x: origin.x,
    y: origin.y,
    colors: getNotificationCollisionPalette(activeKey, target.id)
  })
  notificationCollisionFx.value = [...notificationCollisionFx.value.slice(-48), ...burst]
  ensureNotificationCollisionFxLoop()
}

const reorderDraftNotificationLayout = (activeKey, targetIndex) => {
  // 使用可见卡片的索引计算位置，保留构建策略隐藏的渠道和它们原有的槽位。
  const visible = orderedInfoCards.value.map((card) => card.key)
  if (!visible.includes(activeKey) || !visible[targetIndex]) return
  const reordered = moveLayoutItemToIndex(visible, activeKey, targetIndex)
  let index = 0
  draftNotificationCardsOrder.value = draftNotificationCardsOrder.value.map((key) =>
    visible.includes(key) ? reordered[index++] : key
  )
}

const stopNotificationLayoutDrag = () => {
  draggingNotificationKey.value = ''
  hoverNotificationKey.value = ''
  notificationDragAnchors = []
  notificationDragTargetIndex = -1
}

const scrollNotificationLayoutIntoView = () => {
  nextTick(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const root = notificationLayoutRef.value
        if (!root || !isNotificationLayoutEditing.value || notificationHasDeactivated.value) return
        const shell = root.closest?.('.app-shell')
        const header = root.closest('.notification-view')?.querySelector('.dashboard-header')
        const offset = (header?.offsetHeight || 0) + NOTIFICATION_LAYOUT_SCROLL_OFFSET_PX
        const panel = root.closest('.notify-types-section') || root
        if (shell && typeof shell.scrollTo === 'function') {
          const shellRect = shell.getBoundingClientRect()
          const rootRect = panel.getBoundingClientRect()
          const nextTop = Math.max(
            0,
            shell.scrollTop + rootRect.top - shellRect.top - offset
          )
          shell.scrollTo({
            top: nextTop,
            behavior: 'smooth'
          })
          return
        }
        const nextTop = Math.max(
          0,
          window.scrollY + panel.getBoundingClientRect().top - offset
        )
        window.scrollTo({
          top: nextTop,
          behavior: 'smooth'
        })
      })
    })
  })
}

const enterNotificationLayoutEdit = () => {
  if (!isNotificationLayoutEditing.value) {
    syncNotificationLayoutDraft()
    isNotificationLayoutEditing.value = true
  }
  scrollNotificationLayoutIntoView()
}

const cancelNotificationLayoutEdit = () => {
  stopNotificationLayoutDrag()
  syncNotificationLayoutDraft()
  isNotificationLayoutEditing.value = false
}

const resetNotificationLayoutEdit = () => {
  draftNotificationCardsOrder.value = [...buildDefaultWorkspaceLayout().notifications.cardsOrder]
}

const saveNotificationLayoutEdit = () => {
  const nextLayout = cloneWorkspaceLayout(uiSettings.workspaceLayout)
  nextLayout.notifications.cardsOrder = [...draftNotificationCardsOrder.value]
  uiSettings.workspaceLayout = nextLayout
  flushUiSettings()
  stopNotificationLayoutDrag()
  isNotificationLayoutEditing.value = false
}

const handleNotificationDragStart = ({ id }) => {
  const activeId = String(id || '')
  draggingNotificationKey.value = activeId
  hoverNotificationKey.value = activeId
  notificationDragAnchors = captureLayoutSlotAnchors(notificationLayoutRef.value, 'notifications')
  notificationDragTargetIndex = notificationDragAnchors.find((item) => item.id === activeId)?.index ?? -1
}

const handleNotificationDragMove = ({ id, point }) => {
  if (!isNotificationLayoutEditing.value) return
  const activeId = String(id || '').trim()
  if (!activeId || !point) return
  const target = resolveLayoutSlotTarget(notificationDragAnchors, point)
  if (!target || notificationDragTargetIndex === target.index) return
  spawnNotificationCollisionFx(activeId, target)
  notificationDragTargetIndex = target.index
  hoverNotificationKey.value = target.id
  reorderDraftNotificationLayout(activeId, target.index)
}

const clearNotificationLayoutLongPress = () => {
  if (notificationLayoutLongPressTimer) {
    window.clearTimeout(notificationLayoutLongPressTimer)
    notificationLayoutLongPressTimer = null
  }
}

const isTouchPointerEvent = (event) => String(event?.pointerType || '').toLowerCase() === 'touch'

const handleInfoGridPressStart = (event) => {
  if (isNotificationLayoutEditing.value) return
  if (!isTouchPointerEvent(event) || event.target?.closest?.('label, button, input, select')) return
  clearNotificationLayoutLongPress()
  notificationLayoutLongPressStart = {
    x: Number(event.clientX || 0),
    y: Number(event.clientY || 0)
  }
  notificationLayoutLongPressTimer = window.setTimeout(() => {
    enterNotificationLayoutEdit()
    clearNotificationLayoutLongPress()
  }, NOTIFICATION_LAYOUT_LONG_PRESS_MS)
}

const handleInfoGridPressMove = (event) => {
  if (!notificationLayoutLongPressTimer || !isTouchPointerEvent(event)) return
  const deltaX = Math.abs(Number(event.clientX || 0) - notificationLayoutLongPressStart.x)
  const deltaY = Math.abs(Number(event.clientY || 0) - notificationLayoutLongPressStart.y)
  if (deltaX > NOTIFICATION_LAYOUT_LONG_PRESS_DISTANCE || deltaY > NOTIFICATION_LAYOUT_LONG_PRESS_DISTANCE) {
    clearNotificationLayoutLongPress()
  }
}

const handleInfoGridPressEnd = () => {
  clearNotificationLayoutLongPress()
}

const getNativePermissionState = async (requestNow = false) => {
  try {
    if (requestNow) {
      const state = await invoke('request_notification_permission_native')
      return String(state || 'default')
    }
    const state = await invoke('get_notification_permission_native')
    return String(state || 'default')
  } catch (error) {
    throw new Error(String(error))
  }
}

const updatePermissionState = async (requestNow = false) => {
  try {
    const state = requestNow
      ? await platformBridge.requestNotificationPermission()
      : await platformBridge.getNotificationPermission()
    permissionState.value = state
    if (requestNow) {
      statusMessage.value =
        state === 'granted'
          ? tLocale('notify.msg.permissionGranted')
          : tLocale('notify.msg.permissionDenied')
    }
    return state === 'granted'
  } catch (error) {
    if (currentRuntime.value === 'web') {
      permissionState.value = 'unsupported'
      statusMessage.value = tLocale('notify.msg.unsupportedEnv')
      return false
    }

    if (isAclDeniedError(error) && isTauriRuntime()) {
      try {
        const nativeState = await getNativePermissionState(requestNow)
        permissionState.value = nativeState
        if (requestNow) {
          statusMessage.value =
            nativeState === 'granted'
              ? tLocale('notify.msg.permissionGranted')
              : tLocale('notify.msg.permissionDenied')
        }
        return nativeState === 'granted'
      } catch (nativeErr) {
        permissionState.value = 'denied'
        lastError.value = String(nativeErr)
        statusMessage.value = tf('notify.msg.queryFailed', { error: lastError.value })
        return false
      }
    }

    permissionState.value = 'denied'
    lastError.value = String(error)
    statusMessage.value = tf('notify.msg.queryFailed', { error: lastError.value })
    return false
  }
}

const ensureAndroidChannel = async () => {
  if (!isAndroid()) return
  try {
    await platformBridge.ensureNotificationChannel('hbut-default')
  } catch (error) {
    if (!isAclDeniedError(error)) {
      lastError.value = String(error || '')
    }
  }
}

const handleRequestPermission = async () => {
  statusMessage.value = ''
  lastError.value = ''
  const granted = await updatePermissionState(true)
  if (!granted && currentRuntime.value === 'capacitor' && isAndroid()) {
    const opened = await platformBridge.openNotificationSettings().catch(() => false)
    statusMessage.value = opened
      ? tLocale('notify.msg.settingsOpened')
      : tLocale('notify.msg.settingsNotOpened')
  }
}

// 演示页面直接读取同一套离线样本，既不混入真实账号的缓存，也不发起后台查询。
const getDemoSnapshot = (studentId) => {
  if (!studentId) return null
  const grades = resolveTestAccountCachePayload(`grades:${studentId}`)?.data
  const exams = resolveTestAccountCachePayload(`exams:${studentId}:current`)?.data
  return {
    studentId,
    checkedAt: new Date().toISOString(),
    grades: { total: grades?.length || 0, latestItems: pickGradePreview(grades) },
    exams: { upcoming: exams }
  }
}

const restoreNotificationSnapshot = () => {
  demo.value = isTestAccountSession()
  selectedPath.value = demo.value ? [] : getDormSelection(props.studentId)
  const stored = demo.value ? getDemoSnapshot(props.studentId) : getLastNotifySnapshot(props.studentId)
  snapshot.value = selectNotificationSnapshot(props.studentId, stored, !demo.value && stored ? snapshot.value : null)
}

const handleSnapshotEvent = (event) => {
  if (demo.value) return
  const next = selectNotificationSnapshot(props.studentId, event?.detail, snapshot.value)
  if (next === snapshot.value) return
  selectedPath.value = getDormSelection(props.studentId)
  snapshot.value = next
}

let checkGeneration = 0
const runManualCheck = async () => {
  if (!props.studentId || checking.value) return
  checkStatus.value = ''
  checkFailed.value = false
  if (isTestAccountSession()) {
    restoreNotificationSnapshot()
    checkStatus.value = tLocale('notify.recent.preview')
    return
  }

  const generation = ++checkGeneration
  const studentId = props.studentId
  const startedAt = Date.now()
  const initialSnapshot = snapshot.value
  const isCurrent = () => !notificationViewUnmounted && generation === checkGeneration &&
    studentId === props.studentId && !isTestAccountSession()
  // 较新的监控任务已完成时，旧检查在推送和写盘前就应当停止。
  const canPublish = () => isCurrent() &&
    (snapshot.value === initialSnapshot || !snapshot.value || Date.parse(snapshot.value.checkedAt) <= startedAt)
  checking.value = true
  try {
    const result = await runNotificationCheck({
      studentId,
      reason: 'manual',
      launchCheck: false,
      allowPermissionPrompt: false
    }, canPublish)
    if (!isCurrent() || !result) return
    snapshot.value = selectNotificationSnapshot(studentId, result, snapshot.value)
    selectedPath.value = getDormSelection(props.studentId)
    const queuedCount = Number(result?.notifications?.queued || 0)
    const sentCount = Number(result?.notifications?.sent || 0)
    checkStatus.value =
      queuedCount > 0 && sentCount === 0
        ? tLocale('notify.msg.checkDoneNoSend')
        : tf('notify.msg.checkDone', { queued: queuedCount, sent: sentCount })
    void refreshRuntimeStates()
  } catch (error) {
    if (!isCurrent()) return
    checkFailed.value = true
    checkStatus.value = tf('notify.msg.checkFailed', { error: String(error) })
  } finally {
    if (generation === checkGeneration) checking.value = false
  }
}

const refreshRuntimeStates = async () => {
  currentRuntime.value = getRuntime()

  // #615：真实后台检查状态（supported/scheduler/auth/lastResult/error），
  // 不伪造 ready（#609 契约；插件未接入时如实显示 unavailable）
  try {
    if (backgroundSync) await backgroundSync.refresh()
    else bgNativeState.value = await platformBridge.getBackgroundCheckState()
  } catch {
    bgNativeState.value = null
  }

  try {
    const state = await platformBridge.getAggressiveKeepAliveState()
    aggressiveKeepAliveSupported.value = !!state?.supported
    backgroundLockEnabled.value = !!state?.active
    backgroundLockSource.value = String(state?.source || '')
    keepAliveReason.value = String(state?.reason || '')
  } catch {
    aggressiveKeepAliveSupported.value = false
    keepAliveReason.value = tLocale('notify.msg.keepAliveReadFailed')
  }
}

const handleBackgroundToggle = async (checked) => {
  enableBackground.value = checked
  if (!saveSettings(STORAGE_KEYS.bg, enableBackground.value) || demo.value) return
  // #616：Capacitor 壳不再启动前台服务保活（已退役）。移动端真实后台调度由
  // 会话与设置共用的同步流程负责；
  // Android 仍提示电池优化白名单（对 WorkManager 调度有实际影响）。
  if (currentRuntime.value === 'capacitor') {
    if (enableBackground.value && isAndroid()) {
      showBatteryPrompt.value = true
    }
    await refreshRuntimeStates()
    return
  }

  if (isTauriRuntime()) {
    if (isAndroid() || isIOSLike()) {
      // 移动端 Tauri：桌面 keep-screen-on 不适用于移动后台；仅刷新真实调度状态
      if (enableBackground.value && isAndroid()) {
        showBatteryPrompt.value = true
      }
      await refreshRuntimeStates()
      return
    }
    // 桌面端：keep-screen-on / 前台保活仍是桌面产品能力（#608 非目标保留）
    if (enableBackground.value) {
      const result = await enableBackgroundPowerLock()
      backgroundLockEnabled.value = result.enabled
      backgroundLockSource.value = result.source.join(' + ')
      return
    }
    const result = await disableBackgroundPowerLock()
    if (result.disabled) {
      backgroundLockEnabled.value = false
      backgroundLockSource.value = result.source.join(' + ')
    } else {
      await refreshRuntimeStates()
    }
  }
}

const handleOtherSettingChange = (card, checked) => {
  if (isNotificationLayoutEditing.value || !isNotificationChannelAllowed(card.key)) return
  card.enabled.value = checked
  saveSettings(card.storage, checked)
}

const handleIntervalChange = () => {
  if (![15, 30, 60].includes(Number(checkInterval.value))) {
    checkInterval.value = 30
  }
  saveSettings(STORAGE_KEYS.interval, checkInterval.value)
}

const handleClassLeadChange = () => {
  const candidate = Number(classLeadMinutes.value)
  classLeadMinutes.value = leadMinuteOptions.includes(candidate) ? candidate : 30
  saveSettings(STORAGE_KEYS.classLeadMinutes, classLeadMinutes.value)
}

const confirmBatterySettings = () => {
  showBatteryPrompt.value = false
  void platformBridge.openBatteryOptimizationSettings()
    .then((ok) => {
      statusMessage.value = ok
        ? tLocale('notify.msg.batterySettingsOpened')
        : tLocale('notify.msg.batterySettingsFailed')
    })
    .catch(() => {
      statusMessage.value = tLocale('notify.msg.batterySettingsFailed')
    })
}

const cancelBatterySettings = () => {
  showBatteryPrompt.value = false
}

const handleTestNotification = async () => {
  sending.value = true
  statusMessage.value = ''
  lastError.value = ''

  try {
    const granted = await updatePermissionState(false)
    if (!granted) {
      statusMessage.value = tLocale('notify.msg.testNotSent')
      return
    }

    await ensureAndroidChannel()
    const testId = Math.floor(Date.now() % 2147483000)

    let sent = await platformBridge.sendLocalNotification({
      id: testId,
      channelId: 'hbut-default',
      title: 'Mini-HBUT',
      body: tLocale('notify.test.body')
    }).catch((error) => {
      if (isTauriRuntime() && isAclDeniedError(error)) return false
      throw error
    })
    if (!sent && currentRuntime.value === 'capacitor') {
      sent = await platformBridge.sendLocalNotification({
        id: testId + 1,
        channelId: 'hbut-default',
        title: 'Mini-HBUT',
        body: tLocale('notify.test.bodyRetry')
      })
      if (!sent) throw new Error(tLocale('notify.test.mobileFailed'))
    }
    if (!sent && isTauriRuntime()) {
      await invoke('send_test_notification_native', {
        title: 'Mini-HBUT',
        body: tLocale('notify.test.bodyRust')
      })
      sent = true
    }
    if (!sent) throw new Error(tLocale('notify.msg.testNotSent'))

    statusMessage.value = tLocale('notify.msg.testSent')
  } catch (error) {
    lastError.value = String(error)
    statusMessage.value = tf('notify.msg.testFailed', { error: lastError.value })
  } finally {
    sending.value = false
  }
}

let notificationViewUnmounted = false
let notificationInitCompleted = false
let notificationInitPromise = null
const notificationHasDeactivated = ref(false)
let notificationRefreshPromise = null

let activityScrollTop = 0
const setSettingsOpen = async (open) => {
  const toggle = settingsToggle.value
  const shell = toggle?.closest?.('.app-shell')
  if (open) activityScrollTop = shell?.scrollTop || 0
  else if (isNotificationLayoutEditing.value) cancelNotificationLayoutEdit()
  clearNotificationLayoutLongPress()
  stopNotificationCollisionFxLoop()
  settingsOpen.value = open
  await nextTick()
  // A sheet has a separate scroller. Never move the activity page under the dock.
  if (liquid.controls || !toggle?.isConnected || settingsOpen.value !== open) return
  if (shell) shell.scrollTop = open ? 0 : activityScrollTop
  toggle.focus({ preventScroll: true })
}

const dismissSettings = () => {
  if (showBatteryPrompt.value) cancelBatterySettings()
  else if (isNotificationLayoutEditing.value) cancelNotificationLayoutEdit()
  else void setSettingsOpen(false)
}
useModalOverlay(showBatteryPrompt, cancelBatterySettings, '.notification-battery-prompt')
const handleSettingsBack = (event) => {
  if (event.defaultPrevented || !settingsOpen.value) return
  if (event.type === 'keydown' && event.key !== 'Escape') return
  if (document.querySelector('.announcement-fullscreen-overlay, .notice-confirm-overlay')) return
  event.preventDefault()
  dismissSettings()
}

watch([inlineSettings, notificationHasDeactivated], ([open, inactive], _previous, onCleanup) => {
  if (!open || inactive) return
  window.addEventListener('keydown', handleSettingsBack)
  window.addEventListener('hbu-overlay-back', handleSettingsBack)
  const releaseBack = retainOverlayBack()
  onCleanup(() => {
    releaseBack()
    window.removeEventListener('keydown', handleSettingsBack)
    window.removeEventListener('hbu-overlay-back', handleSettingsBack)
  })
}, { flush: 'sync' })

watch(() => props.studentId, () => {
  checkGeneration++
  checking.value = false
  checkStatus.value = ''
  lastError.value = ''
  statusMessage.value = ''
  showBatteryPrompt.value = false
  settingsOpen.value = false
  if (isNotificationLayoutEditing.value) cancelNotificationLayoutEdit()
  restoreNotificationSnapshot()
}, { flush: 'sync' })

// #1445：区分 KeepAlive 暂时停用与真正卸载，并在切回时补全未完成的首次异步初始化（权限/渠道/后台状态）。
const ensureNotificationRuntimeInitialized = () => {
  if (notificationInitCompleted || notificationViewUnmounted) {
    return Promise.resolve()
  }
  if (notificationInitPromise) {
    return notificationInitPromise
  }
  notificationInitPromise = (async () => {
    // 快照已携带寝室选择路径，展示电量无需先加载整棵宿舍树。
    await updatePermissionState(false)
    if (notificationViewUnmounted) return
    await ensureAndroidChannel()
    if (notificationViewUnmounted) return
    await refreshRuntimeStates()
    if (notificationViewUnmounted) return

    // #616：移动端不再自动启动前台服务保活（已退役）；桌面端保留 keep-screen-on
    if (enableBackground.value && isTauriRuntime() && !isAndroidLike() && !isIOSLike()) {
      try {
        const result = await enableBackgroundPowerLock()
        if (notificationViewUnmounted) return
        backgroundLockEnabled.value = result.enabled
        backgroundLockSource.value = result.source.join(' + ')
        keepAliveReason.value = result.enabled ? '' : tLocale('notify.msg.keepAliveInactive')
      } catch {
        if (notificationViewUnmounted) return
        backgroundLockEnabled.value = false
        keepAliveReason.value = tLocale('notify.msg.keepAliveInactive')
      }
    }
    notificationInitCompleted = true
  })().finally(() => {
    notificationInitPromise = null
  })
  return notificationInitPromise
}

// #1450：KeepAlive 再次激活时轻量刷新权限与后台运行态（单飞防重入）
const refreshNotificationRuntimeOnActivate = () => {
  if (notificationViewUnmounted || notificationRefreshPromise) return notificationRefreshPromise
  notificationRefreshPromise = (async () => {
    await updatePermissionState(false)
    if (notificationViewUnmounted) return
    await refreshRuntimeStates()
  })().finally(() => {
    notificationRefreshPromise = null
  })
  return notificationRefreshPromise
}

onMounted(() => {
  notificationViewUnmounted = false
  window.addEventListener(NOTIFY_SNAPSHOT_EVENT, handleSnapshotEvent)
  currentRuntime.value = getRuntime()
  updateSettingsFromStorage()
  restoreNotificationSnapshot()
  void ensureNotificationRuntimeInitialized()
})

onActivated(() => {
  // #1445：KeepAlive 切回通知 Tab 时恢复快照事件监听、同步本地状态并补全初始化或轻量刷新运行态
  if (!notificationHasDeactivated.value) return
  // 激活后再切回消息面板，避免在隐藏的 KeepAlive 实例内挂载新计时器。
  settingsOpen.value = false
  notificationHasDeactivated.value = false
  window.removeEventListener(NOTIFY_SNAPSHOT_EVENT, handleSnapshotEvent)
  window.addEventListener(NOTIFY_SNAPSHOT_EVENT, handleSnapshotEvent)
  updateSettingsFromStorage()
  restoreNotificationSnapshot()
  if (!notificationInitCompleted) {
    void ensureNotificationRuntimeInitialized()
    return
  }
  void refreshNotificationRuntimeOnActivate()
})

onDeactivated(() => {
  notificationHasDeactivated.value = true
  checkStatus.value = ''
  showBatteryPrompt.value = false
  if (isNotificationLayoutEditing.value) {
    cancelNotificationLayoutEdit()
  }
  window.removeEventListener(NOTIFY_SNAPSHOT_EVENT, handleSnapshotEvent)
  clearNotificationLayoutLongPress()
  stopNotificationLayoutDrag()
  stopNotificationCollisionFxLoop()
})

onBeforeUnmount(() => {
  notificationViewUnmounted = true
  showBatteryPrompt.value = false
  clearNotificationLayoutLongPress()
  stopNotificationLayoutDrag()
  stopNotificationCollisionFxLoop()
  window.removeEventListener(NOTIFY_SNAPSHOT_EVENT, handleSnapshotEvent)
})

watch(
  () => uiSettings.workspaceLayout.notifications.cardsOrder.join('|'),
  () => {
    if (!isNotificationLayoutEditing.value) {
      syncNotificationLayoutDraft()
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="notification-view fade-in" :class="{ 'liquid-notifications': isLiquid }" :lang="locale">
    <header ref="glassToolbar" class="dashboard-header">
      <div class="header-left">
        <img class="logo-img" :src="appIconSmUrl" alt="" />
        <h1 v-if="isLiquid" :key="inlineSettings ? 'settings' : 'activity'" class="section-name">
          {{ tLocale(inlineSettings ? 'notify.section.settings' : 'tab.notifications') }}
        </h1>
        <span v-else class="header-title">Mini-HBUT</span>
      </div>
      <button v-glass ref="settingsToggle" class="header-pill" type="button" data-lg-touch
        :data-lg-floating="isLiquid ? '' : undefined"
        :aria-expanded="settingsOpen" :aria-haspopup="liquid.controls ? 'dialog' : undefined"
        :aria-controls="liquid.controls ? (settingsOpen ? 'notify-settings-sheet' : undefined) : 'notification-panel'"
        @click="setSettingsOpen(!settingsOpen)">
        <span class="material-symbols-outlined" aria-hidden="true">{{ inlineSettings ? 'arrow_back' : 'settings' }}</span>
        {{ inlineSettings ? tLocale('common.back') : tLocale('notify.section.settings') }}
      </button>
    </header>

    <main id="notification-panel" class="notify-content" :class="{ 'settings-open': inlineSettings }">
      <template v-if="!inlineSettings">
        <p v-if="checkStatus" :class="checkFailed ? 'status-err' : 'status-msg'" role="status">{{ checkStatus }}</p>
        <NotificationActivity
          :embedded="isLiquid"
          :student-id="studentId"
          :snapshot="snapshot"
          :dorm-path="selectedPath"
          :class-lead-minutes="enableClassReminders ? classLeadMinutes : 0"
          :channels="channels"
          :checking="checking"
          :demo="demo"
          :locale="locale"
          @check="runManualCheck"
        />
      </template>

      <NotificationSettingsSheet :open="settingsOpen" :inactive="notificationHasDeactivated"
                                 :anchor="settingsToggle" @close="dismissSettings">
        <h1 v-if="!isLiquid" class="section-heading">{{ tLocale('notify.section.settings') }}</h1>
        <p v-if="statusMessage" role="status" class="status-msg">{{ statusMessage }}</p>
        <p v-if="lastError" class="status-err">{{ tf('notify.status.errorDetail', { error: lastError }) }}</p>
        <section class="permission-card">
          <div class="permission-left">
            <div class="permission-icon-circle">
              <span class="material-symbols-outlined fill" aria-hidden="true">notifications_active</span>
            </div>
            <div class="permission-info">
              <h2 class="permission-title">{{ permissionState === 'granted' ? tLocale('notify.permission.pushOn') : permissionLabel }}</h2>
              <p v-if="permissionState !== 'unsupported'" class="permission-desc">
                {{ permissionState === 'granted' ? tLocale('notify.permission.grantedDesc') : tLocale('notify.permission.notGrantedDesc') }}
              </p>
            </div>
          </div>
          <button v-if="permissionState !== 'unsupported'" type="button" class="permission-manage-btn"
            @click="handleRequestPermission">{{ tLocale('notify.permission.manage') }}</button>
        </section>

        <section class="notify-types-section">
          <div v-if="!isNotificationLayoutEditing" class="types-heading">
            <h2 class="section-heading">{{ tLocale('notify.section.types') }}</h2>
            <button type="button" class="layout-edit-btn"
              @click="enterNotificationLayoutEdit">{{ tLocale('notify.action.reorder') }}</button>
          </div>
          <div v-else class="layout-edit-bar">
            <button type="button" class="layout-edit-btn" @click="resetNotificationLayoutEdit">{{ tLocale('common.reset') }}</button>
            <button type="button" class="layout-edit-btn" @click="cancelNotificationLayoutEdit">{{ tLocale('common.cancel') }}</button>
            <button type="button" class="layout-edit-btn primary" @click="saveNotificationLayoutEdit">{{ tLocale('common.save') }}</button>
          </div>
          <div class="notify-types-grid" ref="notificationLayoutRef"
            @pointerdown="handleInfoGridPressStart"
            @pointermove="handleInfoGridPressMove"
            @pointerup="handleInfoGridPressEnd"
            @pointercancel="handleInfoGridPressEnd"
          >
            <SortableSurface
              v-for="(card, index) in orderedInfoCards"
              :key="card.key"
              :id="card.key"
              group="notifications"
              section="notifications"
              :editing="isNotificationLayoutEditing"
              :surface-class="['notify-type-card', { over: hoverNotificationKey === card.key && draggingNotificationKey !== card.key }]"
              @drag-start="handleNotificationDragStart"
              @drag-move="handleNotificationDragMove"
              @drag-end="stopNotificationLayoutDrag"
            >
              <div class="notify-type-top">
                <div class="notify-type-icon" :class="card.color">
                  <span class="material-symbols-outlined fill" aria-hidden="true">{{ card.icon }}</span>
                </div>
                <GlassSwitch v-if="isLiquid && !isNotificationLayoutEditing"
                  :disabled="settingsUnavailable" :label="tLocale(card.title)" :checked="card.enabled.value"
                  @change="handleOtherSettingChange(card, $event)" />
                <label v-else-if="!isNotificationLayoutEditing" class="toggle-switch" @click.stop>
                  <input type="checkbox" :disabled="settingsUnavailable" :aria-label="tLocale(card.title)" :checked="card.enabled.value"
                    @change="handleOtherSettingChange(card, $event.target.checked)">
                  <span class="toggle-track"></span>
                </label>
              </div>
              <div class="notify-type-body">
                <h3 class="notify-type-name">{{ tLocale(card.title) }}</h3>
                <p class="notify-type-desc">{{ tf(card.description, { n: classLeadMinutes }) }}</p>
              </div>
              <div v-if="isNotificationLayoutEditing" class="move-actions" @pointerdown.stop>
                <button type="button" class="layout-edit-btn" :disabled="index === 0"
                  :aria-label="tf('notify.action.moveUp', { name: tLocale(card.title) })"
                  @click="reorderDraftNotificationLayout(card.key, index - 1)">↑</button>
                <button type="button" class="layout-edit-btn" :disabled="index === orderedInfoCards.length - 1"
                  :aria-label="tf('notify.action.moveDown', { name: tLocale(card.title) })"
                  @click="reorderDraftNotificationLayout(card.key, index + 1)">↓</button>
              </div>
            </SortableSurface>
            <LayoutCollisionFxLayer :items="notificationCollisionFx" />
          </div>
          <p v-if="!isNotificationLayoutEditing" class="notify-end-hint">{{ tLocale('notify.recent.longPressHint') }}</p>
        </section>

        <section class="sync-settings-card">
          <div class="sync-header">
            <div class="sync-header-left">
              <span class="material-symbols-outlined" aria-hidden="true">sync</span>
              <h2 class="sync-title">{{ tLocale('notify.sync.title') }}</h2>
            </div>
            <GlassSwitch v-if="isLiquid" :label="tLocale('notify.sync.title')" :disabled="settingsUnavailable"
              :checked="enableBackground" @change="handleBackgroundToggle" />
            <label v-else class="toggle-switch">
              <input type="checkbox" :disabled="settingsUnavailable" :checked="enableBackground" :aria-label="tLocale('notify.sync.title')" @change="handleBackgroundToggle($event.target.checked)">
              <span class="toggle-track"></span>
            </label>
          </div>
          <div class="sync-interval-row">
            <span class="sync-interval-label">{{ tLocale('notify.sync.intervalLabel') }}</span>
            <IOSSelect v-if="liquid.controls" glass value-only :title="tLocale('notify.sync.intervalLabel')"
                       :disabled="settingsUnavailable" v-model.number="checkInterval" @change="handleIntervalChange">
              <option v-for="item in intervals" :key="item.value" :value="item.value">{{ item.label }}</option>
            </IOSSelect>
            <select v-else class="sync-interval-select" :aria-label="tLocale('notify.sync.intervalLabel')"
                    :disabled="settingsUnavailable" v-model="checkInterval" @change="handleIntervalChange">
              <option v-for="item in intervals" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </div>
          <div v-if="enableClassReminders" class="sync-interval-row">
            <span class="sync-interval-label">{{ tLocale('notify.card.classReminder') }}</span>
            <IOSSelect v-if="liquid.controls" glass value-only :title="tLocale('notify.card.classReminder')"
                       :disabled="settingsUnavailable" v-model.number="classLeadMinutes" @change="handleClassLeadChange">
              <option v-for="n in leadMinuteOptions" :key="n" :value="n">{{ tf('notify.class.leadMinutes', { n }) }}</option>
            </IOSSelect>
            <select v-else class="sync-interval-select" :aria-label="tLocale('notify.card.classReminder')"
                    :disabled="settingsUnavailable" v-model="classLeadMinutes" @change="handleClassLeadChange">
              <option v-for="n in leadMinuteOptions" :key="n" :value="n">{{ tf('notify.class.leadMinutes', { n }) }}</option>
            </select>
          </div>
          <div class="sync-features-block">
            <p class="sync-feature-hint">{{ tf('notify.sync.statusPrefix', { status: bgFeatureStatusText }) }}</p>
            <p v-if="enableBackground && currentRuntime === 'tauri' && !isAndroidLike() && !isIOSLike()" class="sync-feature-hint">
              {{ tf('notify.status.keepAlivePrefix', { status: backgroundLockStatusText }) }}
            </p>
          </div>
        </section>

        <section class="action-buttons">
          <button type="button" class="action-btn" :class="{ secondary: !isLiquid }" :disabled="sending" @click="handleTestNotification">
            {{ sending ? tLocale('notify.action.sending') : tLocale('notify.action.sendTest') }}
          </button>
          <button type="button" class="action-btn" :class="{ secondary: !isLiquid }" @click="setSettingsOpen(false)">{{ tLocale('common.back') }}</button>
        </section>
      </NotificationSettingsSheet>
    </main>

    <Teleport to="body" :disabled="!liquid.controls">
    <div v-if="showBatteryPrompt" class="modal-mask notification-battery-prompt" role="dialog" aria-modal="true" :aria-label="tLocale('notify.battery.title')">
      <div class="modal-card">
        <h3>{{ tLocale('notify.battery.title') }}</h3>
        <p>{{ tLocale('notify.battery.desc') }}</p>
        <div class="modal-actions">
          <button class="btn-text" @click="cancelBatterySettings">{{ tLocale('notify.battery.later') }}</button>
          <button class="btn-primary" @click="confirmBatterySettings">{{ tLocale('notify.battery.ack') }}</button>
        </div>
      </div>
    </div>
    </Teleport>
  </div>
</template>
<style src="../styles/views/NotificationView.scoped.css" scoped></style>
<style src="../styles/views/notification/legacy-and-modals.scoped.css" scoped></style>
