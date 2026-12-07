/**
 * 首页自定义工作台布局拖拽、长按进入编辑与碰撞粒子动效组合式函数。
 * 从 Dashboard.vue 抽离以降低首页单文件耦合度。
 */
import { computed, ref, type ComputedRef } from 'vue'
import { buildDefaultWorkspaceLayout } from '../../config/ui_settings'
import { cloneWorkspaceLayout, flushUiSettings } from '../../utils/ui_settings'
import { showToast } from '../../utils/toast'
import { captureLayoutSlotAnchors, moveLayoutItemToIndex, resolveLayoutSlotTarget } from '../../utils/layout_drag.js'
import {
  advanceLayoutCollisionFx,
  createLayoutCollisionBurst,
  resolveCollisionPalette,
  resolveRelativeCollisionPoint
} from '../../utils/layout_collision_fx.js'

const HOME_LAYOUT_LONG_PRESS_MS = 380
const HOME_LAYOUT_LONG_PRESS_DISTANCE = 14

export interface DashboardLayoutDragOptions {
  uiSettings: any
  modules: ComputedRef<any[]>
  t: (key: string) => string
}

export function useDashboardLayoutDrag(options: DashboardLayoutDragOptions) {
  const { uiSettings, modules, t } = options

  const homeWorkspaceRef = ref<HTMLElement | null>(null)
  const isHomeLayoutEditing = ref(false)
  const draftHomeWidgetsOrder = ref<string[]>([
    ...cloneWorkspaceLayout(uiSettings.workspaceLayout).home.widgetsOrder
  ])
  const draftHomeModuleOrder = ref<string[]>([
    ...cloneWorkspaceLayout(uiSettings.workspaceLayout).home.moduleOrder
  ])
  const activeHomeDragSection = ref('')
  const hoverLayoutKey = ref('')
  const homeCollisionFx = ref<any[]>([])

  let homeLayoutLongPressTimer: number | null = null
  let homeLayoutPointerStart = { x: 0, y: 0 }
  let suppressModuleClickUntil = 0
  let homeDragAnchors: any[] = []
  let homeDragTargetIndex = -1
  let homeCollisionFxRaf = 0
  let homeCollisionFxLastTs = 0

  const orderedModules = computed(() => {
    const currentOrder = isHomeLayoutEditing.value
      ? draftHomeModuleOrder.value
      : uiSettings.workspaceLayout.home.moduleOrder
    const moduleMap = new Map(modules.value.map((item) => [item.id, item]))
    return currentOrder.map((key: string) => moduleMap.get(key)).filter(Boolean)
  })

  const displayModules = computed(() => {
    const first7 = orderedModules.value.slice(0, 7)
    return [
      ...first7,
      {
        id: '__more__',
        name: t('home.module.more'),
        iconKey: 'more',
        color: '#6b7280',
        available: true,
        requiresLogin: false
      }
    ]
  })

  const homeWidgetOrder = computed(() =>
    isHomeLayoutEditing.value
      ? draftHomeWidgetsOrder.value
      : uiSettings.workspaceLayout.home.widgetsOrder
  )

  const syncHomeLayoutDraft = () => {
    const snapshot = cloneWorkspaceLayout(uiSettings.workspaceLayout)
    draftHomeWidgetsOrder.value = [...snapshot.home.widgetsOrder]
    draftHomeModuleOrder.value = [...snapshot.home.moduleOrder]
  }

  const getModuleCardStyle = (module: any) => ({ '--accent-color': module.color })

  const getHomeCollisionPalette = (section: string, activeKey: string, targetKey = '') => {
    if (section === 'modules') {
      const moduleMap = new Map(modules.value.map((item) => [item.id, item]))
      return resolveCollisionPalette(
        moduleMap.get(activeKey)?.color,
        moduleMap.get(targetKey)?.color,
        '#8fd6ff'
      )
    }
    const widgetPalette: Record<string, string[]> = {
      module_grid: ['#5b8cff', '#7c3aed', '#c4b5fd'],
      today_panel: ['#22c55e', '#38bdf8', '#bef264']
    }
    return resolveCollisionPalette(widgetPalette[activeKey], widgetPalette[targetKey], '#8fd6ff')
  }

  const stopHomeCollisionFxLoop = () => {
    if (homeCollisionFxRaf) {
      cancelAnimationFrame(homeCollisionFxRaf)
      homeCollisionFxRaf = 0
    }
    homeCollisionFxLastTs = 0
    if (homeCollisionFx.value.length > 0) {
      homeCollisionFx.value = []
    }
  }

  const tickHomeCollisionFx = (timestamp: number) => {
    const previousTs = homeCollisionFxLastTs || timestamp
    homeCollisionFxLastTs = timestamp
    homeCollisionFx.value = advanceLayoutCollisionFx(
      homeCollisionFx.value,
      timestamp - previousTs
    )
    if (homeCollisionFx.value.length === 0) {
      stopHomeCollisionFxLoop()
      return
    }
    homeCollisionFxRaf = requestAnimationFrame(tickHomeCollisionFx)
  }

  const ensureHomeCollisionFxLoop = () => {
    if (homeCollisionFxRaf) return
    homeCollisionFxLastTs = performance.now()
    homeCollisionFxRaf = requestAnimationFrame(tickHomeCollisionFx)
  }

  const spawnHomeCollisionFx = (section: string, activeKey: string, target: any) => {
    const root = homeWorkspaceRef.value
    const rootRect = root?.getBoundingClientRect?.()
    if (!rootRect || !target?.rect) return
    const sourceRect = homeDragAnchors.find((item) => item.id === activeKey)?.rect || null
    const origin = resolveRelativeCollisionPoint({ rootRect, sourceRect, targetRect: target.rect })
    const burst = createLayoutCollisionBurst({
      x: origin.x,
      y: origin.y,
      colors: getHomeCollisionPalette(section, activeKey, target.id)
    })
    homeCollisionFx.value = [...homeCollisionFx.value.slice(-48), ...burst]
    ensureHomeCollisionFxLoop()
  }

  const stopHomeLayoutDrag = () => {
    activeHomeDragSection.value = ''
    hoverLayoutKey.value = ''
    homeDragAnchors = []
    homeDragTargetIndex = -1
  }

  const enterHomeLayoutEdit = () => {
    if (!isHomeLayoutEditing.value) {
      syncHomeLayoutDraft()
      isHomeLayoutEditing.value = true
      suppressModuleClickUntil = Date.now() + 180
    }
  }

  const cancelHomeLayoutEdit = () => {
    stopHomeLayoutDrag()
    syncHomeLayoutDraft()
    isHomeLayoutEditing.value = false
  }

  const resetHomeLayoutEdit = () => {
    const defaults = buildDefaultWorkspaceLayout()
    draftHomeWidgetsOrder.value = [...defaults.home.widgetsOrder]
    draftHomeModuleOrder.value = [...defaults.home.moduleOrder]
    showToast(t('home.layout.reset'), 'success')
  }

  const saveHomeLayoutEdit = () => {
    const nextLayout = cloneWorkspaceLayout(uiSettings.workspaceLayout)
    nextLayout.home.widgetsOrder = [...draftHomeWidgetsOrder.value]
    nextLayout.home.moduleOrder = [...draftHomeModuleOrder.value]
    uiSettings.workspaceLayout = nextLayout
    flushUiSettings()
    stopHomeLayoutDrag()
    isHomeLayoutEditing.value = false
    showToast(t('home.layout.saved'), 'success')
  }

  const handleHomeDragStart = ({ section, id }: { section?: string; id?: string }) => {
    activeHomeDragSection.value = String(section || '')
    hoverLayoutKey.value = String(id || '')
    homeDragAnchors = captureLayoutSlotAnchors(homeWorkspaceRef.value, String(section || ''))
    homeDragTargetIndex = homeDragAnchors.find((item) => item.id === String(id || ''))?.index ?? -1
  }

  const reorderDraftHomeLayout = (section: string, activeKey: string, targetIndex: number) => {
    if (!activeKey || !Number.isFinite(Number(targetIndex))) return
    if (section === 'widgets') {
      draftHomeWidgetsOrder.value = moveLayoutItemToIndex(
        draftHomeWidgetsOrder.value,
        activeKey,
        targetIndex
      )
      return
    }
    draftHomeModuleOrder.value = moveLayoutItemToIndex(
      draftHomeModuleOrder.value,
      activeKey,
      targetIndex
    )
  }

  const handleHomeDragMove = ({
    id,
    section,
    point
  }: {
    id?: string
    section?: string
    point?: { x: number; y: number }
  }) => {
    if (!isHomeLayoutEditing.value) return
    const activeId = String(id || '').trim()
    const activeSection = String(section || '').trim()
    if (!activeId || !point || activeSection !== activeHomeDragSection.value) return
    const target = resolveLayoutSlotTarget(homeDragAnchors, point)
    if (!target || homeDragTargetIndex === target.index) return
    spawnHomeCollisionFx(activeSection, activeId, target)
    homeDragTargetIndex = target.index
    hoverLayoutKey.value = target.id
    reorderDraftHomeLayout(activeSection, activeId, target.index)
  }

  const clearHomeLayoutLongPress = () => {
    if (homeLayoutLongPressTimer) {
      window.clearTimeout(homeLayoutLongPressTimer)
      homeLayoutLongPressTimer = null
    }
  }

  const isTouchPointerEvent = (event: any) =>
    String(event?.pointerType || '').toLowerCase() === 'touch'

  const handleHomeLayoutPressStart = (event: any) => {
    if (isHomeLayoutEditing.value) return
    if (!isTouchPointerEvent(event)) return
    clearHomeLayoutLongPress()
    homeLayoutPointerStart = { x: Number(event.clientX || 0), y: Number(event.clientY || 0) }
    homeLayoutLongPressTimer = window.setTimeout(() => {
      suppressModuleClickUntil = Date.now() + 420
      enterHomeLayoutEdit()
      clearHomeLayoutLongPress()
    }, HOME_LAYOUT_LONG_PRESS_MS)
  }

  const handleHomeLayoutPressMove = (event: any) => {
    if (!homeLayoutLongPressTimer || !isTouchPointerEvent(event)) return
    const deltaX = Math.abs(Number(event.clientX || 0) - homeLayoutPointerStart.x)
    const deltaY = Math.abs(Number(event.clientY || 0) - homeLayoutPointerStart.y)
    if (deltaX > HOME_LAYOUT_LONG_PRESS_DISTANCE || deltaY > HOME_LAYOUT_LONG_PRESS_DISTANCE) {
      clearHomeLayoutLongPress()
    }
  }

  const handleHomeLayoutPressEnd = () => {
    clearHomeLayoutLongPress()
  }

  const isModuleClickSuppressed = () => Date.now() < suppressModuleClickUntil

  return {
    homeWorkspaceRef,
    isHomeLayoutEditing,
    draftHomeWidgetsOrder,
    draftHomeModuleOrder,
    activeHomeDragSection,
    hoverLayoutKey,
    homeCollisionFx,
    orderedModules,
    displayModules,
    homeWidgetOrder,
    syncHomeLayoutDraft,
    getModuleCardStyle,
    stopHomeCollisionFxLoop,
    stopHomeLayoutDrag,
    enterHomeLayoutEdit,
    cancelHomeLayoutEdit,
    resetHomeLayoutEdit,
    saveHomeLayoutEdit,
    handleHomeDragStart,
    handleHomeDragMove,
    clearHomeLayoutLongPress,
    handleHomeLayoutPressStart,
    handleHomeLayoutPressMove,
    handleHomeLayoutPressEnd,
    isModuleClickSuppressed
  }
}
