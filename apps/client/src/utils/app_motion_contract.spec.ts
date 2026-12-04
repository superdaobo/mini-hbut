// 动效方向契约测试：防止导航方向逻辑回归（#527）
// 通过读取 App.vue 源码做字符串断言，验证：
// 1) 返回链（goToParentView / popstate fallback / 返回首页）显式传 direction: 'back'
// 2) replace 保持默认过渡，底部 Tab 切换立即显示内容。
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { readAppContractSources } from './contract_source_test'

const appVue = readAppContractSources()
const appStyles = readFileSync(new URL('../styles/views/App.scoped.css', import.meta.url), 'utf8')

describe('App.vue 视图切换方向契约', () => {
  it('goToParentView 显式传 direction: back（不被 goToViewInternal 覆盖）', () => {
    // goToViewInternal 内会无条件 navDirection = direction || (push ? 'forward' : 'none')
    // 因此返回链必须显式传 direction:'back'，前置赋值是无效且误导的
    expect(appVue).toMatch(/goToViewInternal\(parentView,\s*\{\s*push: false,\s*restoreScroll: parentView === 'home',\s*direction: 'back'\s*\}/)
  })

  it('popstate 无父级回退首页显式传 direction: back', () => {
    expect(appVue).toMatch(/goToViewInternal\('home', \{ push: false, restoreScroll: true, direction: 'back' \}\)/)
  })

  it('返回仪表盘显式传 direction: back', () => {
    expect(appVue).toMatch(/goToView\('home', \{ restoreScroll: true, direction: 'back' \}\)/)
  })

  it('replace（none 方向）不传自定义过渡类，回落 name=module-fade', () => {
    expect(appVue).toContain('name="module-fade"')
    expect(appVue).toContain(`:mode="viewEntryClass ? undefined : 'out-in'"`)
    expect(appVue).toContain(`:css="!viewEntryClass"`)
  })

  it('底部 Tab 立即挂载并淡入新页面，尊重减少动态效果设置', () => {
    expect(appVue).toMatch(/const handleTabChange = \(tab: string\) => \{[\s\S]*?goToView\(tab, \{ direction: 'tab' \}\)/)
    expect(appVue).toContain('!homeScrollRestoring && viewEntryClass')
    expect(appStyles).toMatch(/\.view-enter-tab\s*\{\s*animation:\s*app-view-fade-in/)
    expect(appStyles).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.view-enter-tab,\s*\.view-enter-forward,\s*\.view-enter-back\s*\{\s*animation: none/)
  })

  it('普通页面立即挂载并保留前进和返回的方向', () => {
    expect(appVue).toContain("direction === 'tab' || direction === 'forward' || direction === 'back'")
    expect(appStyles).toMatch(/\.view-enter-forward\s*\{\s*--view-entry-offset:\s*10px/)
    expect(appStyles).toMatch(/\.view-enter-back\s*\{\s*--view-entry-offset:\s*-10px/)
  })
})
