import type { TransitionProps } from 'vue'

interface Page {
  el: HTMLElement
  finish: () => void
  stop: () => void
  animation?: Animation
}

// Pair both halves on the same timeline. Only the visible strip of each page
// is drawn, so text from two screens is never cross-faded in the same place.
export function createTabMotion(direction: () => string): TransitionProps {
  const runs = new Map<HTMLElement, Page>()
  let departing: Page | undefined

  function start(el: HTMLElement, entering: boolean, done: () => void) {
    let timeout: ReturnType<typeof setTimeout>
    let observer: MutationObserver | undefined
    const excluded = el.hasAttribute('data-glass-skip')
    const inert = el.inert
    const stop = () => {
      if (runs.get(el) !== run) return
      runs.delete(el)
      clearTimeout(timeout)
      observer?.disconnect()
      run.animation?.cancel()
      if (departing === run) departing = undefined
      if (entering) {
        el.removeAttribute('data-tab-enter')
      } else {
        el.removeAttribute('data-tab-exit')
        if (!excluded) el.removeAttribute('data-glass-skip')
        el.inert = inert
        for (const key of ['top', 'left', 'width']) el.style.removeProperty('--tab-exit-' + key)
      }
    }
    const run: Page = {
      el, stop,
      finish() {
        if (runs.get(el) !== run) return
        stop()
        done()
        if (entering && el.isConnected) el.dispatchEvent(new Event('scroll'))
      }
    }
    runs.set(el, run)
    if (!entering) {
      // A late async route may be superseded before its element mounts.
      departing?.finish()
      departing = run
      const rect = el.getBoundingClientRect()
      el.style.setProperty('--tab-exit-top', rect.top + 'px')
      el.style.setProperty('--tab-exit-left', rect.left + 'px')
      el.style.setProperty('--tab-exit-width', rect.width + 'px')
      el.setAttribute('data-tab-exit', '')
      el.setAttribute('data-glass-skip', '')
      el.inert = true
      timeout = setTimeout(run.finish, 1200)
      return
    }

    el.setAttribute('data-tab-enter', '')
    const previous = departing
    const play = () => {
      if (run.animation || runs.get(el) !== run) return
      observer?.disconnect()
      clearTimeout(timeout)
      const style = getComputedStyle(el)
      const sign = direction() === 'back' ? -1 : 1
      const scale = Number(style.getPropertyValue('--ui-motion-scale') || 1)
      const time = style.getPropertyValue('--ui-duration-normal').trim()
      const duration = (parseFloat(time) || (time ? 0 : 240)) * (time.endsWith('ms') || !time ? 1 : 1000) * scale
      const width = el.parentElement?.clientWidth || el.getBoundingClientRect().width
      const options: KeyframeAnimationOptions = {
        duration, fill: 'both', easing: style.getPropertyValue('--ui-ease-out').trim() || 'ease-out'
      }
      const slide = (page: Page, from: number, to: number) => {
        if (runs.get(page.el) !== page) return
        const frame = (x: number) => ({ transform: 'translate3d(' + x + 'px,0,0)' })
        page.animation = page.el.animate([frame(from), frame(to)], options)
        page.animation.finished.then(page.finish, page.finish)
      }
      try {
        if (previous) slide(previous, 0, -sign * width)
        slide(run, sign * width, 0)
      } catch {
        previous?.finish()
        run.finish()
      }
    }
    // A non-cached view has a synchronous wrapper around an async component.
    // Keep the old page in place while the new chunk is loading.
    if (el.classList?.contains('view-page-frame') && !el.firstElementChild && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => { if (el.firstElementChild) play() })
      observer.observe(el, { childList: true })
      timeout = setTimeout(play, 750)
    } else play()
  }

  const play = (el: Element, entering: boolean, done: () => void) => {
    if (!(el instanceof HTMLElement) || !el.animate || document.hidden ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      departing?.finish()
      return done()
    }
    start(el, entering, done)
  }
  const cancel = (el: Element) => { if (el instanceof HTMLElement) runs.get(el)?.stop() }
  return {
    css: false,
    onEnter: (el, done) => play(el, true, done),
    onLeave: (el, done) => play(el, false, done),
    onEnterCancelled: cancel,
    onLeaveCancelled: cancel
  }
}
