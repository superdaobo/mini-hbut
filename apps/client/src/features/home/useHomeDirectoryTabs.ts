import { computed, nextTick, ref, useId, watch, type Ref } from 'vue'

const HOME_FEATURE_TAB_KEY = 'hbu_home_feature_tab'
const LEGACY_TITLES = new Map([
  ['教务服务', 'home.cat.academic'], ['学习通', 'home.cat.chaoxing'],
  ['一码通', 'home.cat.yimatong'], ['资源', 'home.cat.resource']
])

function storedTitle() {
  try {
    const title = localStorage.getItem(HOME_FEATURE_TAB_KEY) || ''
    return LEGACY_TITLES.get(title) || title || 'home.cat.academic'
  } catch {
    return 'home.cat.academic'
  }
}

// 只在标签栏内水平滚动。scrollIntoView 还会移动首页及其外层滚动容器。
function revealTab(strip: HTMLElement, tab: HTMLElement) {
  const box = strip.getBoundingClientRect()
  const item = tab.getBoundingClientRect()
  if (item.left < box.left) strip.scrollLeft += item.left - box.left
  else if (item.right > box.right) strip.scrollLeft += item.right - box.right
}

const readHomeShellScrollTop = (shell?: Element | null) => shell ? Math.max(0, shell.scrollTop) : null

function restoreHomeShellScrollTop(shell: Element, top: number) {
  shell.scrollTop = Math.min(top, Math.max(0, shell.scrollHeight - shell.clientHeight))
}

type Category<Module> = { title: string; modules: Module[] }
const FEATURE_GRID_COLS = 4

/** 分类先由首页按身份和功能权限过滤。此处只处理可见分类、持久化和焦点。 */
export function useHomeDirectoryTabs<Module>(
  categories: Readonly<Ref<Category<Module>[]>>,
  wide: Readonly<Ref<boolean>>
) {
  const activeFeatureTab = ref(storedTitle())
  const tabStrip = ref<HTMLElement | null>(null)
  const featurePanelId = 'home-directory-' + useId()
  const featureTabId = (index: number) => featurePanelId + '-tab-' + index
  const activeIndex = computed(() => Math.max(0, categories.value.findIndex(c => c.title === activeFeatureTab.value)))
  const featureTabModules = computed(() => categories.value[activeIndex.value]?.modules || [])
  const activeTabId = computed(() => featureTabId(activeIndex.value))

  function persistHomeFeatureTab() {
    try { localStorage.setItem(HOME_FEATURE_TAB_KEY, activeFeatureTab.value) }
    catch { /* A disabled store must not block navigation. */ }
  }

  watch(categories, visible => {
    if (!visible.length || visible.some(c => c.title === activeFeatureTab.value)) return
    activeFeatureTab.value = visible[0].title
    persistHomeFeatureTab()
  }, { immediate: true })

  watch([tabStrip, activeIndex, wide], () => {
    const strip = tabStrip.value
    const selected = strip?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (strip && selected) revealTab(strip, selected)
  }, { flush: 'post' })

  // 与 Dashboard.scoped.css 的四列和六列保持一致，最满分类为宫格预留高度。
  const featureGridMaxRows = computed(() => {
    const count = Math.max(1, ...categories.value.map(c => c.modules.length))
    return Math.ceil(count / (wide.value ? 6 : FEATURE_GRID_COLS))
  })
  const featureGridMinHeightPx = computed(() => {
    const rows = featureGridMaxRows.value
    return rows * 74 + (rows - 1) * 24
  })
  const featureGridStyle = computed(() => ({ minHeight: featureGridMinHeightPx.value + 'px' }))

  function setActiveFeatureTab(title: string) {
    if (title === activeFeatureTab.value) return persistHomeFeatureTab()
    if (!categories.value.some(c => c.title === title)) return
    const shell = tabStrip.value?.closest('.app-shell')
    const top = readHomeShellScrollTop(shell)
    activeFeatureTab.value = title
    persistHomeFeatureTab()
    if (!shell || top === null) return
    nextTick(() => {
      if (activeFeatureTab.value !== title || !shell.contains(tabStrip.value)) return
      restoreHomeShellScrollTop(shell, top)
    })
  }

  function onFeatureTabKeydown(event: KeyboardEvent) {
    const strip = tabStrip.value
    if (!strip || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
    const count = categories.value.length
    if (!count) return
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (activeIndex.value + count - 1) % count; break
      case 'ArrowRight': next = (activeIndex.value + 1) % count; break
      case 'Home': next = 0; break
      case 'End': next = count - 1; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    setActiveFeatureTab(categories.value[next].title)
    strip.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus({ preventScroll: true })
  }

  return {
    activeFeatureTab, persistHomeFeatureTab, setActiveFeatureTab, featureGridStyle, featureTabModules,
    featurePanelId, featureTabId, activeTabId, tabStrip, onFeatureTabKeydown
  }
}
