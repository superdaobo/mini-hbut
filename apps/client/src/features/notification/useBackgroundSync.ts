import { inject, onBeforeUnmount, provide, shallowRef, watch, type InjectionKey, type ShallowRef } from 'vue'
import { getRuntime, platformBridge } from '../../platform'
import { isMobileLike } from '../../platform/runtime'
import type { BackgroundCheckState } from '../../platform/types'
import { getNotifySettings } from '../../utils/notify_center_util'
import { createBackgroundSync, type BackgroundSession } from './backgroundSync'

interface BackgroundActions {
  state: ShallowRef<BackgroundCheckState | null>
  preferencesChanged: () => Promise<void>
  refresh: () => Promise<void>
}
const backgroundKey: InjectionKey<BackgroundActions> = Symbol('native-background')

/** Created once at the app root; never create a competing scheduler in a cached view. */
export const provideBackgroundSync = (session: () => BackgroundSession) => {
  const state = shallowRef<BackgroundCheckState | null>(null)
  const mobile = getRuntime() === 'tauri' && isMobileLike()
  const sync = createBackgroundSync(platformBridge, getNotifySettings, value => { state.value = value })
  let active = false
  const update = async (preferencesChanged = false) => {
    if (active && mobile) await sync.sync(session(), preferencesChanged)
  }
  provide(backgroundKey, {
    state,
    preferencesChanged: () => update(true),
    refresh: sync.refresh
  })
  if (mobile) watch(session, () => { void update() }, { flush: 'post' })
  onBeforeUnmount(() => {
    active = false
    sync.dispose()
  })
  return () => {
    active = true
    void update()
  }
}

export const useBackgroundSync = () => inject(backgroundKey, null)
