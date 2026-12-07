/**
 * 首页可配置快捷入口状态与编辑弹窗逻辑组合式函数。
 * 从 Dashboard.vue 抽离，按学生/教师身份分槽存储并统一做策略与角色权限过滤。
 */
import { computed, ref, type ComputedRef } from 'vue'
import { isModuleAllowed } from '../../config/app_store_policy'
import { isTeacherRole, isViewAllowedForRole } from '../../config/role_capabilities'
import { QUICK_ENTRY_META } from '../../config/dashboard_modules'
import { showToast } from '../../utils/toast'

const QUICK_ENTRY_KEY = 'hbu_quick_entry_modules'
const defaultQuickEntries = ['grades', 'exams', 'classroom', 'electricity', 'ranking']

export interface DashboardQuickEntriesOptions {
  currentRole: ComputedRef<string>
  teacherHome: any
  homeModuleDisplaySessionOpts: () => any
  t: (key: string) => string
  onBeforeNavigate: () => void
  onNavigateSchedule: () => void
  onNavigateModule: (id: string) => void
}

export function useDashboardQuickEntries(options: DashboardQuickEntriesOptions) {
  const {
    currentRole,
    teacherHome,
    homeModuleDisplaySessionOpts,
    t,
    onBeforeNavigate,
    onNavigateSchedule,
    onNavigateModule
  } = options

  const quickEntryStorageKey = () =>
    isTeacherRole(currentRole.value) ? `${QUICK_ENTRY_KEY}_teacher` : QUICK_ENTRY_KEY

  const roleDefaultQuickEntries = () =>
    isTeacherRole(currentRole.value) ? teacherHome.defaultShortcutIds.value : defaultQuickEntries

  const quickEntryIds = ref<string[]>([...defaultQuickEntries])
  const showQuickEntryEditor = ref(false)
  const draftQuickEntries = ref<string[]>([...defaultQuickEntries])

  const resolveRoleQuickEntries = (ids: unknown): string[] => {
    const list = Array.isArray(ids) ? ids : []
    const visible = list.filter((id) => isViewAllowedForRole(id, currentRole.value))
    if (visible.length > 0 || !isTeacherRole(currentRole.value)) return visible
    return [...teacherHome.defaultShortcutIds.value]
  }

  const loadQuickEntries = () => {
    const key = quickEntryStorageKey()
    try {
      const stored = localStorage.getItem(key)
      if (stored) {
        const parsed = JSON.parse(stored)
        if (Array.isArray(parsed) && parsed.length === 5) {
          quickEntryIds.value = parsed
          return
        }
      }
    } catch {
      // ignore storage read error
    }
    quickEntryIds.value = [...roleDefaultQuickEntries()]
  }

  const saveQuickEntries = () => {
    const session = homeModuleDisplaySessionOpts()
    const next = draftQuickEntries.value.filter((id) => isModuleAllowed(id, session))
    if (next.length !== 5) {
      showToast(t('home.quick.pickFive'))
      return
    }
    quickEntryIds.value = next
    try {
      localStorage.setItem(quickEntryStorageKey(), JSON.stringify(quickEntryIds.value))
    } catch {
      // ignore storage quota errors
    }
    showQuickEntryEditor.value = false
    showToast(t('home.quick.updated'), 'success')
  }

  const openQuickEntryEditor = () => {
    const session = homeModuleDisplaySessionOpts()
    draftQuickEntries.value = resolveRoleQuickEntries(quickEntryIds.value).filter((id) =>
      isModuleAllowed(id, session)
    )
    showQuickEntryEditor.value = true
  }

  const toggleDraftEntry = (id: string) => {
    if (!isModuleAllowed(id, homeModuleDisplaySessionOpts())) return
    const idx = draftQuickEntries.value.indexOf(id)
    if (idx >= 0) {
      draftQuickEntries.value.splice(idx, 1)
    } else if (draftQuickEntries.value.length < 5) {
      draftQuickEntries.value.push(id)
    }
  }

  const quickEntryMeta = computed<Record<string, any>>(() =>
    isTeacherRole(currentRole.value)
      ? { ...QUICK_ENTRY_META, ...teacherHome.quickEntryMeta.value }
      : QUICK_ENTRY_META
  )

  const quickEntryItems = computed(() =>
    resolveRoleQuickEntries(quickEntryIds.value)
      .map((id) => ({
        id,
        ...quickEntryMeta.value[id],
        name: t(quickEntryMeta.value[id]?.name || '')
      }))
      .filter((item) => item.name && isModuleAllowed(item.id, homeModuleDisplaySessionOpts()))
  )

  const editableQuickEntryMeta = computed(() => {
    const session = homeModuleDisplaySessionOpts()
    return Object.fromEntries(
      Object.entries(quickEntryMeta.value)
        .filter(([id]) => isModuleAllowed(id, session))
        .filter(([id]) => isViewAllowedForRole(id, currentRole.value))
        .map(([id, meta]) => [id, { ...meta, name: t(meta.name) }])
    )
  })

  const handleQuickEntryClick = (id: string) => {
    onBeforeNavigate()
    if (id === 'schedule') {
      onNavigateSchedule()
      return
    }
    onNavigateModule(id)
  }

  return {
    quickEntryIds,
    showQuickEntryEditor,
    draftQuickEntries,
    quickEntryMeta,
    quickEntryItems,
    editableQuickEntryMeta,
    loadQuickEntries,
    saveQuickEntries,
    openQuickEntryEditor,
    toggleDraftEntry,
    handleQuickEntryClick
  }
}
