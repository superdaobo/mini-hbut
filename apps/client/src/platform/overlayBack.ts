import { detectRuntime, isAndroidLike } from './runtime'

type Subscription = { unregister(): Promise<void> }

let users = 0
let listener: Subscription | undefined
let updating = false

/**
 * On Android an empty WebView history finishes the Activity without popstate
 * or CloseRequested. Borrow the hardware Back button only while a sheet is
 * open. With no sheets, keep native navigation and task behaviour untouched.
 */
async function syncListener() {
  if (updating) return
  updating = true
  try {
    // A sheet may close or be replaced while either IPC is in flight.
    while (!!users !== !!listener) {
      if (listener) {
        await listener.unregister()
        listener = undefined
      } else {
        const { onBackButtonPress } = await import('@tauri-apps/api/app')
        if (!users) break
        listener = await onBackButtonPress(() => {
          if (users) window.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true }))
        })
      }
    }
  } catch {
    // Older shells may not have the plugin. Keep popstate and Escape working.
    console.warn('[Navigation] 无法更新 Android 弹层返回监听')
  } finally {
    updating = false
  }
}

export function retainOverlayBack() {
  if (typeof window === 'undefined' || detectRuntime() !== 'tauri' || !isAndroidLike()) return () => {}
  let released = false
  users++
  void syncListener()
  return () => {
    if (released) return
    released = true
    users--
    void syncListener()
  }
}
