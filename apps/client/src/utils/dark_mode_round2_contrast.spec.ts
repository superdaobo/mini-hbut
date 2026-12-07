import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readDarkModeCss } from './test_css_bundle'

/**
 * #1305 暗色二度轮调（第一批）契约：
 * 「我的」页操作区与课表/课程详情弹窗里凡写死浅底的类，必须在 dark-mode.css 有 html.dark 覆盖。
 * 类名从各自的样式源动态提取 —— 以后新增浅底块没写暗色规则会直接失败。
 */
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

/** `:global(html…)` / `::v-global(html…)` 的所有常见变体（scoped 编译都会被降级） */
const GLOBAL_HTML_SELECTOR = /(?:::v-global|:global)\(\s*html(?![A-Za-z0-9_-])/

const LIGHT_BG =
  /background(?:-color)?:\s*(#fff(?:fff)?|#f8fafc|#f3f4f6|#f1f5f9|#f0f4f8|#f6f8fb|#e8eaf6|#fce8e6|#fff7ed|#fff1f2|#fff7f7|#fee2e2|#dbeafe|#eef6ff|rgba?\(\s*255\s*,\s*255\s*,\s*255)/i

const parseRules = (css: string) => {
  const rules: { selector: string; body: string }[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) {
    const selector = m[1].trim().replace(/\s+/g, ' ')
    if (!selector || selector.startsWith('@')) continue
    rules.push({ selector, body: m[2] })
  }
  return rules
}

const lightBackgroundClasses = (css: string) => {
  const classes = new Set<string>()
  for (const rule of parseRules(css)) {
    if (rule.selector.startsWith('html.dark')) continue
    if (!LIGHT_BG.test(rule.body)) continue
    for (const match of rule.selector.matchAll(/\.([a-zA-Z][\w-]{2,})/g)) classes.add(match[1])
  }
  return [...classes]
}

const darkCovers = (darkCss: string, cls: string) =>
  new RegExp(`html\\.dark[^{}]*\\.${cls}(?![\\w-])`).test(darkCss)

/** 递归收集 src 下的 .vue/.css（排除测试与 node_modules） */
const collectStyleSources = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      collectStyleSources(full, out)
    } else if (/\.(vue|css)$/.test(entry.name) && !/\.spec\./.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

describe('dark mode round 2 · stage 1 (#1305)', () => {
  const dark = readDarkModeCss()
  const meCss = readSource('src/components/MeView.scoped.css')
  const detailVue = readSource('src/features/schedule/components/ScheduleCourseDetail.vue')
  const gridVue = readSource('src/features/schedule/components/ScheduleGrid.vue')
  const modalCss = readSource('src/features/schedule/styles/modal.css')

  // 组件可以在自己的 <style> 里写 `html.dark` 块（如 #869 的移除按钮），也算已覆盖
  const detailCss = detailVue.slice(detailVue.indexOf('<style'))
  const gridCss = gridVue.slice(gridVue.indexOf('<style'))

  it('「我的」页所有浅底类都有暗色覆盖', () => {
    const combined = dark + meCss
    const missing = lightBackgroundClasses(meCss).filter((cls) => !darkCovers(combined, cls))
    expect(missing).toEqual([])
  })

  it('课表课程详情弹窗所有浅底类都有暗色覆盖', () => {
    const combined = dark + detailCss + modalCss
    const missing = [
      ...lightBackgroundClasses(detailCss),
      ...lightBackgroundClasses(modalCss)
    ].filter((cls) => !darkCovers(combined, cls))
    expect(missing).toEqual([])
  })

  it('禁止再用 :global(html…)：scoped 编译器会丢掉后续选择器', () => {
    const root = resolve(process.cwd(), 'src')
    const offenders = collectStyleSources(root)
      // 全局样式文件的注释里会提到这个写法，本身不参与 scoped 编译
      .filter((file) => {
        const normalized = file.replace(/\\/g, '/')
        return !normalized.endsWith('/styles/dark-mode.css') && !normalized.includes('/styles/dark/')
      })
      .filter((file) => GLOBAL_HTML_SELECTOR.test(readFileSync(file, 'utf8')))
      .map((file) => file.replace(root, 'src'))
    expect(offenders).toEqual([])
  })

  it('门禁正则覆盖 :global(html…) 的常见变体', () => {
    const samples = [
      ':global(html.dark) .x { color: red }',
      ":global(html[data-theme='graphite_night']) .x { color: red }",
      ":global(html:is(.dark, [data-theme='graphite_night'])) .x { color: red }",
      ':global( html.dark) .x { color: red }',
      ':global(\nhtml.dark) .x { color: red }',
      '::v-global(html.dark) .x { color: red }',
      ':global(html:not(.dark)) .x { color: red }'
    ]
    for (const sample of samples) {
      expect(GLOBAL_HTML_SELECTOR.test(sample), sample).toBe(true)
    }
  })

  it('全局样式不得出现 :deep()/:slotted()（非 SFC CSS 中是无效伪类）', () => {
    expect(dark).not.toMatch(/:deep\(|:slotted\(/)
  })

  it('第二批页面里「严重不可读」的类都有暗色覆盖（防止回退）', () => {
    const critical = [
      'html.dark .campus-network-view .status-value',
      'html.dark .campus-network-view .field > span',
      'html.dark .classroom-page .classroom-result-meta strong',
      'html.dark .library-view .search-panel .summary',
      'html.dark .ai-view .debug-pill',
      'html.dark .electricity-page .ibar-val',
      'html.dark .cx-hub .hero-row p',
      'html.dark .cx-inbox-title.unread',
      'html.dark .grade-view .grade-card .credit',
      'html.dark .search-btn',
      'html.dark .towergo-view .tg-tabs--overlay',
      'html.dark .logo-text'
    ]
    const missing = critical.filter((selector) => !dark.includes(selector))
    expect(missing).toEqual([])
  })

  it('课表课程卡/今日列/节次有暗色覆盖', () => {
    const combined = dark + gridCss
    const missing = lightBackgroundClasses(gridCss).filter((cls) => !darkCovers(combined, cls))
    expect(missing).toEqual([])
  })

  it('#1445 校历更新时间徽标不得用浅底 !important 盖过暗色样式', () => {
    const calendarVue = readSource('src/components/CalendarView.vue')
    const calendarCss = calendarVue.slice(calendarVue.indexOf('<style'))
    const updatedAtRules = parseRules(calendarCss).filter((r) =>
      r.selector.includes('.calendar-updated-at')
    )
    expect(updatedAtRules.length).toBeGreaterThan(0)
    for (const rule of updatedAtRules) {
      expect(rule.body, rule.selector).not.toMatch(/!important/i)
      expect(rule.body, rule.selector).not.toMatch(/background(?:-color)?:\s*#f0f4f8\s*;/i)
    }
  })

  it('#1445 课表抽屉兜底色不得用通配 [class*="drawer"] !important 盖过遮罩/分段高亮/操作按钮', () => {
    const rules = parseRules(dark.replace(/\/\*[\s\S]*?\*\//g, ''))
    const wildcardDrawerFallback =
      /(?:^|,)\s*html\.dark\s+\.schedule-view\s+\[class\*=["']drawer["']\]/
    const importantColors = /(?:^|;)\s*(?:background(?:-color)?|color)\s*:[^;]*!important/i

    expect(rules.filter(({ selector, body }) =>
      wildcardDrawerFallback.test(selector) && importantColors.test(body)
    )).toEqual([])
  })

  it('#1445 暗色基础规则不得带 !important 压死同组件的无 !important 变体规则', () => {
    const rules = parseRules(dark.replace(/\/\*[\s\S]*?\*\//g, ''))
    const parseDecls = (body: string) => {
      const map = new Map<string, boolean>()
      for (const raw of body.split(';')) {
        const idx = raw.indexOf(':')
        if (idx === -1) continue
        const prop = raw.slice(0, idx).trim().toLowerCase()
        const val = raw.slice(idx + 1).trim()
        if (!prop || !val) continue
        map.set(prop, /!important\s*$/i.test(val))
      }
      return map
    }
    const baseVariantPairs: Array<{ base: string; variant: string; props: string[] }> = [
      {
        base: 'html.dark .privacy-data-view .link-btn, html.dark .privacy-data-view .action-btn',
        variant: 'html.dark .privacy-data-view .action-btn.danger',
        props: ['background', 'border-color', 'color']
      },
      {
        base: 'html.dark .ghost-btn, html.dark .link-btn',
        variant: 'html.dark .privacy-data-view .link-btn, html.dark .privacy-data-view .action-btn',
        props: ['color']
      },
      {
        base: 'html.dark .schedule-view .drawer-action',
        variant: 'html.dark .schedule-view .drawer-action.ghost',
        props: ['background', 'border', 'color', 'box-shadow']
      },
      {
        base: 'html.dark .schedule-view .drawer-action',
        variant: 'html.dark .schedule-view .drawer-action.add-course',
        props: ['background', 'box-shadow']
      },
      {
        base: 'html.dark .detail-score',
        variant: 'html.dark .grade-view .detail-score.excellent',
        props: ['color']
      },
      {
        base: 'html.dark .campus-network-view .toggle',
        variant: 'html.dark .campus-network-view .toggle.on',
        props: ['background']
      },
      {
        base: 'html.dark .settings-view .debug-level',
        variant: 'html.dark .settings-view .debug-log-item.lvl-info .debug-level',
        props: ['background', 'color']
      },
      {
        base: 'html.dark .settings-view .debug-level',
        variant: 'html.dark .settings-view .debug-log-item.lvl-error .debug-level',
        props: ['background', 'color']
      },
      {
        base: 'html.dark body .config-editor .tab-btn',
        variant: 'html.dark body .config-editor .tab-btn.active',
        props: ['background', 'color']
      },
      {
        base: 'html.dark .ios26-select-item-label',
        variant: 'html.dark .ios26-select-item.is-active .ios26-select-item-label',
        props: ['color']
      },
      {
        base: 'html.dark .offline-banner',
        variant: 'html.dark body .calendar-view .offline-banner',
        props: ['background', 'background-color', 'color']
      }
    ]

    for (const pair of baseVariantPairs) {
      const baseRule = rules.find((r) => r.selector === pair.base)
      const variantRule = rules.find((r) => r.selector === pair.variant)
      expect(baseRule, `missing base rule: ${pair.base}`).toBeDefined()
      expect(variantRule, `missing variant rule: ${pair.variant}`).toBeDefined()
      const baseDecls = parseDecls(baseRule!.body)
      const variantDecls = parseDecls(variantRule!.body)
      for (const prop of pair.props) {
        const baseImp = baseDecls.get(prop) === true
        const variantHas = variantDecls.has(prop)
        const variantImp = variantDecls.get(prop) === true
        if (variantHas) {
          expect(
            baseImp && !variantImp,
            `${pair.base} 的 ${prop} 不应带 !important 压过 ${pair.variant}`
          ).toBe(false)
        }
      }
    }
  })

  it('UpdateDialog Beta 通道、通知页状态胶囊与绩点排名顶部图标回归契约', () => {
    expect(dark).toContain('html.dark .update-dialog .channel-row')
    expect(dark).toContain('html.dark .update-dialog .channel-pill')
    expect(dark).toContain("html.dark .update-dialog .channel-pill[data-channel='dev']")
    const updateVue = readSource('src/components/UpdateDialog.vue')
    expect(updateVue).toContain('color: var(--ui-text, #0f172a)')
    const notifyLegacyCss = readSource('src/styles/views/notification/legacy-and-modals.scoped.css')
    expect(notifyLegacyCss).not.toContain('48%, #fff 52%')
    const rankingVue = readSource('src/components/RankingView.vue')
    expect(rankingVue).toContain('icon="leaderboard"')
    expect(rankingVue).not.toContain('icon="emoji_events"')
  })
})
