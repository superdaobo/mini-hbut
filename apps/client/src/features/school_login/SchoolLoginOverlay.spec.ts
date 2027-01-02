import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'
import SchoolLoginOverlay from './SchoolLoginOverlay.vue'

const state = vi.hoisted(() => ({}))
vi.mock('../../platform/overlayBack', () => ({ retainOverlayBack: vi.fn() }))
vi.mock('./schoolLoginStore', () => ({
  schoolLoginState: state,
  SHARED_FIELD_LABELS: { student_id: '学号（学校核验）' },
  schoolLoginReasonText: (code: string) => code,
  closeSchoolLogin: vi.fn(),
  denySchoolLogin: vi.fn(),
  confirmSchoolLogin: vi.fn(),
  setRememberAppChecked: vi.fn()
}))

async function render(phase: string, extra = {}) {
  Object.assign(state, {
    phase, clientName: '示例应用', card: null, canRememberApp: false, sharedFields: [], errorText: ''
  }, extra)
  const context: { teleports?: Record<string, string> } = {}
  await renderToString(createSSRApp(SchoolLoginOverlay), context)
  return context.teleports!.body
}

it('新授权逐项展示用途、身份和运营方，不提供旧版记住授权', async () => {
  const html = await render('confirm', {
    card: {
      operator: '示例社团', identity: '示例账号', game: true, incremental: true,
      scopes: [
        { scope: 'profile', fields: ['nickname', 'bio'], purpose: '展示玩家资料' },
        { scope: 'game', fields: ['first_party_game_account'], purpose: '关联积分' }
      ]
    }
  })
  for (const text of ['示例应用', '示例社团', '示例账号', '新增或变更', '昵称', '个人简介', '展示玩家资料',
    '游戏账号关联信息', '关联积分', '网页不会获得学号', '请勿确认', '拒绝', '允许']) {
    expect(html).toContain(text)
  }
  expect(html).not.toContain('type="checkbox"')
})

it('旧版仅按 Store 标记展示记住选项，不预选', async () => {
  const html = await render('confirm', { sharedFields: ['student_id'], canRememberApp: true })
  expect(html).toContain('学号（学校核验）')
  expect(html).toContain('type="checkbox"')
  expect(html).not.toContain(' checked')
  expect(await render('confirm')).not.toContain('type="checkbox"')
})

it('应用名缺失时仍有图标和可读名称', async () => {
  const html = await render('confirm', { clientName: '   ' })
  expect(html).toContain('>apps<')
  expect(html).toContain('未知应用')
})

it.each([
  ['decision_timeout', '状态未知'],
  ['client_timeout', '超时'],
  ['request_expired', '请求已过期']
])('区分 %s，保留原提示，且不提供再次授权', async (errorText, title) => {
  const html = await render('error', { errorText })
  expect(html).toMatch(/<section class="[^"]*\btiming\b/)
  expect(html).toContain('schedule')
  expect(html).toContain('>' + title + '</h3>')
  expect(html).toContain(errorText)
  expect(html).not.toContain('授权失败')
  expect(html.match(/<button/g)).toHaveLength(1)
})

it('普通错误显示失败标题和完整原因', async () => {
  const html = await render('error', { errorText: '测试错误' })
  expect(html).toMatch(/<section class="[^"]*\berror\b/)
  expect(html).toContain('授权失败')
  expect(html).toContain('测试错误')
})

it('加载可取消，提交时不可重放，未知结果不显示成功', async () => {
  expect(await render('loading')).toContain('取消')
  for (const phase of ['approving', 'denying']) {
    const html = await render(phase)
    expect(html).toContain('role="status"')
    expect(html).not.toContain('<button')
  }
  const error = await render('error', { errorText: 'decision_timeout' })
  expect(error).toContain('role="alert"')
  expect(error).toContain('decision_timeout')
  expect(error).not.toContain('已允许登录')
  expect(await render('denied')).toContain('已拒绝授权')
  expect(await render('done')).toContain('已允许登录')
})
