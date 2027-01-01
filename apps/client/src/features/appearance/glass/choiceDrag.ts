import { trackGesture } from './trackGesture'

// The renderer handles its own lens. While it is unavailable, move a single
// CSS highlight without rerendering the view or committing on pointermove.
export function attachChoiceDrag(host: HTMLElement) {
  return trackGesture(host, (start, bounds) => {
    const origin = start.target instanceof Element && start.target.closest<HTMLButtonElement>('button:enabled')
    if (!origin || origin.parentElement !== host) return
    const options = Array.from(host.querySelectorAll<HTMLButtonElement>(':scope > button[role=radio]'),
      button => ({ button, box: button.getBoundingClientRect() }))
    if (options.length < 2) return
    const first = options[0].box
    const last = options[options.length - 1].box
    if (last.left < first.right || last.top >= first.bottom) return
    let dragging = false
    let vertical = false
    const move = (event: PointerEvent) => {
      if (vertical) return
      if (!dragging) {
        const x = Math.abs(event.clientX - start.clientX)
        const y = Math.abs(event.clientY - start.clientY)
        if (Math.max(x, y) < 6) return
        if (y > x) { vertical = true; return }
        dragging = true
        host.setAttribute('data-glass-traveling', '')
        host.style.setProperty('--slide-w', first.width + 'px')
        host.style.setProperty('--slide-h', first.height + 'px')
        host.style.setProperty('--slide-y', first.top - bounds.top + 'px')
      }
      const left = Math.max(first.left, Math.min(last.right - first.width, event.clientX - first.width / 2))
      host.style.setProperty('--slide-x', left - bounds.left + 'px')
    }
    return {
      move,
      finish(end) {
        if (end) move(end)
        if (!dragging) {
          if (vertical) return true
          // After a flick, Android can send a quick follow-up tap with no
          // compatibility click. Handle this tap once, leave mouse and keys native.
          if (!end || end.pointerType !== 'touch' || end.defaultPrevented ||
              end.timeStamp - start.timeStamp > 500 || origin.parentElement !== host) return false
          origin.click()
          return true
        }
        host.removeAttribute('data-glass-traveling')
        for (const key of ['x', 'y', 'w', 'h']) host.style.removeProperty('--slide-' + key)
        if (end && end.clientX >= bounds.left && end.clientX <= bounds.right) {
          const next = options.find(({ box }) => end.clientX >= box.left && end.clientX <= box.right)?.button
          if (next?.parentElement === host && next.getAttribute('aria-checked') !== 'true') next.click()
        }
        return true
      }
    }
  })
}
