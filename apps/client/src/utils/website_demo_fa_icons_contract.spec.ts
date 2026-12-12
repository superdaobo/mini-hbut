import { describe, expect, it } from 'vitest'
import { readContractSource, readContractTree } from './contract_source_test'

const FA_NON_ICON_CLASSES = new Set([
  'fa-solid',
  'fa-regular',
  'fa-brands',
  'fa-light',
  'fa-thin',
  'fa-duotone',
  'fa-sharp',
  'fa-fw',
  'fa-spin',
  'fa-pulse',
  'fa-lg',
  'fa-sm',
  'fa-xs',
  'fa-2x',
  'fa-3x',
  'fa-ul',
  'fa-li',
  'fa-border',
  'fa-pull-left',
  'fa-pull-right',
  'fa-rotate-90',
  'fa-rotate-180',
  'fa-rotate-270',
  'fa-flip-horizontal',
  'fa-flip-vertical',
  'fa-stack',
  'fa-stack-1x',
  'fa-stack-2x',
  'fa-inverse'
])

const extractFaIconClasses = (source: string): string[] => {
  const matches = source.match(/\bfa-[a-z0-9-]+\b/g) || []
  return [...new Set(matches.filter((token) => !FA_NON_ICON_CLASSES.has(token)))].sort()
}

describe('website-demo FontAwesome 极简图标子集与瘦身契约 (#1423)', () => {
  const subsetCss = readContractSource('src/styles/website-demo-fa-icons.css')

  it('覆盖首页仪表盘与常用视图引用的全部 fa-* 图标（含别名与 regular 线框图标）', () => {
    const filesToCheck = [
      'src/templates/views/Dashboard.html',
      'src/components/Dashboard.vue',
      'src/config/dashboard_modules.ts',
      'src/features/appCenter/components/HomeRecommendedApps.vue',
      'src/components/GradeView.vue',
      'src/templates/views/SettingsView.html',
      'src/components/AnnouncementDetailModal.vue'
    ]

    const home = readContractTree('src/features/home', /(?<!\.spec)\.(?:vue|ts|js|html)$/)
    const requiredIcons = new Set(extractFaIconClasses(home))
    for (const file of filesToCheck) {
      for (const cls of extractFaIconClasses(readContractSource(file))) {
        requiredIcons.add(cls)
      }
    }

    const available = new Set([...subsetCss.matchAll(/\.(fa-[a-z0-9-]+)(?=\s*[,{}])/g)].map(hit => hit[1]))
    const missing = [...requiredIcons].filter((cls) => !available.has(cls))
    expect(missing).toEqual([])

    // 确认 regular 线框样式均已生成专用规则
    for (const regIcon of ['fa-calendar', 'fa-calendar-alt', 'fa-check-circle', 'fa-clock', 'fa-bell']) {
      expect(subsetCss).toContain(`.far.${regIcon}`)
      expect(subsetCss).toContain(`.fa-regular.${regIcon}`)
    }

    // 严禁在子集 CSS 规则中引用全量 woff2 字体（剔除头部说明注释后校验）
    const cssRulesOnly = subsetCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(cssRulesOnly).not.toMatch(/\.woff2?|fa-solid-900/i)
    expect(cssRulesOnly).toContain('mask-image:')
    expect(cssRulesOnly).toContain('background-color: currentColor')
  })

  it('icon_fonts.ts 与 main.ts 在官网演示模式下跳过全量 FontAwesome 与 Markdown/KaTeX', () => {
    const iconFontsSource = readContractSource('src/utils/icon_fonts.ts')
    const mainSource = readContractSource('src/main.ts')

    expect(iconFontsSource).toContain("import.meta.env.VITE_WEBSITE_DEMO === '1'")
    expect(iconFontsSource).toContain("import('../styles/website-demo-fa-icons.css')")
    expect(mainSource).toContain("import.meta.env.VITE_WEBSITE_DEMO === '1'")
    // 非演示分支仍保留完整能力，确保正常客户端零回归
    expect(iconFontsSource).toContain("@fortawesome/fontawesome-free/css/fontawesome.css")
    expect(mainSource).toContain("import('./utils/markdown')")
  })

  it('ScheduleView.vue 懒加载教师课表组件且 qrcode.js 允许 Vite 正常打包离线二维码', () => {
    const scheduleSource = readContractSource('src/components/ScheduleView.vue')
    const qrcodeSource = readContractSource('src/utils/qrcode.js')

    expect(scheduleSource).toContain('defineAsyncComponent')
    expect(scheduleSource).not.toMatch(/import\s+TeacherClassScheduleView\s+from/)
    expect(scheduleSource).not.toMatch(/import\s+TeacherRoomScheduleView\s+from/)
    expect(qrcodeSource).toContain("import('qrcode')")
    expect(qrcodeSource).not.toContain('@vite-ignore')
  })
})
