/**
 * #1089：将首页通知浮层交互从 Dashboard 大组件抽出，保持首页体积守卫与状态隔离。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { buildHomeNoticeEntries, type HomeNoticeEntry } from '../../utils/home_notice_center'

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
  const homeNoticeEntries = computed(() => buildHomeNoticeEntries({
    confirm: props.confirmNotices,
    pinned: props.pinnedNotices,
    list: props.noticeList,
    ticker: props.tickerNotices
  }))

  const positionHomeNoticePanel = () => {
    const rect = noticeTrigger.value?.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(460, Math.max(240, vw - 32))
    const desiredHeight = Math.min(380, Math.max(160, vh - 80))
    const left = Math.max(16, Math.min((rect?.right ?? (vw + width) / 2) - width, vw - width - 16))
    const top = Math.max(16, Math.min((rect?.bottom ?? 95) + 12, vh - desiredHeight - 16))
    homeNoticePanelStyle.value = {
      left: left + 'px',
      top: top + 'px',
      width: width + 'px',
      height: Math.min(380, Math.max(100, vh - top - 16)) + 'px',
      maxHeight: Math.max(100, vh - top - 16) + 'px'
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
    window.removeEventListener('resize', handleViewportChange)
    window.removeEventListener(HOME_NOTICE_DISMISS_EVENT, closeHomeNoticePanel)
  }

  const attachNoticeListeners = () => {
    detachNoticeListeners()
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
