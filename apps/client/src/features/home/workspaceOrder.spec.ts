import { describe, expect, it } from 'vitest'
import { HOME_MODULE_ORDER_DEFAULT } from '../../config/ui_settings'
import { getEditableModuleGroups, moveOrderItem, replaceVisibleOrder } from './workspaceOrder'

const session = { isLoggedIn: true, isDemoSession: false }
const keys = (order: string[], login = '') =>
  getEditableModuleGroups(order, login, session).flatMap(group => group.modules.map(item => item.id))

describe('工作台布局编辑', () => {
  it('每个可编辑项目只属于一个分组，禁用项不参与排序', () => {
    const visible = keys([...HOME_MODULE_ORDER_DEFAULT])
    expect(new Set(visible).size).toBe(visible.length)
    expect(visible).not.toContain('sports_venue')
    expect(visible).toContain('electricity')
    expect(visible.slice(0, 2)).toEqual(['grades', 'grade_distribution'])
  })

  it('切换登录方式后仍然保留隐藏模块在原有目录中的位置', () => {
    const initial = [...HOME_MODULE_ORDER_DEFAULT]
    const limited = keys(initial, 'chaoxing_phone')
    expect(limited).not.toContain('electricity')
    expect(limited).not.toContain('grade_distribution')
    const changed = replaceVisibleOrder(initial, ['exams', 'grades', 'classroom'])
    expect(changed[1]).toBe('grade_distribution')
    expect(changed.indexOf('electricity')).toBe(initial.indexOf('electricity'))
    expect(keys(changed).slice(0, 4)).toEqual(['exams', 'grade_distribution', 'grades', 'classroom'])
    expect(keys(changed, 'chaoxing').slice(0, 3)).toEqual(['exams', 'grades', 'classroom'])
    expect(replaceVisibleOrder(changed, ['grades', 'classroom', 'exams'])).toEqual(initial)
  })

  it('忽略过期、重复键，保留编辑期间新增的项目', () => {
    const initial = ['a', 'new', 'b', 'hidden', 'c'] as const
    expect(replaceVisibleOrder(initial, ['c', 'c', 'd', 'a'])).toEqual(['c', 'new', 'b', 'hidden', 'a'])
    expect(replaceVisibleOrder(initial, [])).toEqual(initial)
    expect(initial[0]).toBe('a')
  })

  it('前后移动时不覆盖相邻项或变更原数组，跨组拖动无效', () => {
    const initial = ['a', 'b', 'c']
    expect(moveOrderItem(initial, 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(moveOrderItem(initial, 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moveOrderItem(initial, 'a', 'a')).toBe(initial)
    expect(moveOrderItem(initial, 'a', 'd')).toBe(initial)
    expect(moveOrderItem(initial, 'd', 'a')).toBe(initial)
    expect(initial).toEqual(['a', 'b', 'c'])
  })
})
