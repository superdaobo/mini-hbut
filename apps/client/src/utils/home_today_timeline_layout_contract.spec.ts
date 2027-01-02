import { describe, expect, it } from 'vitest'
import { readContractSource } from './contract_source_test'

// #1011 课名不能挤掉教室、状态和时间。另在 home_smoke.mjs 用窄屏实测边界与详情全文。
const css = readContractSource('src/features/home/HomeAgenda.css')
const component = readContractSource('src/features/home/HomeAgenda.vue')
const detail = readContractSource('src/features/home/AgendaDetail.vue')

function rules(selector: string) {
  return css.split('}').filter(block => block.split('{')[0]?.split(',').some(part => part.trim() === selector))
    .map(block => block.split('{')[1]).join(' ').replace(/\s+/g, ' ')
}

describe('首页课程长标题 (#1011)', () => {
  it('独立放置时间与标题，标题可以换行，不会伸到卡片外', () => {
    expect(rules('.agenda-moment')).toMatch(/grid-template-columns: minmax\(0, 1fr\)/)
    expect(rules('.moment-time')).toContain('flex-wrap: wrap')
    expect(rules('.moment-title')).toContain('overflow: hidden')
    expect(rules('.moment-title')).toMatch(/-webkit-line-clamp: [2-9]/)
  })
  it('其余课名允许收缩，完整课名可在详情查看', () => {
    expect(rules('.row-info')).toContain('min-width: 0')
    expect(rules('.row-info strong')).toContain('text-overflow: ellipsis')
    expect(component).toContain('inspect(plan.target, primary, $event)')
    expect(component).toContain('inspect(plan.day, item, $event)')
    expect(detail).toContain('{{ item.name }}')
    expect(detail).toContain('overflow-wrap: anywhere')
  })
})
