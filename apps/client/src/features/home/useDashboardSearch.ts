/**
 * 首页统一搜索浮层组合式函数（聚合模块服务、推荐应用、本周课程与公告）。
 * 从 Dashboard.vue 抽离以保持首页组件精简清晰。
 */
import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue'
import { localizeSearchCatalog, type HomeEntry } from './homeCatalog'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { useVisualViewportInsets } from '../../composables/useVisualViewportInsets'
import { useSearchShortcut } from './useSearchShortcut'
import type { HomeAnswer } from './homeAnswers'
import { buildHomeSearchSections, type SearchLayer } from '../../utils/home_search.js'
import {
  buildHomeSearchSuggestionItems,
  resolveHomeSearchIconClass,
  resolveHomeSearchItemIcon
} from './dashboardSearchHelpers.js'

export interface DashboardSearchOptions {
  modules: ComputedRef<HomeEntry[]>
  visibleRecommendedApps: Ref<any[]>
  homeSearchCourses: Ref<any[]>
  allNotices: ComputedRef<any[]>
  noticeSummary: (notice: any) => string
  quickEntryItems: ComputedRef<any[]>
  quickEntryMeta: ComputedRef<Record<string, any>>
  featureIcons: ComputedRef<Record<string, any>>
  t: (key: string) => string
  onSelectRecommendedApp: (raw: any) => void
  onOpenNotice: (raw: any) => void
  onNavigateSchedule: (slot?: HomeAnswer['scheduleTarget']) => void
  onNavigateModule: (target: string, taskList?: HomeAnswer['taskList']) => void
}

