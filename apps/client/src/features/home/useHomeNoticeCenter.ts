/**
 * #1089：将首页通知浮层交互从 Dashboard 大组件抽出，保持首页体积守卫与状态隔离。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { buildHomeNoticeEntries, loadNoticePreviewSanitizer, type HomeNoticeEntry } from '../../utils/home_notice_center'
import {
  createHomeNoticeReads, findOpenedHomeNotice, homeNoticeFingerprint,
  HOME_NOTICE_OPENED_EVENT, HOME_NOTICE_READ_KEY
} from '../../utils/home_notice_read'

export const HOME_NOTICE_DISMISS_EVENT = 'hbu-home-notice-dismiss'

export function useHomeNoticeCenter(
  props: { confirmNotices: unknown[]; pinnedNotices: unknown[]; noticeList: unknown[]; tickerNotices: unknown[] },
  emit: (event: string, ...args: unknown[]) => void,
  sessionStatusVisual: { value: string },
  sessionDetailOpen: { value: boolean }
) {
  const homeNoticePanelOpen = ref(false)
  const noticeTrigger = ref<HTMLElement | null>(null)
  const homeNoticePanelStyle = ref<Record<string, string>>({})
  const reads = createHomeNoticeReads()
  const catalog = computed(() => buildHomeNoticeEntries({
    confirm: props.confirmNotices,
    pinned: props.pinnedNotices,
    list: props.noticeList,
    ticker: props.tickerNotices
  }).map(entry => ({ ...entry, fingerprint: homeNoticeFingerprint(entry) })))
  const versions = computed(() => catalog.value.map(entry => entry.fingerprint))
  watch(versions, reads.setVisible, { immediate: true })
  const markAllRead = () => reads.mark(versions.value)
  const sanitize = shallowRef<((html: string) => string) | null>(null)
  let loadingPreview = false
  watch(homeNoticePanelOpen, async open => {
    if (!open || sanitize.value || loadingPreview) return
    loadingPreview = true
    try { sanitize.value = await loadNoticePreviewSanitizer() }
    catch { /* 离线或分块加载失败时使用 Vue 纯文本插值；下次打开可重试。 */ }
    finally { loadingPreview = false }
  })
  const previews = computed(() => catalog.value.map(entry => ({
    ...entry, summaryHtml: sanitize.value?.(entry.summaryHtml) || ''
  })))
  const homeNoticeEntries = computed(() => {
    const items = previews.value.map(entry => ({ ...entry, isRead: reads.has(entry.fingerprint) }))
    return { items, hasUnreadHomeNotices: items.some(entry => !entry.isRead), markAllRead }
  })
  const onDetailOpened = (event: Event) => {
    const entry = findOpenedHomeNotice(catalog.value, (event as CustomEvent<unknown>).detail)
    if (entry) reads.mark([entry.fingerprint])
  }
  const onReadStorage = (event: StorageEvent) => {
    if (!event.key || event.key === HOME_NOTICE_READ_KEY) reads.refresh()
  }

  const positionHomeNoticePanel = () => {
    const rect = noticeTrigger.value?.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(460, Math.max(240, vw - 32))
    const desiredHeight = Math.min(380, Math.max(160, vh - 80))
    const left = Math.max(16, Math.min((rect?.right ?? (vw + width) / 2) - width, vw - width - 16))
    const preferred = Math.max(16, Math.min((rect?.bottom ?? 95) + 12, vh - desiredHeight - 16))
    homeNoticePanelStyle.value = {
      left: left + 'px',
      '--notice-anchor': preferred + 'px',
      width: width + 'px'
    }
  }

  const closeHomeNoticePanel = () => {
    homeNoticePanelOpen.value = false
  }
  useModalOverlay(homeNoticePanelOpen, closeHomeNoticePanel, '.home-notice-panel')
  const toggleHomeNoticePanel = () => {
    sessionDetailOpen.value = false
    if (!homeNoticePanelOpen.value) positionHomeNoticePanel()
    homeNoticePanelOpen.value = !homeNoticePanelOpen.value
  }
  const onSessionStatusClick = () => {
    closeHomeNoticePanel()
    sessionDetailOpen.value = sessionStatusVisual.value !== 'green' && !sessionDetailOpen.value
  }
  const openHomeNotice = (entry: HomeNoticeEntry) => {
    emit('open-notice', entry.raw, { fromPanel: true })
  }
  const handleViewportChange = () => {
    if (homeNoticePanelOpen.value) positionHomeNoticePanel()
  }

  watch(() => sessionStatusVisual.value, (tone) => {
    if (tone === 'green') sessionDetailOpen.value = false
  })

  const detachNoticeListeners = () => {
    window.removeEventListener('storage', onReadStorage)
    window.removeEventListener(HOME_NOTICE_OPENED_EVENT, onDetailOpened)
    window.removeEventListener('resize', handleViewportChange)
    window.removeEventListener(HOME_NOTICE_DISMISS_EVENT, closeHomeNoticePanel)
  }

  const attachNoticeListeners = () => {
    detachNoticeListeners()
    reads.refresh()
    window.addEventListener('storage', onReadStorage)
    window.addEventListener(HOME_NOTICE_OPENED_EVENT, onDetailOpened)
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener(HOME_NOTICE_DISMISS_EVENT, closeHomeNoticePanel)
  }

  onMounted(attachNoticeListeners)
  onActivated(attachNoticeListeners)
  onDeactivated(() => {
    closeHomeNoticePanel()
    detachNoticeListeners()
  })
  onBeforeUnmount(detachNoticeListeners)

  return {
    homeNoticePanelOpen,
    noticeTrigger,
    homeNoticePanelStyle,
    homeNoticeEntries,
    toggleHomeNoticePanel,
    onSessionStatusClick,
    openHomeNotice,
    closeHomeNoticePanel
  }
}
