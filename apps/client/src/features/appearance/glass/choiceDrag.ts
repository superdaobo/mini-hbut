import { watch, type Ref } from 'vue'
import { choiceLens } from './choiceLens'
import { trackGesture } from './trackGesture'

// The renderer handles its own lens. While it is unavailable, move a single
// CSS highlight without rerendering the view or committing on pointermove.
export function attachChoiceDrag(host: HTMLElement, selected: Ref<string>, pace: () => number) {
  const lens = choiceLens(host, pace)
  const active = () => host.querySelector<HTMLButtonElement>(':scope > button[aria-checked="true"]')
  let previous = active()
  const stop = watch(selected, () => {
    const next = active()
    if (next && previous) lens.move(previous, next)
    else lens.release()
    previous = next
  }, { flush: 'post' })

  const detach = trackGesture(host, (start, bounds) => {
    const origin = start.target instanceof Element && start.target.closest<HTMLButtonElement>('button:enabled')
    if (!origin || origin.parentElement !== host) return
    const options = Array.from(host.querySelectorAll<HTMLButtonElement>(':scope > button[role=radio]'),
      button => ({ button, box: button.getBoundingClientRect() }))
    if (options.length < 2) return
    const first = options[0].box
    const last = options[options.length - 1].box
    if (last.left < first.right || last.top >= first.bottom) return
    const source = active() ?? origin
    const offset = bounds.left + host.clientLeft - host.scrollLeft
    let dragging = false
    let vertical = false
    // 选中项原地浮起，按住其他项 100ms 才拾取。快点和纵向滚动保持原有语义。
    const pickUp = () => {
      if (!dragging && !vertical && origin.parentElement === host) {
        lens.move(origin, origin, origin.offsetLeft + origin.offsetWidth / 2)
      }
    }
    const timer = source === origin ? 0 : window.setTimeout(pickUp, 100)
    if (source === origin) pickUp()
    const move = (event: PointerEvent) => {
      if (vertical) return
      if (!dragging) {
        const x = Math.abs(event.clientX - start.clientX)
        const y = Math.abs(event.clientY - start.clientY)
        if (Math.max(x, y) < 6) return
        if (y > x) {
          vertical = true
          lens.move(source, active() ?? source)
          return
        }
        dragging = true
      }
      const point = Math.max(first.left + first.width / 2, Math.min(last.right - last.width / 2, event.clientX))
      lens.move(source, source, point - offset)
    }
    return {
      move,
      finish(end) {
        window.clearTimeout(timer)
        if (end) move(end)
        if (!dragging) {
          lens.move(source, active() ?? source)
          if (vertical) return true
          // After a flick, Android can send a quick follow-up tap with no
          // compatibility click. Handle this tap once, leave mouse and keys native.
          if (!end || end.pointerType !== 'touch' || end.defaultPrevented ||
              end.timeStamp - start.timeStamp > 500 || origin.parentElement !== host) return false
          origin.click()
          return true
        }
        // A rejected, cancelled or unchanged selection returns to the source.
        // The post-render watcher redirects the same spring on a committed change.
        lens.move(source, active() ?? source)
        if (end && end.clientX >= bounds.left && end.clientX <= bounds.right) {
          const next = options.find(({ box }) => end.clientX >= box.left && end.clientX <= box.right)?.button
          if (next?.parentElement === host && next.getAttribute('aria-checked') !== 'true') next.click()
        }
        return true
      }
    }
  })
  return () => {
    detach()
    stop()
    lens.release()
  }
}
