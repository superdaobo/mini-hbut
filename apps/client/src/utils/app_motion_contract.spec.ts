// 动效方向契约测试：防止导航方向逻辑回归（#527）
// 通过读取 App.vue 源码做字符串断言，验证：
// 1) 返回链（goToParentView / popstate fallback / 返回首页）显式传 direction: 'back'
// 2) replace 保持默认过渡，底部 Tab 切换立即显示内容。
import { describe, it, expect } from 'vitest'
import { readAppContractSources } from './contract_source_test'

const appVue = readAppContractSources()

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
    // navDirection==='none' 时 computed 返回 undefined
    expect(appVue).toMatch(/\? 'module-fade-fwd-enter-active'\s*: undefined/)
  })

  it('底部 Tab 复用正常导航并跳过页面过渡', () => {
    expect(appVue).toMatch(/const handleTabChange = \(tab: string\) => \{[\s\S]*?goToView\(tab, \{ direction: 'tab' \}\)/)
    expect(appVue).toContain(`:mode="navDirection === 'tab' ? undefined : 'out-in'"`)
    expect(appVue).toContain(`:css="navDirection !== 'tab'"`)
  })

  it('isCurrentViewDomHealthy 过渡短路覆盖 fwd/back 方向类', () => {
    expect(appVue).toMatch(/module-fade-fwd-leave-active, \.module-fade-fwd-enter-active/)
    expect(appVue).toMatch(/module-fade-back-leave-active, \.module-fade-back-enter-active/)
  })
})
