/**
 * L3 Web Browser E2E —— Developer 门户关键流（#628 第 5 节 + #624）。
 *
 * mock 模式验证：
 *   - 应用列表展示（名称/client_id/类型/状态）；
 *   - 应用详情加载和重试；
 *   - 接入申请提供清单贡献指引，门户保持只读。
 *
 * 退役写接口的 410 响应由 web/tests/developer-bff.test.ts 覆盖；
 * 本 spec 聚焦页面关键流。真实 Core 联调见 demo-client 与
 * runbook L6/L7 的 smoke 流程。
 */
import { expect, test } from '@playwright/test'
import { installMockRoutes, mockBackend, seedDeveloperSession } from './fixtures'

test.beforeEach(async ({ page }) => {
  installMockRoutes(page, { fresh: true })
  // 注入 developer 会话，跳过 login 重定向（mock 模式模拟已登录）
  await seedDeveloperSession(page)
  mockBackend.apps = [
    {
      id: 'app_e2e_existing',
      client_id: 'cli_e2e_existing',
      name: '课程表助手',
      client_type: 'web_confidential',
      status: 'active',
      scopes: ['openid', 'profile'],
      created_at: new Date().toISOString(),
    },
  ]
})

test('应用列表：展示名称/client_id/类型/状态', async ({ page }) => {
  await page.goto('http://developer.example.test:3100/apps')
  await expect(page.getByRole('heading', { name: '我的应用' })).toBeVisible()
  await expect(page.getByText('课程表助手')).toBeVisible()
  await expect(page.getByText('cli_e2e_existing')).toBeVisible()
  await expect(page.getByText('Web（Confidential）')).toBeVisible()
  await expect(page.getByText('已启用')).toBeVisible()
})

test('应用详情：资料服务不可用不阻塞详情，详情失败后可重试', async ({ page }) => {
  await page.route('**/api/v1/developer/me', (route) => route.fulfill({
    status: 503,
    json: { error: 'internal' },
  }))
  let detailRecovered = false
  await page.route('**/api/v1/developer/apps/app_e2e_existing', async (route) => {
    if (!detailRecovered) {
      await route.fulfill({ status: 503, json: { error: 'internal' } })
      return
    }
    await route.fulfill({
      json: { app: { ...mockBackend.apps[0], updated_at: new Date().toISOString() } },
    })
  })

  await page.goto('http://developer.example.test:3100/apps/app_e2e_existing')
  await expect(page.getByRole('alert').filter({ hasText: '服务暂时不可用，请稍后重试' })).toBeVisible()
  detailRecovered = true
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('heading', { name: '课程表助手' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '概览' })).toBeVisible()
})

test('接入申请：提供清单仓库指引，页面不提交应用写请求', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/developer/apps') && request.method() !== 'GET') {
      writes.push(request.method())
    }
  })
  await page.goto('http://developer.example.test:3100/apps/new')
  await expect(page.getByRole('heading', { name: '接入申请' })).toBeVisible()
  await expect(page.getByText(/提交 Pull Request/)).toBeVisible()
  await expect(page.getByRole('link', { name: /打开 manifest\/apps\.json/ })).toHaveAttribute(
    'href',
    'https://github.com/superdaobo/mini-hbut-ocr-service/blob/main/manifest/apps.json',
  )
  await expect(page.getByRole('link', { name: '清单仓库仓库根' })).toHaveAttribute(
    'href',
    'https://github.com/superdaobo/mini-hbut-ocr-service',
  )
  await expect(page.getByRole('button', { name: /创建应用/ })).toHaveCount(0)
  expect(writes).toEqual([])
})

test('安全：应用描述可含 <script> 但页面以文本渲染（XSS 不执行）', async ({ page }) => {
  await page.goto('http://developer.example.test:3100/apps')
  // 预置含 HTML 注入的应用名
  mockBackend.apps.unshift({
    id: 'app_e2e_xss',
    client_id: 'cli_e2e_xss',
    name: '<img src=x onerror=window.__xss=1>',
    client_type: 'native_public',
    status: 'draft',
    scopes: ['openid'],
    created_at: new Date().toISOString(),
  })
  await page.goto('http://developer.example.test:3100/apps')
  await expect(page.getByText('Native（Public + PKCE）')).toBeVisible()
  const xss = await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss)
  expect(xss).toBeUndefined()
})
