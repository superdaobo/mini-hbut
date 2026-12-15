import { computed, ref, watch, type ComputedRef } from 'vue'
import { isModuleAllowed } from '../../config/app_store_policy'
import { isTeacherRole, isViewAllowedForRole } from '../../config/role_capabilities'
import { QUICK_ENTRY_META, type QuickEntryMeta } from '../../config/dashboard_modules'
import { showToast } from '../../utils/toast'
import type { HomeModuleSession } from '../../utils/home_module_sessions'
import type { useTeacherHome } from '../teacher/composables/useTeacherHome'
import type { HomeEntry } from './homeCatalog'
import { useModalOverlay } from '../../composables/useModalOverlay'

const QUICK_ENTRY_KEY = 'hbu_quick_entry_modules'
const defaultQuickEntries = ['grades', 'exams', 'classroom', 'electricity', 'ranking']
const limit = 5

export interface DashboardQuickEntriesOptions {
  currentRole: ComputedRef<string>
  modules: ComputedRef<HomeEntry[]>
  teacherHome: ReturnType<typeof useTeacherHome>
  homeModuleDisplaySessionOpts: () => HomeModuleSession
  t: (key: string) => string
  onBeforeNavigate: () => void
  onNavigateSchedule: () => void
  onNavigateModule: (id: string) => void
  onPreferencesSave?: () => void
}

// 空数组代表用户有意收起高频栏，缺失或损坏时才回退默认值。保留旧版五项顺序。
export function quickEntryIdsFrom(value: unknown, fallback: readonly string[]) {
  if (!Array.isArray(value)) return [...fallback]
  const ids = [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id.trim()))]
  return value.length && !ids.length ? [...fallback] : ids.slice(0, limit)
}

export function useDashboardQuickEntries(options: DashboardQuickEntriesOptions) {
  const { currentRole, teacherHome, homeModuleDisplaySessionOpts, t } = options
  const quickEntryStorageKey = () =>
    isTeacherRole(currentRole.value) ? `${QUICK_ENTRY_KEY}_teacher` : QUICK_ENTRY_KEY
  const roleDefaultQuickEntries = () =>
    isTeacherRole(currentRole.value) ? teacherHome.defaultShortcutIds.value : defaultQuickEntries
  const quickEntryIds = ref<string[]>([])
  const showQuickEntryEditor = ref(false)
  const draftQuickEntries = ref<string[]>([])
  useModalOverlay(showQuickEntryEditor, undefined, '.quick-entry-editor-panel')

  const quickEntryMeta = computed<Record<string, QuickEntryMeta>>(() => {
    const base = isTeacherRole(currentRole.value)
      ? { ...QUICK_ENTRY_META, ...teacherHome.quickEntryMeta.value }
      : QUICK_ENTRY_META
    const meta: Record<string, QuickEntryMeta> = { schedule: base.schedule }
    for (const item of options.modules.value) {
      if (!isModuleAllowed(item.id, homeModuleDisplaySessionOpts()) ||
        !isViewAllowedForRole(item.id, currentRole.value)) continue
      meta[item.id] = base[item.id] || {
        name: item.name, icon: teacherHome.featureIcons.value[item.id] || 'fa-cube',
        color: 'bg-blue-50', iconColor: 'text-blue-500'
      }
    }
    return meta
  })

  const editableQuickEntryMeta = computed(() => Object.fromEntries(
    Object.entries(quickEntryMeta.value)
      .filter(([id]) => isModuleAllowed(id, homeModuleDisplaySessionOpts()) && isViewAllowedForRole(id, currentRole.value))
      .map(([id, meta]) => [id, { ...meta, name: t(meta.name) }])
  ) as Record<string, QuickEntryMeta>)
  const allowed = (id: string) => Object.prototype.hasOwnProperty.call(editableQuickEntryMeta.value, id)
  const quickEntryItems = computed(() => quickEntryIds.value.filter(allowed)
    .map(id => ({ id, ...editableQuickEntryMeta.value[id] })))

  const loadQuickEntries = () => {
    let stored: unknown = null
    try {
      stored = JSON.parse(localStorage.getItem(quickEntryStorageKey()) || 'null')
    } catch { /* 不可读时恢复当前身份的默认值 */ }
    quickEntryIds.value = quickEntryIdsFrom(stored, roleDefaultQuickEntries())
  }

  watch(currentRole, () => {
    showQuickEntryEditor.value = false
    loadQuickEntries()
  }, { immediate: true })

  const saveQuickEntries = () => {
    const next = quickEntryIdsFrom(draftQuickEntries.value, []).filter(allowed)
    try {
      const key = quickEntryStorageKey()
      const before = localStorage.getItem(key)
      localStorage.setItem(key, JSON.stringify(next))
      try { options.onPreferencesSave?.() }
      catch (error) {
        if (before === null) localStorage.removeItem(key)
        else localStorage.setItem(key, before)
        throw error
      }
    } catch {
      showToast(t('home.custom.saveFailed'))
      return
    }
    quickEntryIds.value = next
    showQuickEntryEditor.value = false
    showToast(t('home.quick.updated'), 'success')
  }

  const openQuickEntryEditor = () => {
    draftQuickEntries.value = quickEntryIds.value.filter(allowed)
    showQuickEntryEditor.value = true
  }

  const toggleDraftEntry = (id: string) => {
    if (!allowed(id)) return
    const idx = draftQuickEntries.value.indexOf(id)
    if (idx >= 0) draftQuickEntries.value.splice(idx, 1)
    else if (draftQuickEntries.value.length < limit) draftQuickEntries.value.push(id)
    else showToast(t('home.quick.pickFive'))
  }

  const handleQuickEntryClick = (id: string) => {
    if (!allowed(id)) return
    if (id === 'schedule') {
      options.onBeforeNavigate()
      options.onNavigateSchedule()
    } else options.onNavigateModule(id)
  }

  return {
    showQuickEntryEditor, draftQuickEntries, quickEntryMeta, quickEntryItems, editableQuickEntryMeta,
    loadQuickEntries, saveQuickEntries, openQuickEntryEditor, toggleDraftEntry, handleQuickEntryClick
  }
}
