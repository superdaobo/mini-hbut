import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { VIEW_HEALTH_SELECTOR_MAP } from '../app/coordinators/LifecycleCoordinator'

const clientRoot = path.resolve(__dirname, '..')
const projectRoot = path.resolve(clientRoot, '..')

describe('白屏兜底与健康检查契约 (#1437)', () => {
  it('VIEW_HEALTH_SELECTOR_MAP 每个视图选择器都能在对应模板中找到真实根节点', () => {
    const viewTemplateMap: Record<string, string> = {
      home: path.join(clientRoot, 'templates/views/Dashboard.html'),
      schedule: path.join(clientRoot, 'components/ScheduleView.vue'),
      classroom: path.join(clientRoot, 'components/ClassroomView.vue'),
      chaoxing_hub: path.join(clientRoot, 'components/ChaoxingHubView.vue'),
      more_module_host: path.join(clientRoot, 'components/MoreModuleHostView.vue'),
      school_website: path.join(clientRoot, 'components/SchoolWebsiteView.vue'),
      more: path.join(clientRoot, 'components/MoreView.vue'),
      me: path.join(clientRoot, 'components/MeView.vue')
    }

    expect(VIEW_HEALTH_SELECTOR_MAP.classroom).toBe('.classroom-page')

    for (const [view, selector] of Object.entries(VIEW_HEALTH_SELECTOR_MAP)) {
      const filePath = viewTemplateMap[view]
      expect(filePath, `缺少 ${view} 对应模板映射`).toBeTruthy()
      const content = fs.readFileSync(filePath, 'utf8')
      const className = selector.replace(/^\./, '')
      expect(
        content.includes(className),
        `视图 ${view} 健康选择器 ${selector} 未在 ${path.basename(filePath)} 中找到`
      ).toBe(true)
    }
  })

  it('ViewErrorBoundary 使用 onErrorCaptured 拦截子视图崩溃并提供重试与返回首页操作', () => {
    const boundarySrc = fs.readFileSync(
      path.join(clientRoot, 'components/ViewErrorBoundary.vue'),
      'utf8'
    )
    const appSrc = fs.readFileSync(path.join(clientRoot, 'App.vue'), 'utf8')

    expect(boundarySrc).toContain('onErrorCaptured(')
    expect(boundarySrc).toContain('return false')
    expect(boundarySrc).toContain("emit('retry')")
    expect(boundarySrc).toContain("emit('back-home')")
    expect(appSrc).toContain("import ViewErrorBoundary from './components/ViewErrorBoundary.vue'")
    expect(appSrc).toContain('<ViewErrorBoundary')
    expect(appSrc).toContain('</ViewErrorBoundary>')
  })
})

describe('小游戏 404 自动降级与 Android 小组件暗色/零点刷新契约 (#1436, #1439)', () => {
  it('MoreModuleHostView 在游乐场远端 HTTPS-first 路径调用 probeOpenUrl 并在不可达时降级', () => {
    const hostSrc = fs.readFileSync(
      path.join(clientRoot, 'components/MoreModuleHostView.vue'),
      'utf8'
    )
    expect(hostSrc).toContain("import { probeOpenUrl } from '../utils/more_modules/core.js'")
    expect(hostSrc).toContain('verifyRemoteFirstAvailability')
    expect(hostSrc).toContain('if (tryClassicFallback())')
  })

  it('Android 小组件包含 drawable-night 暗色背景资源且补丁脚本与零点刷新调度已接线', () => {
    const nightDrawable = path.join(
      projectRoot,
      'android/app/src/main/res/drawable-night/widget_background.xml'
    )
    expect(fs.existsSync(nightDrawable)).toBe(true)
    const nightXml = fs.readFileSync(nightDrawable, 'utf8')
    expect(nightXml).toContain('#E61C1C1E')

    const patchPy = fs.readFileSync(
      path.join(projectRoot, 'scripts/patch_android_widget.py'),
      'utf8'
    )
    expect(patchPy).toContain('res/drawable-night/widget_background.xml')

    const schedulerKt = fs.readFileSync(
      path.join(projectRoot, 'android/app/src/main/java/com/hbut/mini/widget/WidgetRefreshScheduler.kt'),
      'utf8'
    )
    expect(schedulerKt).toContain('fun scheduleMidnightRefresh(')
    expect(schedulerKt).toContain('fun cancelMidnightRefresh(')
    expect(schedulerKt).toContain('setAndAllowWhileIdle(')
  })
})
