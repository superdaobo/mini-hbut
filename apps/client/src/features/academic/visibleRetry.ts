/** One pending retry per view. Wake on return to the foreground or a network change. */
export function createVisibleRetry(firstDelay: number, retry: () => void) {
  let delay = firstDelay
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const canRun = () => (typeof document === 'undefined' || !document.hidden)
    && (typeof navigator === 'undefined' || navigator.onLine !== false)

  function pause() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function clear(reset = true) {
    pause()
    if (reset) delay = firstDelay
    if (!pending) return
    pending = false
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onChange)
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', onChange)
      window.removeEventListener('online', onChange)
    }
  }

  function onChange() {
    if (!pending) return
    if (!canRun()) return pause()
    clear(false)
    delay = Math.min(delay * 2, 60_000)
    retry()
  }

  function schedule() {
    if (pending) return
    pending = true
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onChange)
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', onChange)
      window.addEventListener('online', onChange)
    }
    if (canRun()) timer = setTimeout(onChange, delay)
  }

  return { clear, schedule }
}
