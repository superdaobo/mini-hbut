import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readDarkModeCss } from './test_css_bundle'
import { describe, expect, it } from 'vitest'
import { readAppContractSources } from './contract_source_test'

const sourcePath = (path: string) => resolve(process.cwd(), path)
const readSource = (path: string) => {
  const resolved = sourcePath(path)
  return existsSync(resolved) ? readFileSync(resolved, 'utf8') : ''
}

describe('me quick links frontend contract', () => {
  it('adds Me page entries that navigate to school_website and quick_links', () => {
    const source = readSource('src/components/MeView.vue')

    expect(source).toContain("const handleOpenSchoolWebsite = () => emit('navigate', 'school_website')")
    expect(source).toContain("const handleOpenQuickLinks = () => emit('navigate', 'quick_links')")
    // App Store 策略门闩：登录且 isViewAllowed 时才展示（默认全功能构建仍为 true）
    expect(source).toContain('showSchoolWebsite')
    expect(source).toContain('showQuickLinks')
    expect(source).toContain('v-if="showSchoolWebsite"')
    expect(source).toContain('v-if="showQuickLinks"')
    expect(source).toContain('@click="handleOpenSchoolWebsite"')
    expect(source).toContain('@click="handleOpenQuickLinks"')
    // #794 文案 t() 化后锚点同步更新为 i18n key
    expect(source).toContain("t('me.grid.schoolWebsite')")
    expect(source).toContain("t('me.grid.quickLinks')")
  })

  it('requires login before entering school_website or quick_links', () => {
    const appSource = readAppContractSources()
    const navSource = readSource('src/navigation/app_navigation.ts')

    expect(navSource).toContain('LOGIN_REQUIRED_ME_VIEWS')
    expect(navSource).toContain('isLoginRequiredView')
    expect(appSource).toContain('ensureLoginRequiredViewAccess')
    expect(appSource).toMatch(/case 'school_website':[\s\S]{0,80}if \(!isLoggedIn\) return null/)
    expect(appSource).toMatch(/case 'quick_links':[\s\S]{0,80}if \(!isLoggedIn\) return null/)
  })

  it('registers school_website and quick_links as Me sub views in App.vue', () => {
    const appSource = readAppContractSources()
    const navSource = readSource('src/navigation/app_navigation.ts')

    expect(appSource).toContain("const loadSchoolWebsiteView: Loader = () => import('../components/SchoolWebsiteView.vue')")
    expect(appSource).toContain("const loadQuickLinksView: Loader = () => import('../components/QuickLinksView.vue')")
    expect(appSource).toContain('school_website: createAsyncPage(loadSchoolWebsiteView)')
    expect(appSource).toContain('quick_links: createAsyncPage(loadQuickLinksView)')
    expect(navSource).toMatch(/ME_SUB_VIEWS\s*=\s*\[[\s\S]*'school_website'/)
    expect(navSource).toMatch(/ME_SUB_VIEWS\s*=\s*\[[\s\S]*'quick_links'/)
    expect(navSource).toMatch(/HIERARCHICAL_PARENT_VIEW_MAP[\s\S]*school_website:\s*'me'/)
    expect(navSource).toMatch(/HIERARCHICAL_PARENT_VIEW_MAP[\s\S]*quick_links:\s*'me'/)
    expect(appSource).toMatch(/VIEW_PREFETCHERS[\s\S]*school_website:\s*loadSchoolWebsiteView/)
    expect(appSource).toMatch(/VIEW_PREFETCHERS[\s\S]*quick_links:\s*loadQuickLinksView/)
    expect(appSource).toContain("case 'school_website':")
    expect(appSource).toContain("case 'quick_links':")
    expect(appSource).toContain('VIEW_COMPONENTS.school_website')
    expect(appSource).toContain('VIEW_COMPONENTS.quick_links')
    expect(appSource).toContain('back: handlers.handleBackToMe')
  })

  it('provides a school website page with iframe embed and external fallback', () => {
    const viewPath = 'src/components/SchoolWebsiteView.vue'
    const source = readSource(viewPath)
    const embedUtil = readSource('src/utils/school_website_embed.ts')

    expect(existsSync(sourcePath(viewPath))).toBe(true)
    expect(existsSync(sourcePath('src/utils/school_website_embed.ts'))).toBe(true)
    expect(embedUtil).toContain("export const SCHOOL_WEBSITE_URL = 'https://www.hbut.edu.cn/'")
    expect(embedUtil).toContain('mountSchoolWebsiteEmbed')
    expect(embedUtil).toContain('measureSchoolWebsiteEmbedBounds')
    expect(embedUtil).toContain('school_website_embed_open')
    expect(embedUtil).toContain('school_website_embed_resize')
    expect(embedUtil).toContain('school_website_embed_close')
    expect(embedUtil).toContain('isTauriDesktopRuntime')
    expect(embedUtil).toContain('external-open')
    expect(embedUtil).toContain('probeSchoolWebsiteProxyReachable')
    expect(source).toContain('resolveSchoolWebsiteEmbedMode')
    expect(source).toContain('mountSchoolWebsiteEmbed')
    expect(source).toContain('<iframe')
    // #794 文案 t() 化后锚点同步更新为 i18n key
    expect(source).toContain("t('web.openInBrowser')")
    expect(source).toContain('openExternal')
  })

  it('provides a quick links page that opens campus portals externally', () => {
    const viewPath = 'src/components/QuickLinksView.vue'
    const source = readSource(viewPath)

    expect(existsSync(sourcePath(viewPath))).toBe(true)
    expect(source).toContain('https://e.hbut.edu.cn/')
    expect(source).toContain('https://i.chaoxing.com/')
    // i18n 迁移（#786）：门户名存 i18n key（专名 zh/en 同值），渲染时经 t() 取词
    expect(source).toContain('home.quick_links.portal.title')
    expect(source).toContain('home.quick_links.chaoxing.title')
    expect(source).toContain('openExternal')
    expect(source).toContain('showToast')
  })

  it('registers school website embed commands in Rust', () => {
    const source = readSource('src-tauri/src/lib.rs')
    const moduleSource = readSource('src-tauri/src/modules/school_website_embed.rs')

    expect(source).toContain('modules::school_website_embed::school_website_embed_open')
    expect(source).toContain('modules::school_website_embed::school_website_embed_resize')
    expect(source).toContain('modules::school_website_embed::school_website_embed_close')
    expect(moduleSource).toContain('on_navigation')
    expect(moduleSource).toContain('on_new_window')
    expect(moduleSource).toContain('.hbut.edu.cn')
  })

  it('adds dark mode overrides for the new Me sub pages', () => {
    const source = readDarkModeCss()

    expect(source).toContain('html.dark .school-website-view')
    expect(source).toContain('html.dark .quick-links-view')
  })
})
