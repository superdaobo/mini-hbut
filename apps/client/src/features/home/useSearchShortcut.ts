import {
  inject, onActivated, onDeactivated, onMounted, onScopeDispose, provide, ref, watch,
  type InjectionKey, type Ref
} from 'vue'
import { MAIN_TAB_VIEW_IDS } from '../../config/role_capabilities'

const searchRequest: InjectionKey<Ref<boolean>> = Symbol('home-search')

export const isSearchShortcut = (event: KeyboardEvent) =>
  !event.defaultPrevented && !event.repeat && !event.isComposing && !event.altKey &&
  !event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'

/** 快捷键沿用现有主导航。登录、弹窗、编辑态以及有未保存工作的子页不抢焦点。 */
export function provideSearchShortcut(view: Ref<string>, blocked: () => boolean, goHome: () => void) {
  const pending = ref(false)
  provide(searchRequest, pending)
  const onKey = (event: KeyboardEvent) => {
    if (!isSearchShortcut(event) || blocked() || !MAIN_TAB_VIEW_IDS.has(view.value)) return
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"]')) return
    if (document.querySelector('[aria-modal="true"],dialog[open],.weather-detail-overlay,.quick-entry-editor-overlay')) return
    event.preventDefault()
    if (view.value !== 'home') goHome()
    pending.value = view.value === 'home'
  }
  watch(view, next => { if (next !== 'home') pending.value = false })
  onMounted(() => window.addEventListener('keydown', onKey))
  onScopeDispose(() => window.removeEventListener('keydown', onKey))
}

export function useSearchShortcut(open: () => void) {
  const pending = inject(searchRequest, null)
  if (!pending) return
  let active = false
  const consume = () => {
    if (!active || !pending.value) return
    pending.value = false
    open()
  }
  const activate = () => { active = true; consume() }
  onMounted(activate)
  onActivated(activate)
  onDeactivated(() => { active = false })
  watch(pending, consume)
}
