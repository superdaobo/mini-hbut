import { captureAcademicSession } from './academicSession'

/**
 * Independent channels let a page fetch the list of terms and the selected term in parallel.
 * Superseding a read also stops the cache layer from persisting a late native response.
 */
export function createAcademicRequests<Key extends string>(account: () => string) {
  const pending = new Map<Key, () => void>()
  let disposed = false

  function cancel(key: Key) {
    pending.get(key)?.()
  }

  function begin(key: Key) {
    cancel(key)
    const sid = account()
    const session = captureAcademicSession(sid)
    if (disposed || !session.current()) return { current: () => false, signal: undefined }
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    const invalidate = () => {
      session.signal?.removeEventListener('abort', invalidate)
      pending.delete(key)
      controller?.abort()
    }
    pending.set(key, invalidate)
    session.signal?.addEventListener('abort', invalidate, { once: true })
    return {
      signal: controller?.signal,
      current: () => pending.get(key) === invalidate && sid === account() && session.current()
    }
  }

  function clear() {
    for (const invalidate of [...pending.values()]) invalidate()
  }

  function dispose() {
    disposed = true
    clear()
  }

  return { begin, cancel, clear, dispose }
}
