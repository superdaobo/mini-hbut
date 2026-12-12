import { detectRuntime, isMobileLike } from '../platform/runtime'
import type { NightModePreference } from './night_mode'

// Native writes finish asynchronously. Keep the last pending choice so a slow
// previous write cannot win after the user has already made a new choice.
export function createWidgetWriter<T extends string>(write: (value: T) => Promise<void>) {
  let pending: T | undefined
  let busy = false
  return async (value: T) => {
    if (typeof window === 'undefined' || !isMobileLike() || detectRuntime() === 'web') return
    pending = value
    if (busy) return
    busy = true
    try {
      while (pending !== undefined) {
        const next = pending
        pending = undefined
        // The bridge logs platform failures. A missing lazy chunk should not
        // prevent the next change or block the app from updating its own UI.
        try { await write(next) } catch { /* optional widget integration */ }
      }
    } finally {
      busy = false
    }
  }
}

export const syncWidgetThemeColor = createWidgetWriter<string>(async color => {
  const bridge = await import('./widget_bridge')
  await bridge.writeWidgetThemeColor(color)
})
export const syncWidgetThemeMode = createWidgetWriter<NightModePreference>(async mode => {
  const bridge = await import('./widget_bridge')
  await bridge.writeWidgetThemeMode(mode)
})
