import { watch, type Ref } from 'vue'

// 转场和嵌套弹层共用滚动容器。最后一层关闭才解锁，返回键只交给最上层。
const layers: symbol[] = []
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

export function useModalOverlay(open: Ref<boolean>, close = () => { open.value = false }) {
  let unlock: (() => void) | undefined
  const release = () => {
    unlock?.()
    unlock = undefined
  }
  watch(open, (visible, _, cleanup) => {
    if (!visible || typeof document === 'undefined') return
    const layer = Symbol()
    layers.push(layer)
    const shell = document.querySelector<HTMLElement>('.app-shell') || document.body
    if (shell) unlock = lockScroll(shell)
    const onBack = (event: Event) => {
      if (event.defaultPrevented || layers[layers.length - 1] !== layer) return
      if (document.querySelector('.announcement-fullscreen-overlay, .notice-confirm-overlay')) return
      event.preventDefault()
      close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) onBack(event)
    }
    window.addEventListener('hbu-overlay-back', onBack, true)
    window.addEventListener('keydown', onKey, true)
    cleanup(() => {
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
      release()
      window.removeEventListener('hbu-overlay-back', onBack, true)
      window.removeEventListener('keydown', onKey, true)
    })
  }, { flush: 'sync', immediate: true })
  return release
}
