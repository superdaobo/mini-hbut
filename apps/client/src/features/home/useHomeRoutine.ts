import { computed, onActivated, ref, shallowRef, watch, type Ref } from 'vue'
import {
  readHomeRoutine, routineForDay, routineStorageKey, suggestHomeService, writeHomeRoutine
} from './homeRoutine'
import { showToast } from '../../utils/toast'

interface Options {
  account: () => string
  role: Ref<string>
  today: Ref<Date>
  editor: Ref<boolean>
  allowed: Ref<Set<string>>
  pins: Ref<{ id: string }[]>
  t: (key: string) => string
}

export function useHomeRoutine({ account, role, today, editor, allowed, pins, t }: Options) {
  const key = computed(() => routineStorageKey(account(), role.value))
  const profile = shallowRef(routineForDay(null, new Date()))
  const draft = ref({ enabled: false, gap: true })
  const canEdit = computed(() => !!key.value)
  const allowGap = computed(() => profile.value.gap)
  const refresh = () => { profile.value = readHomeRoutine(key.value, new Date()) }

  watch(key, () => {
    editor.value = false
    refresh()
  }, { immediate: true, flush: 'sync' })
  onActivated(refresh)
  watch(editor, open => {
    if (!open) return
    refresh()
    const { enabled, gap } = profile.value
    draft.value = { enabled, gap }
  }, { flush: 'sync' })

  const save = () => {
    if (!key.value) return
    const { enabled, gap } = draft.value
    if (enabled === profile.value.enabled && gap === profile.value.gap) return
    const now = new Date()
    const next = routineForDay({ ...readHomeRoutine(key.value, now), enabled, gap }, now)
    writeHomeRoutine(key.value, next, now)
    profile.value = next
  }

  const suggested = computed(() => {
    if (!key.value || !profile.value.enabled) return null
    return suggestHomeService(profile.value, today.value, allowed.value, new Set(pins.value.map(item => item.id)))
  })

  const dismiss = () => {
    if (!key.value) return
    const now = new Date()
    const next = { ...routineForDay(profile.value, now), hiddenToday: true }
    profile.value = next
    try { writeHomeRoutine(key.value, next, now) }
    catch { showToast(t('home.custom.saveFailed')) }
  }

  return { draft, canEdit, allowGap, suggested, save, dismiss }
}
