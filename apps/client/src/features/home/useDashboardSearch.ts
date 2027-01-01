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
import { buildHomeSearchSections } from '../../utils/home_search.js'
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
  const homeSearchHasQuery = computed(() => homeSearchQuery.value.trim().length > 0)
  const pickedResult = ref('')

  useVisualViewportInsets(homeSearchOverlayRef)
  watch(homeSearchQuery, () => {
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
  const homeSearchSections = computed(() =>
    buildHomeSearchSections({
      query: homeSearchQuery.value,
      modules: catalog.value,
      recommendedApps: visibleRecommendedApps.value,
      courses: indexedCourses.value,
      notices: indexedNotices.value,
      sectionNames: {
        services: t('home.search.services'),
        apps: t('home.search.apps'),
        courses: t('home.search.courses'),
        notices: t('home.search.notices')
      }
    })
  )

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
    homeSearchQuery.value = ''
  }

  useModalOverlay(showHomeSearch, closeHomeSearch, '.home-search-sheet')
  useSearchShortcut(openHomeSearch)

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
    homeSearchInputRef,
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
