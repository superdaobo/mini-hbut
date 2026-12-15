import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import { BASE_MODULES } from '../../config/dashboard_modules'
import { useTeacherHome } from '../teacher/composables/useTeacherHome'
import { quickEntryIdsFrom, useDashboardQuickEntries } from './useDashboardQuickEntries'

vi.mock('../../utils/toast', () => ({ showToast: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

describe('快捷入口偏好', () => {
  it('保留原有顺序和空偏好；损坏、过长、重复数据均有界', () => {
    const old = ['schedule', 'exams', 'grades', 'classroom', 'ranking']
    expect(quickEntryIdsFrom(old, [])).toEqual(old)
    expect(quickEntryIdsFrom([...old, 'another'], [])).toEqual(old)
    expect(quickEntryIdsFrom([], old)).toEqual([])
    expect(quickEntryIdsFrom([null, 1], old)).toEqual(old)
    expect(quickEntryIdsFrom(['exams', 'exams', null, 'grades'], old)).toEqual(['exams', 'grades'])
    expect(quickEntryIdsFrom(null, old)).toEqual(old)
  })
  it('隐藏旧的无效项，允许空列表；切换身份独立保存并在触发前重检', async () => {
    const store = new Map([['hbu_quick_entry_modules', JSON.stringify(['grades', 'gone', '__proto__', 'schedule'])]])
    const setItem = vi.fn((key: string, value: string) => store.set(key, value))
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) || null, setItem })
    const role = ref('student')
    const scope = effectScope()
    const go = vi.fn()
    const entries = scope.run(() => {
      const teacherHome = useTeacherHome({ role })
      return useDashboardQuickEntries({
        teacherHome, currentRole: computed(() => role.value), modules: computed(() =>
          role.value === 'teacher' ? teacherHome.homeModules.value : BASE_MODULES.filter(m => m.available !== false)),
        t: key => key, onBeforeNavigate: vi.fn(), onNavigateModule: go, onNavigateSchedule: vi.fn(),
        homeModuleDisplaySessionOpts: () => ({ isLoggedIn: true, isDemoSession: false })
      })
    })!
    expect(entries.quickEntryItems.value.map(item => item.id)).toEqual(['grades', 'schedule'])
    entries.openQuickEntryEditor()
    entries.toggleDraftEntry('grades')
    entries.toggleDraftEntry('schedule')
    entries.saveQuickEntries()
    expect(store.get('hbu_quick_entry_modules')).toBe('[]')
    role.value = 'teacher'
    await nextTick()
    expect(entries.quickEntryItems.value.length).toBeGreaterThan(0)
    entries.handleQuickEntryClick('grades')
    expect(go).not.toHaveBeenCalled()
    entries.openQuickEntryEditor()
    entries.saveQuickEntries()
    expect(store.has('hbu_quick_entry_modules_teacher')).toBe(true)
    role.value = 'student'
    await nextTick()
    expect(entries.quickEntryItems.value).toEqual([])
    entries.openQuickEntryEditor()
    entries.toggleDraftEntry('exams')
    setItem.mockImplementationOnce(() => { throw Error('quota') })
    entries.saveQuickEntries()
    expect(entries.showQuickEntryEditor.value).toBe(true)
    expect(entries.quickEntryItems.value).toEqual([])
    scope.stop()
  })
})
