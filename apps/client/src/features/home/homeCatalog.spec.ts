import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { BASE_MODULES } from '../../config/dashboard_modules'
import { buildTeacherHomeModules } from '../teacher/composables/useTeacherHome'
import { ensureLocaleMessages, messages } from '../../utils/app_i18n'
import { buildHomeSearchSections } from '../../utils/home_search'
import { getSearchShortcuts, localizeSearchCatalog, orderHomeModules } from './homeCatalog'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { isSearchShortcut } from './useSearchShortcut'

const student = [...BASE_MODULES, ...getSearchShortcuts('student', { isLoggedIn: true })]
const teacher = [...buildTeacherHomeModules('teacher'), ...getSearchShortcuts('teacher', { isLoggedIn: true })]
const catalog = (items: typeof student, language: keyof typeof messages = 'zh-CN') =>
  localizeSearchCatalog(items, key => messages[language][key] ?? key)

describe('首页服务目录', () => {
  it.each(['zh-CN', 'en', 'ja'] as const)('学生和教师可以按当前语言搜索每一个可见名称 %s', async locale => {
    await ensureLocaleMessages(locale)
    for (const source of [student, teacher]) {
      const modules = catalog(source, locale)
      expect(modules).toHaveLength(source.filter(item => item.available !== false).length)
      for (const item of modules) {
        expect(item.name).not.toMatch(/^(home|teacher|me|tab)\./)
        const results = buildHomeSearchSections({ modules, query: item.name })
        expect(results[0]?.items.some(hit => hit.id === item.id)).toBe(true)
      }
    }
  })

  it.each([
    ['给分', 'grade_distribution'], ['gfjl', 'grade_distribution'], ['网费', 'broadband'],
    ['评教', 'teaching_eval'], ['座位', 'library_reserve'], ['tsgyy', 'library_reserve'],
    ['学生评教', 'teaching_eval'], ['xspj', 'teaching_eval'], ['教学质量评价', 'teaching_eval'],
    ['k js', 'classroom'], ['xyw', 'campus_network'], ['校园网', 'campus_network'],
    ['课表', 'schedule'], ['CJ', 'grades'], ['KaoShiAnPai', 'exams'],
    ['暗色', 'settings'], ['隐私', 'privacy_data'], ['xxt', 'chaoxing_hub']
  ])('搜索 %s 的首个入口为 %s', (query, id) => {
    expect(buildHomeSearchSections({ modules: catalog(student), query })[0]?.items[0]?.id).toBe(id)
  })

  it('禁用项和未翻译的键不作为入口；教师不会命中学生成绩', () => {
    expect(catalog(teacher).some(item => item.id === 'grades')).toBe(false)
    expect(getSearchShortcuts('student', {}).some(item => item.id === 'campus_network')).toBe(false)
    expect(catalog([...student, { id: 'missing', name: 'home.module.missing' }]).map(item => item.id))
      .not.toContain('missing')
    expect(catalog(student).some(item => item.id === 'sports_venue')).toBe(false)
  })

  it('旧设置、未知键、重复键均不会让功能消失或重复', () => {
    const list = orderHomeModules(BASE_MODULES, ['obsolete', 'exams', 'exams', 'sports_venue', 'grades'])
    expect(list.slice(0, 2).map(item => item.id)).toEqual(['exams', 'grades'])
    expect(list).toHaveLength(BASE_MODULES.filter(m => m.available).length)
  })
})

describe('搜索快捷键与浮层共用锁', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('只响应 Ctrl/Cmd + K，避开输入法和组合操作', () => {
    const key = { key: 'K', ctrlKey: true } as KeyboardEvent
    expect(isSearchShortcut(key)).toBe(true)
    expect(isSearchShortcut({ key: 'k', metaKey: true } as KeyboardEvent)).toBe(true)
    for (const flag of ['defaultPrevented', 'repeat', 'isComposing', 'altKey', 'shiftKey']) {
      expect(isSearchShortcut({ ...key, [flag]: true } as KeyboardEvent)).toBe(false)
    }
  })

  it('两个浮层重叠时第一层关闭不提前解锁，系统返回与卸载都恢复原滚动样式', () => {
    const shell = { style: { overflowY: 'auto' } }
    const win = new EventTarget()
    vi.stubGlobal('document', { querySelector: (selector: string) => selector === '.app-shell' ? shell : null })
    vi.stubGlobal('window', win)
    const a = ref(false)
    const b = ref(false)
    const scope = effectScope()
    scope.run(() => { useModalOverlay(a); useModalOverlay(b) })
    a.value = true
    b.value = true
    expect(win.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true }))).toBe(false)
    expect(b.value).toBe(false)
    expect(a.value).toBe(true)
    expect(shell.style.overflowY).toBe('hidden')
    b.value = true
    a.value = false
    expect(shell.style.overflowY).toBe('hidden')
    const back = new Event('hbu-overlay-back', { cancelable: true })
    win.dispatchEvent(back)
    expect(back.defaultPrevented).toBe(true)
    expect(b.value).toBe(false)
    expect(shell.style.overflowY).toBe('auto')
    b.value = true
    scope.stop()
    expect(shell.style.overflowY).toBe('auto')
    expect(win.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true }))).toBe(true)
  })
})
