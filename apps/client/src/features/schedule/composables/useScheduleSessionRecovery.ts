import { watch, type Ref } from 'vue'

interface ScheduleSessionRecoveryOptions {
  loading: Readonly<Ref<boolean>>
  isOnline: () => boolean
  needsRefresh: (wasOffline: boolean) => boolean
  refresh: () => void
}

export function useScheduleSessionRecovery({
  loading,
  isOnline,
  needsRefresh,
  refresh
}: ScheduleSessionRecoveryOptions) {
  let wasOfflineWhenDeactivated: boolean | null = null
  let pendingForceWhenDeactivated = false
  let pending: { force: boolean; wasOffline: boolean } | null = null

  const flushPendingRecovery = () => {
    if (!pending || loading.value || !isOnline()) return
    const { force, wasOffline } = pending
    pending = null
    if (force || needsRefresh(wasOffline)) refresh()
  }

  // 先让在途请求提交结果，再决定是否补刷。停用时取消排队，防止后台请求和切号串扰。
  watch([loading, isOnline], flushPendingRecovery)

  const activate = () => {
    if (wasOfflineWhenDeactivated === null) return
    pending = { force: pendingForceWhenDeactivated, wasOffline: wasOfflineWhenDeactivated }
    wasOfflineWhenDeactivated = null
    pendingForceWhenDeactivated = false
    flushPendingRecovery()
  }

  const deactivate = () => {
    wasOfflineWhenDeactivated = pending?.wasOffline === true || !isOnline()
    pendingForceWhenDeactivated = pending?.force === true
    pending = null
  }

  const notifyOnline = () => {
    if (wasOfflineWhenDeactivated !== null) return
    pending = { force: true, wasOffline: false }
    flushPendingRecovery()
  }

  return { activate, deactivate, notifyOnline }
}
