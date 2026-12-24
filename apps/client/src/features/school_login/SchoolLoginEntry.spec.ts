import { readFileSync } from 'node:fs'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { it, expect, vi } from 'vitest'
const mode = vi.hoisted(() => ({ native: true, mobile: true }))
vi.mock('../../platform/native', () => ({ isTauriRuntime: () => mode.native, invokeNative: vi.fn() }))
vi.mock('../../platform/runtime', () => ({ isMobileLike: () => mode.mobile }))
vi.mock('./overlayHost', () => ({ ensureSchoolLoginOverlayMounted: vi.fn() }))
vi.mock('./schoolLoginStore', () => ({ openSchoolLogin: vi.fn(), parseSchoolLoginText: vi.fn() }))
import SchoolLoginEntry from './SchoolLoginEntry.vue'
const html = () => renderToString(createSSRApp({ render:() => h(SchoolLoginEntry) }))
it('the public app center and ordinary security screen both include school-login scan entry', () => {
  expect(readFileSync('src/templates/views/SettingsView.html','utf8')).toMatch(/<SchoolLoginEntry \/>/)
  expect(readFileSync('src/features/appCenter/AppCenterView.vue','utf8')).toMatch(/<SchoolLoginEntry \/>/)
})
it('mobile camera capture, gallery and paste are explained with explicit confirmation', async () => {
  mode.native = true;mode.mobile = true
  const result=await html()
  expect(result).toContain('扫码登录校园应用')
  expect(result).toContain('capture="environment"')
  expect(result).toContain('选择二维码图片')
  expect(result).toContain('登录链接')
  expect(result).toContain('明确批准')
})
it('desktop does not promise camera capture and web hides unsupported native scanner', async () => {
  mode.native=true;mode.mobile=false
  expect(await html()).not.toContain('capture="environment"')
  mode.native=false
  expect(await html()).not.toContain('campus-app-qr-entry')
})
