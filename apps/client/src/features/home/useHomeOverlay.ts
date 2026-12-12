import { watch, type Ref } from 'vue'

// 旧首页和新首页可能在转场时短暂共用一个滚动容器，最后一个弹层关闭后才还原。
const locks = new WeakMap<HTMLElement, { count: number; previous: string }>()
function lockScroll(shell: HTMLElement) {
  const lock = locks.get(shell) || { count: 0, previous: shell.style.overflowY }
  lock.count += 1
  locks.set(shell, lock)
  shell.style.overflowY = 'hidden'
  return () => {
    if (--lock.count > 0) return
    shell.style.overflowY = lock.previous
    locks.delete(shell)
  }
}

export function useHomeOverlay(open: Ref<boolean>, close = () => { open.value = false }) {
  let unlock: (() => void) | undefined
  const release = () => {
    unlock?.()
    unlock = undefined
  }
  watch(open, (visible, _, cleanup) => {
    if (!visible || typeof document === 'undefined') return
    const shell = document.querySelector<HTMLElement>('.app-shell')
    if (shell) unlock = lockScroll(shell)
    const onBack = (event: Event) => {
      if (event.defaultPrevented || document.querySelector('.announcement-fullscreen-overlay')) return
      event.preventDefault()
      close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) onBack(event)
    }
    window.addEventListener('hbu-overlay-back', onBack)
    window.addEventListener('keydown', onKey)
    cleanup(() => {
      release()
      window.removeEventListener('hbu-overlay-back', onBack)
      window.removeEventListener('keydown', onKey)
    })
  }, { flush: 'sync', immediate: true })
  return release
}
