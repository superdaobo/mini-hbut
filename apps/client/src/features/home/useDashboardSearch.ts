/**
 * 首页统一搜索浮层组合式函数（聚合模块服务、推荐应用、本周课程与公告）。
 * 从 Dashboard.vue 抽离以保持首页组件精简清晰。
 */
import { computed, nextTick, ref, type ComputedRef, type Ref } from 'vue'
import { buildHomeSearchSections } from '../../utils/home_search.js'
import {
  buildHomeSearchSuggestionItems,
  resolveHomeSearchIconClass,
  resolveHomeSearchItemIcon
} from './dashboardSearchHelpers.js'

export interface DashboardSearchOptions {
  modules: ComputedRef<any[]>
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
  onNavigateSchedule: () => void
  onNavigateModule: (target: string) => void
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
  const homeSearchHasQuery = computed(() => homeSearchQuery.value.trim().length > 0)

  const homeSearchSections = computed(() =>
    buildHomeSearchSections({
      query: homeSearchQuery.value,
      modules: modules.value,
      recommendedApps: visibleRecommendedApps.value,
      courses: homeSearchCourses.value,
      notices: allNotices.value.map((notice) => ({
        ...notice,
        summary: noticeSummary(notice)
      }))
    })
  )

  const homeSearchSuggestions = computed(() =>
    buildHomeSearchSuggestionItems(quickEntryItems.value, t)
  )

  const openHomeSearch = async () => {
    showHomeSearch.value = true
    await nextTick()
    homeSearchInputRef.value?.focus?.()
  }

  const closeHomeSearch = () => {
    showHomeSearch.value = false
    homeSearchQuery.value = ''
  }

  const clearHomeSearchQuery = async () => {
    homeSearchQuery.value = ''
    await nextTick()
    homeSearchInputRef.value?.focus?.()
  }

  const getHomeSearchItemIcon = (item: any) =>
    resolveHomeSearchItemIcon(item, featureIcons.value, quickEntryMeta.value)

  const getHomeSearchIconClass = (item: any) =>
    resolveHomeSearchIconClass(item, quickEntryMeta.value)

  const selectHomeSearchItem = (item: any) => {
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
      onNavigateSchedule()
      return
    }
    onNavigateModule(target)
  }

  const selectFirstHomeSearchItem = () => {
    const firstResult = homeSearchSections.value[0]?.items?.[0]
    const firstSuggestion = homeSearchSuggestions.value[0]
    selectHomeSearchItem(firstResult || firstSuggestion)
  }

  const handleHomeSearchKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeHomeSearch()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      selectFirstHomeSearchItem()
    }
  }

  return {
    showHomeSearch,
    homeSearchQuery,
    homeSearchInputRef,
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