export function useDashboardSearch(options: DashboardSearchOptions) {
  const {
    modules,
    visibleRecommendedApps,
    homeSearchCourses,
    allNotices,
    noticeSummary,
    quickEntryItems,
    quickEntryMeta,
    featureIcons,
    t,
    onSelectRecommendedApp,
    onOpenNotice,
    onNavigateSchedule,
    onNavigateModule
  } = options

  const showHomeSearch = ref(false)
  const homeSearchQuery = ref('')
  const homeSearchInputRef = ref<HTMLInputElement | null>(null)
  const homeSearchOverlayRef = ref<HTMLElement | null>(null)
  const homeSearchContentRef = ref<HTMLElement | null>(null)
  const searchLayer = ref<SearchLayer | null>(null)
  const searchCompact = ref(false)
  const homeSearchHasQuery = computed(() => !!searchLayer.value || !!homeSearchQuery.value.trim())
  const searchLayers = computed(() => [
    { id: 'course', icon: 'fa-book', label: t('home.search.courses'), show: !!homeSearchCourses.value.length },
    { id: 'service', icon: 'fa-th-large', label: t('home.search.services'), show: modules.value.some(m => m.enabled !== false && m.available !== false) },
    { id: 'notice', icon: 'fa-bell', label: t('home.search.notices'), show: !!allNotices.value.length },
    { id: 'recommended_app', icon: 'fa-cube', label: t('home.search.apps'),
      show: visibleRecommendedApps.value.some(a => !a?.isBuiltin && a?.appId && a.appId !== 'builtin-hbut-playground') }
  ].filter(layer => layer.show))
  const layerLabel = computed(() => searchLayer.value
    ? searchLayers.value.find(item => item.id === searchLayer.value)?.label
    : searchCompact.value ? t('home.search.short') : '')
  watch(layerLabel, label => {
    if (!label) searchLayer.value = null
  })
  const pickSearchLayer = (layer: SearchLayer | null) => {
    searchLayer.value = layer
    homeSearchInputRef.value?.focus({ preventScroll: true })
  }
  const pickedResult = ref('')

  useVisualViewportInsets(homeSearchOverlayRef)
  watch([homeSearchQuery, searchLayer], () => {
    pickedResult.value = ''
    // A previous long result list should never hide the next direct answer.
    if (homeSearchContentRef.value) homeSearchContentRef.value.scrollTop = 0
  }, { flush: 'post' })

  const catalog = computed(() => localizeSearchCatalog(modules.value, t))
  const indexedCourses = computed(() => homeSearchCourses.value.map(course => ({
    ...course, weekdayLabel: t('schedule.weekday.' + course.weekday)
  })))
  const indexedNotices = computed(() => allNotices.value.map(notice => ({
    ...notice, summary: noticeSummary(notice)
  })))
  const homeSearchSections = computed(() => {
    // No indexing or filtering while the field is empty and unscoped.
    if (!homeSearchHasQuery.value) return []
    const layer = searchLayer.value
    return buildHomeSearchSections({
      layer,
      query: homeSearchQuery.value,
      modules: catalog.value,
      recommendedApps: visibleRecommendedApps.value,
      courses: !layer || layer === 'course' ? indexedCourses.value : [],
      notices: !layer || layer === 'notice' ? indexedNotices.value : [],
      sectionNames: {
        services: t('home.search.services'),
        apps: t('home.search.apps'),
        courses: t('home.search.courses'),
        notices: t('home.search.notices')
      }
    })
  })

  // Once typing has started, narrow the same query without losing input
  // focus. Don't offer irrelevant filters, or repeat a single result group.
  const matchedLayers = computed(() => {
    if (searchLayer.value || !homeSearchQuery.value.trim() || homeSearchSections.value.length < 2) return []
    const types = homeSearchSections.value.map(section => section.items[0]?.type)
    return searchLayers.value.filter(layer => types.includes(layer.id))
  })

  const homeSearchSuggestions = computed(() =>
    buildHomeSearchSuggestionItems(quickEntryItems.value, t)
  )

  const openHomeSearch = async () => {
    showHomeSearch.value = true
    await nextTick()
    homeSearchInputRef.value?.focus?.({ preventScroll: true })
  }

  const closeHomeSearch = () => {
    pickedResult.value = ''
    showHomeSearch.value = false
    searchLayer.value = null
    homeSearchQuery.value = ''
  }

  useModalOverlay(showHomeSearch, closeHomeSearch, '.home-search-sheet')
  useSearchShortcut(openHomeSearch)

  // Android keyboards can leave a whole word in composition until space
  // or Enter. Show local matches for what is visible, without committing
  // that word or navigating away while the IME still owns the keystroke.
  const updateHomeSearchQuery = (event: Event) => {
    const input = homeSearchInputRef.value
    if (showHomeSearch.value && input === event.currentTarget && input) homeSearchQuery.value = input.value
  }

  const clearHomeSearchQuery = async () => {
    homeSearchQuery.value = ''
    await nextTick()
    homeSearchInputRef.value?.focus?.({ preventScroll: true })
  }

  const getHomeSearchItemIcon = (item: any) =>
    resolveHomeSearchItemIcon(item, featureIcons.value, quickEntryMeta.value)

  const getHomeSearchIconClass = (item: any) =>
    resolveHomeSearchIconClass(item, quickEntryMeta.value)

  const selectHomeSearchItem = (item: any, taskList?: HomeAnswer['taskList']) => {
    if (!item) return
    const target = item.target || item.id
    closeHomeSearch()
    if (item.type === 'recommended_app') {
      onSelectRecommendedApp(item.raw)
      return
    }
    if (item.type === 'notice') {
      onOpenNotice(item.raw)
      return
    }
    if (target === 'schedule') {
      onNavigateSchedule(item.scheduleTarget)
      return
    }
    onNavigateModule(target, taskList)
  }

  const selectFirstHomeSearchItem = () => {
    const firstResult = homeSearchSections.value[0]?.items?.[0]
    if (homeSearchHasQuery.value) selectHomeSearchItem(firstResult)
  }

  const handleHomeSearchKeydown = (event: KeyboardEvent, answer?: HomeAnswer | null, browseResults = false) => {
    // 中文输入法确认候选词时会发送 Enter，不能同时跳转。
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Backspace' && !homeSearchQuery.value && searchLayer.value) {
      event.preventDefault()
      pickSearchLayer(null)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeHomeSearch()
      return
    }
    const results = homeSearchContentRef.value
    if (browseResults && results && (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
        !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      // 保留输入法和光标，只移动候选项。成绩可见性和计划按钮仍用 Tab 访问。
      const items = Array.from(results.querySelectorAll<HTMLElement>('.answer-open, .home-search-item'))
      if (!items.length) return
      event.preventDefault()
      const index = items.findIndex(row => row.id === pickedResult.value)
      const next = event.key === 'ArrowDown'
        ? (index + 1) % items.length
        : (index < 1 ? items.length - 1 : index - 1)
      pickedResult.value = items[next].id
      items[next].scrollIntoView({ block: 'nearest' })
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const selected = results?.querySelector<HTMLButtonElement>('.answer-open[data-picked], .home-search-item[data-picked]')
      if (selected && selected.id === pickedResult.value) {
        selected.click()
        return
      }
      if (answer?.target && homeSearchHasQuery.value) {
        selectHomeSearchItem(answer, answer.taskList)
        return
      }
      selectFirstHomeSearchItem()
    }
  }

  return {
    showHomeSearch,
    pickedResult,
    homeSearchQuery,
    searchLayer, searchLayers, matchedLayers, pickSearchLayer, layerLabel, searchCompact,
    homeSearchInputRef,
    updateHomeSearchQuery,
    homeSearchOverlayRef,
    homeSearchContentRef,
    homeSearchHasQuery,
    homeSearchSections,
    homeSearchSuggestions,
    openHomeSearch,
    closeHomeSearch,
    clearHomeSearchQuery,
    getHomeSearchItemIcon,
    getHomeSearchIconClass,
    selectHomeSearchItem,
    selectFirstHomeSearchItem,
    handleHomeSearchKeydown
  }
}
