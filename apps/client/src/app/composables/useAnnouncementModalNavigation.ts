import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { HOME_NOTICE_OPENED_EVENT } from '../../utils/home_notice_constants'
import { retainOverlayBack } from '../../platform/overlayBack'

/**
 * #1089：公告来源导航。一级列表在全屏详情背后继续挂载，
 * Back 保留列表位置，Close 结束整个通知中心交互。
 */
export function useAnnouncementModalNavigation(options: {
  showAnnouncementModal: { value: boolean }
  openAnnouncement: (notice: unknown) => void
  closeAnnouncement: () => void
}) {
  const announcementFromHomePanel = ref(false)

  const handleDashboardAnnouncementOpen = (notice: unknown, context?: { fromPanel?: boolean }) => {
    announcementFromHomePanel.value = context?.fromPanel === true
    options.openAnnouncement(notice)
    // 搜索与铃铛交汇于此；仅在详情确实打开后通知首页，不干预强确认或返回栈。
    if (options.showAnnouncementModal.value && notice && typeof notice === 'object') {
      window.dispatchEvent(new CustomEvent(HOME_NOTICE_OPENED_EVENT, { detail: notice }))
    }
  }
  const handleAnnouncementBack = () => {
    options.closeAnnouncement()
    announcementFromHomePanel.value = false
  }
  const handleAnnouncementDismiss = () => {
    const dismissHomePanel = announcementFromHomePanel.value
    options.closeAnnouncement()
    announcementFromHomePanel.value = false
    if (dismissHomePanel) window.dispatchEvent(new Event('hbu-home-notice-dismiss'))
  }
  const handleSystemBack = (event: Event) => {
    if (event.defaultPrevented || !options.showAnnouncementModal.value) return
    event.preventDefault()
    if (announcementFromHomePanel.value) handleAnnouncementBack()
    else handleAnnouncementDismiss()
  }
  const handleAnnouncementEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !options.showAnnouncementModal.value) return
    event.preventDefault()
    event.stopImmediatePropagation()
    handleAnnouncementDismiss()
  }
  watch(() => options.showAnnouncementModal.value, (open, _, cleanup) => {
    if (open) cleanup(retainOverlayBack())
  }, { immediate: true, flush: 'sync' })
  onMounted(() => {
    window.addEventListener('keydown', handleAnnouncementEscape, true)
    window.addEventListener('hbu-overlay-back', handleSystemBack)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleAnnouncementEscape, true)
    window.removeEventListener('hbu-overlay-back', handleSystemBack)
  })

  return {
    announcementFromHomePanel,
    handleDashboardAnnouncementOpen,
    handleAnnouncementBack,
    handleAnnouncementDismiss
  }
}
