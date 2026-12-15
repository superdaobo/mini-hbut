/**
 * All outstanding academic responses belong to one login. Changing A → B → A must
 * invalidate the first A even if the adapter cannot interrupt the native command.
 */
let active: string | null = null
let generation = 0
let cancellation: AbortController | undefined

export function setAcademicAccount(studentId: unknown) {
  const next = String(studentId ?? '').trim()
  if (active === next) return
  const previous = cancellation
  active = next
  generation++
  cancellation = undefined
  previous?.abort()
}

export function captureAcademicSession(studentId: unknown) {
  const sid = String(studentId ?? '').trim()
  const start = generation
  const current = () => !!sid && start === generation && (active === null || sid === active)
  if (current() && !cancellation && typeof AbortController !== 'undefined') {
    cancellation = new AbortController()
  }
  return { current, generation: start, signal: current() ? cancellation?.signal : undefined }
}
