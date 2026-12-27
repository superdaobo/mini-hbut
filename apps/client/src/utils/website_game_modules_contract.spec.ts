import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRegistryGameAdapter } from '../../../../website/modules-src/_sdk/src/index.js'
import { DEFAULT_MODULE_CENTER, buildModuleCenterCards } from './module_center'
import { resolveModuleHostPreviewSource } from './more_modules'
import { readAppContractSources } from './contract_source_test'

const repoRoot = process.cwd()
const modulesRoot = path.join(repoRoot, '../../website', 'modules-src')

const readText = (filePath: string) => fs.readFileSync(filePath, 'utf8')
const readJson = <T = Record<string, unknown>>(filePath: string): T =>
  JSON.parse(readText(filePath)) as T

const listSourceModules = () =>
  fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => item.name)
    .filter((name) => fs.existsSync(path.join(modulesRoot, name, 'module.json')))

type SourceModule = {
  dirName: string
  id: string
  name: string
  entry_path?: string
  source_dir?: string
  disabled?: boolean
  order?: number
}

const loadSourceModules = () =>
  listSourceModules().map((dirName) => ({
    dirName,
    ...readJson<Omit<SourceModule, 'dirName'>>(path.join(modulesRoot, dirName, 'module.json'))
  }))

const enabledModules = () => loadSourceModules().filter((item) => item.disabled !== true)
const gameModuleIds = [
  'hecheng_hugongda',
  'jump_out_hbut',
  'hbut_2048',
  'clumsy_bird_hbut',
  'hbut_monopoly',
  'hbut_miner',
  'hbut_memory_match',
  'hbut_gomoku',
  'hbut_stack',
  'hbut_parking',
  'hbut_match3',
  'hbut_campus_dash',
  'hbut_fox_trap'
]
const embeddedMobileGameIds = [
  'jump_out_hbut',
  'clumsy_bird_hbut',
  'hbut_monopoly',
  'hbut_miner',
  'hbut_memory_match',
  'hbut_gomoku',
  'hbut_stack',
  'hbut_parking',
  'hbut_match3',
  'hbut_campus_dash',
  'hbut_fox_trap'
]

const modulePath = (moduleId: string, ...segments: string[]) =>
  path.join(modulesRoot, moduleId, ...segments)

describe('website 游戏模块集成契约', () => {
  it('源码模块元数据能被模块中心发现，并生成稳定 manifest 地址', () => {
    const sourceModules = enabledModules()
    const sourceIds = sourceModules.map((item) => item.id)
    const centerCards = buildModuleCenterCards({
      channel: 'main',
      catalogModules: sourceModules.map((item) => ({
        id: item.id,
        name: item.name,
        manifest_url: `https://example.com/modules/main/${item.id}/manifest.json`,
        key_required: false,
        order: item.order || 999
      }))
    })

    for (const id of gameModuleIds) {
      expect(sourceIds).toContain(id)
      const card = centerCards.find((item) => item.id === id)
      expect(card, `模块中心缺少 ${id}`).toBeTruthy()
      expect(card?.kind).toBe('remote')
      expect(card?.manifest_url).toBe(`https://example.com/modules/main/${id}/manifest.json`)
    }

    expect(DEFAULT_MODULE_CENTER.modules).toEqual([])
  })

  it('游戏模块入口顺序在源码中保持连续一致，且本地模块中心不再预置游戏', () => {
    const orderedSourceGames = enabledModules()
      .filter((item) => gameModuleIds.includes(item.id))
      .sort((a, b) => (a.order || 999) - (b.order || 999))

    expect(orderedSourceGames.map((item) => item.id)).toEqual(gameModuleIds)
    expect(orderedSourceGames.map((item) => item.order)).toEqual(
      gameModuleIds.map((_, index) => index + 1)
    )
    expect(DEFAULT_MODULE_CENTER.modules).toEqual([])
  })

  it('每个启用模块都有可构建入口，并使用相对资源 base 适配 Tauri/离线包', () => {
    for (const mod of enabledModules()) {
      expect(mod.dirName).toBe(mod.id)
      expect(mod.entry_path || 'index.html').toBe('index.html')
      expect(mod.source_dir || 'project').toBe('project')

      const projectRoot = modulePath(mod.id, mod.source_dir || 'project')
      const entryPath = path.join(projectRoot, mod.entry_path || 'index.html')
      const packagePath = path.join(projectRoot, 'package.json')
      const viteConfigPath = path.join(projectRoot, 'vite.config.js')

      expect(fs.existsSync(entryPath), `${mod.id} 缺少入口 HTML`).toBe(true)
      expect(fs.existsSync(packagePath), `${mod.id} 缺少 package.json`).toBe(true)
      expect(fs.existsSync(viteConfigPath), `${mod.id} 缺少 vite.config.js`).toBe(true)

      const packageJson = readJson<{ scripts?: Record<string, string> }>(packagePath)
      expect(packageJson.scripts?.build, `${mod.id} 缺少 build 脚本`).toBeTruthy()
      expect(readText(viteConfigPath), `${mod.id} 需要 base: './' 才能被 bundle/iframe 加载`).toMatch(
        /base:\s*['"]\.\/['"]/
      )
    }
  })

  it('重点竖屏游戏入口声明 iOS 安全区和不可缩放 viewport 契约', () => {
    for (const id of embeddedMobileGameIds) {
      const html = readText(modulePath(id, 'project', 'index.html'))
      const viewport = html.match(/<meta\s+name=["']viewport["']\s+content=["']([^"']+)["']/i)?.[1] || ''

      expect(viewport, `${id} 缺少 viewport meta`).toContain('width=device-width')
      expect(viewport, `${id} 需要锁定初始缩放`).toMatch(/initial-scale=1(?:\.0)?(?:,|$)/)
      // Pinch accessibility is compatible with game-only touch-action handling.
      if (!viewport.includes('user-scalable=no')) expect(readText(modulePath(id,'project','src','main.js'))).toContain('createSafeStage(')
      expect(viewport, `${id} 需要声明 viewport-fit=cover 以适配 iOS 安全区嵌入`).toContain(
        'viewport-fit=cover'
      )
    }
  })

  it('重点竖屏游戏页面向宿主上报高度，并声明动态视口和安全区样式契约', () => {
    for (const id of embeddedMobileGameIds) {
      const mainSource = readText(modulePath(id, 'project', 'src', 'main.js'))
      const styleSource = readText(modulePath(id, 'project', 'src', id==='hbut_campus_dash'?'theme.css':'style.css'))

      if(mainSource.includes('createSafeStage(')){
        const kit=readText(path.resolve(modulesRoot,'../playground-kit/stage.js'))
        const theme=readText(path.resolve(modulesRoot,'../playground-kit/tokens.css'))
        expect(kit).toContain('visualViewport');expect(kit).toContain('orientationchange')
        expect(kit).toContain('safe-area-inset-bottom');expect(theme).toContain('height:100dvh')
        expect(theme).toMatch(/overflow:\s*hidden/);expect(theme).toContain('overscroll-behavior')
        if(mainSource.includes('mini-hbut:module-size'))expect(mainSource).toContain('module_id: MODULE_ID')
        else{expect(mainSource).toContain("gameId:'"+id+"'");expect(kit).toMatch(/mini-hbut:module-size.*module_id:rid/)}
      }else{
        expect(mainSource).toContain('mini-hbut:module-size');expect(mainSource).toContain('module_id: MODULE_ID')
        expect(mainSource).toContain('orientationchange');expect(styleSource).toContain('--module-vh')
        expect(styleSource).toMatch(/env\(safe-area-inset-bottom/);expect(styleSource).toContain('overscroll-behavior')
      }
    }
  })

  it('新棋桌整盘缩放到可见舞台，而不靠滚动寻找底部交叉点', () => {
    const main=readText(modulePath('hbut_gomoku','project','src','main.js'))
    const style=readText(modulePath('hbut_gomoku','project','src','style.css'))
    expect(main).toContain('createSafeStage(');expect(main).toContain('getHitboxes:')
    expect(style).toMatch(/html,body,#app\{[^}]*overflow:hidden/)
  })

  it('湖工五子棋构建会清空旧 dist 资产，避免远程模块包混入历史 JS/CSS', () => {
    const packageJson = JSON.parse(
      readText(modulePath('hbut_gomoku', 'project', 'package.json'))
    )
    const viteConfig = readText(modulePath('hbut_gomoku', 'project', 'vite.config.js'))
    const cleanScript = readText(modulePath('hbut_gomoku', 'project', 'scripts', 'clean-dist.mjs'))

    expect(viteConfig).toMatch(/emptyOutDir:\s*true/)
    expect(packageJson.scripts.prebuild).toBe('node scripts/clean-dist.mjs')
    expect(cleanScript).toContain("fs.rm(distDir, { recursive: true, force: true })")
  })

  it('宿主 iframe 使用安全嵌入约束，并能从 manifest 推导远端 open_url', () => {
    const hostSource = readText(path.join(repoRoot, 'src', 'components', 'MoreModuleHostView.vue'))
    expect(hostSource).toContain('<iframe')
    expect(hostSource).toContain('referrerpolicy="no-referrer"')
    expect(hostSource).toContain("clipboard-write 'none'")
    expect(hostSource).toContain("fullscreen 'none'")
    expect(hostSource).toContain('loading="eager"')
    expect(hostSource).toContain('mini-hbut:module-size')
    // #905：iframe 消息必须校验 event.origin（旧实现只看 event.source）
    expect(hostSource).toContain('isGameFrameOriginAllowed')
    expect(hostSource).toContain('resolveGameFrameAllowedOrigins')
    expect(hostSource).toContain('event.source !== frameWindow')

    const resolved = resolveModuleHostPreviewSource(
      {
        module_id: 'jump_out_hbut',
        channel: 'main',
        version: '20260521171353-local',
        entry_path: 'index.html',
        manifest_url: 'https://hbut.6661111.xyz/modules/main/jump_out_hbut/manifest.json',
        package_url:
          'https://hbut.6661111.xyz/modules/main/jump_out_hbut/20260521171353-local/bundle.zip'
      },
      { localState: null }
    )

    expect(resolved.sourceKind).toBe('remote-site')
    expect(resolved.resolvedPreviewUrl).toBe(
      'https://hbut.6661111.xyz/modules/main/jump_out_hbut/20260521171353-local/site/index.html'
    )
    expect(resolved.entryPath).toBe('index.html')
  })

  it('所有游戏入口都会注入 Tauri 宿主上下文参数', () => {
    const moreViewSource = readText(path.join(repoRoot, 'src', 'components', 'MoreView.vue'))

    expect(moreViewSource).toContain('CONTEXT_AWARE_GAME_MODULE_IDS')
    expect(moreViewSource).toContain('CONTEXT_AWARE_GAME_MODULE_IDS.has(moduleId)')
    expect(moreViewSource).toContain('resolveGomokuRelayApi')
    expect(moreViewSource).toContain("moduleId === 'hbut_gomoku'")
    // #911 P1-⑤：relay/排行榜 base 都必须**先解析再按非空注入** ——
    // 空串注入会被游戏侧判为缺省而回落 localStorage 历史值（重新打开跨环境通道）。
    expect(moreViewSource).toContain('const rankApiBase = resolveGameRankApi()')
    expect(moreViewSource).toContain("if (rankApiBase) url.searchParams.set('rank_api', rankApiBase)")
    expect(moreViewSource).toContain('const gomokuRelayApi = resolveGomokuRelayApi()')
    expect(moreViewSource).toContain("if (gomokuRelayApi) url.searchParams.set('gomoku_api', gomokuRelayApi)")
    for (const id of gameModuleIds) {
      expect(moreViewSource, `${id} 需要携带学生信息、runtime 和 rank_api 上下文`).toContain(
        `'${id}'`
      )
    }
  })

  it('#1002 更多页改为总面板入口，11 个经典游戏改由面板承载', () => {
    const moreViewSource = readText(path.join(repoRoot, 'src', 'components', 'MoreView.vue'))
    const moduleCenterSource = readText(path.join(repoRoot, 'src', 'utils', 'module_center.js'))

    // 内置清单仍是那 11 个经典游戏（面板从远程 catalog 读取，不改内置冻结清单）
    expect(moduleCenterSource).toContain('DEFAULT_MODULE_CENTER')
    for (const id of gameModuleIds) {
      expect(moreViewSource, `${id} 仍须经由 MoreView 的打开链路`).toContain(`'${id}'`)
    }

    // #1002：更多页 = 总面板入口 —— 不再渲染主入口 / 可折叠宫格（游戏已并入面板）
    expect(moreViewSource).toContain("const PANEL_MODULE_ID = 'more_panel'")
    expect(moreViewSource).toContain('launchPanel')
    expect(moreViewSource).not.toContain('data-module-id="game_center"')
    expect(moreViewSource).not.toContain('data-module-id="classic_games"')
    expect(moreViewSource).not.toContain('v-show="classicExpanded"')
    // 游乐场对局复用既有启动链路（一次性意图），并标记 launch_surface
    expect(moreViewSource).toContain('consumeGameOpen')
    expect(moreViewSource).toContain('launch_surface')
  })

  it('Game Center 五 Tab 视图存在且 game_center 已注册到路由 / 策略', () => {
    const viewSource = readText(path.join(repoRoot, 'src', 'components', 'GameCenterView.vue'))
    for (const tab of ['home', 'games', 'rank', 'drift', 'me']) {
      expect(viewSource, `Game Center 缺少 ${tab} Tab`).toContain(`'${tab}'`)
    }
    for (const component of [
      'GameCenterHomeTab.vue',
      'GameCenterGamesTab.vue',
      'GameCenterRankTab.vue',
      'GameCenterDriftTab.vue',
      'GameCenterMeTab.vue'
    ]) {
      expect(
        fs.existsSync(path.join(repoRoot, 'src', 'components', 'game-center', component)),
        `缺少 ${component}`
      ).toBe(true)
    }

    const registrySource = readText(path.join(repoRoot, 'src', 'app', 'viewRegistry.ts'))
    expect(registrySource).toContain('game_center: createAsyncPage(loadGameCenterView)')
    const appSource = readAppContractSources()
    expect(appSource).toContain("case 'game_center':")
    expect(appSource).toContain('VIEW_COMPONENTS.game_center')
    const policySource = readText(path.join(repoRoot, 'src', 'config', 'app_store_policy.ts'))
    expect(policySource).toMatch(/APP_STORE_BLOCKED_MODULE_IDS[\s\S]*'game_center'/)
  })

  it('小游戏排行榜请求会把底层 AbortController 错误转换为可读错误', () => {
    const rankUtils = [
      modulePath('hbut_2048', 'project', 'src', 'utils', 'game_rank.js'),
      modulePath('clumsy_bird_hbut', 'project', 'src', 'utils', 'game_rank.js'),
      modulePath('hecheng_hugongda', 'project', 'src', 'utils', 'game_rank.js'),
      modulePath('jump_out_hbut', 'project', 'src', 'utils', 'game_rank.js')
    ]

    for (const filePath of rankUtils) {
      const source = readText(filePath)
      expect(source, `${filePath} 需要识别 abort/timeout 错误`).toContain('isAbortError')
      expect(source, `${filePath} 不能把 signal is aborted 原文展示给用户`).toContain('排行榜请求超时，请稍后重试')
      expect(source, `${filePath} 需要覆盖 Safari/WebView 的 abort 文案`).toContain('signal is aborted')
    }

    const hechengApp = readText(modulePath('hecheng_hugongda', 'project', 'src', 'App.vue'))
    expect(hechengApp).toContain('排行榜请求超时，请稍后重试')
    expect(hechengApp).not.toContain('return message\n    },')
  })

  it('模块宿主在运行态占满可视区，iframe 不被子页面 100vh 高度撑破', () => {
    const appSource = readAppContractSources()
    const hostSource = readText(path.join(repoRoot, 'src', 'components', 'MoreModuleHostView.vue'))

    expect(appSource).toContain("'module-host-full': currentView === 'more_module_host'")
    expect(appSource).toMatch(
      /\.app-shell\.module-host-full\s*{[\s\S]*?padding-bottom:\s*0/
    )
    expect(appSource).toMatch(/\.app-shell\.module-host-full\s*{[\s\S]*?overflow:\s*hidden/)
    expect(appSource).toMatch(
      /\.app-shell\.module-host-full\s*>\s*\.view-transition-root\s*{[\s\S]*?height:\s*100%/
    )
    expect(appSource).toMatch(
      /\.app-shell\.module-host-full\s*>\s*\.view-transition-root\s+:deep\(\.more-module-host-view\)\s*{[\s\S]*?height:\s*100% !important/
    )

    expect(hostSource).not.toContain(':style="frameShellStyle"')
    expect(hostSource).not.toContain(':style="frameStyle"')
    expect(hostSource).toMatch(
      /\.more-module-host-view\s*{[\s\S]*?height:\s*100%/
    )
    expect(hostSource).toMatch(
      /\.more-module-host-view__body\s*{[\s\S]*?padding:\s*8px 0 0/
    )
    expect(hostSource).toMatch(/\.module-frame-shell\s*{[\s\S]*?border:\s*0/)
    expect(hostSource).toMatch(/\.module-frame\s*{[\s\S]*?height:\s*100%/)
  })
})

type ArcadeContract = {
  game_id: string; order: number; status: string; ranked: boolean; classic_mirror: boolean;
  legacy_compatible: boolean; season_eligible: boolean; metric: null | { name: string; max: number; semantics: string };
  extra_schema: { additionalProperties: boolean; properties: Record<string, { type: string; maximum?: number }> };
  [key: string]: unknown
}
const arcadeSpec = readText(path.join(repoRoot, '../../docs/game-platform/game-registry.md'))
const frozenBlock = /<!-- arcade-contracts:v1 -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- \/arcade-contracts:v1 -->/.exec(arcadeSpec)
const arcadeContracts = JSON.parse(frozenBlock?.[1] ?? 'null') as ArcadeContract[]

describe('B1 街机：文档 / 模块 / SDK 三方冻结', () => {
  it('展位非总注册数：固定 12 款、11 积分游戏，原 1..11 顺序不变', () => {
    expect(arcadeContracts.map(x => x.game_id)).toEqual([
      ...gameModuleIds.filter(id => id !== 'hbut_monopoly')
    ])
    expect(arcadeContracts.map(x => x.order)).toEqual([1,2,3,4,6,7,8,9,10,11,12,13])
    expect(arcadeContracts.filter(x => x.ranked)).toHaveLength(11)
    expect(arcadeContracts.find(x => !x.ranked)?.game_id).toBe('hbut_gomoku')
  })

  it.each(arcadeContracts)('$game_id 只使用该游戏的封闭指标/额外字段', (contract) => {
    expect(contract.extra_schema.additionalProperties).toBe(false)
    expect(readJson(modulePath(contract.game_id, 'module.json')).order).toBe(contract.order)
    if (!contract.ranked) {
      expect(() => createRegistryGameAdapter(contract)).toThrow()
      return
    }
    const metric = contract.metric!
    const adapter = createRegistryGameAdapter(contract)
    const args = { score: 27, metricValue: metric.max, moveCount: 9, endedReason: 'lost' }
    expect(adapter.buildResult(args).result.metric).toEqual({ name: metric.name, value: metric.max })
    expect(() => adapter.buildResult({ ...args, metricValue: metric.max + 1 })).toThrow()
    expect(adapter.buildResult({ ...args, extra: { notAnAllowedField: 4 } }).result.extra).toEqual({})
    expect(adapter.capabilities.legacyCompatible).toBe(contract.legacy_compatible)
  })

  it.each(arcadeContracts.slice(-2))('$game_id 是仅 V2 的新模块，不降级写经典榜', (contract) => {
    const meta = readJson(modulePath(contract.game_id, 'module.json'))
    expect(meta.arcade_contract).toEqual(contract)
    // Never advertise a game before its real assets exist; C09/C10 activate it together with the project.
    if (!fs.existsSync(modulePath(contract.game_id, 'project', 'index.html'))) expect(meta.disabled).toBe(true)
    const adapter = createRegistryGameAdapter(contract)
    expect(adapter.capabilities.classicMirror).toBe(false)
    expect(adapter.capabilities.legacyCompatible).toBe(false)
    expect(adapter.leaderboard.board).toBe('verified')
    const n = contract.game_id === 'hbut_campus_dash' ? 'shieldsUsed' : 'stageIndex'
    const args = { score: 12, metricValue: 1, endedReason: 'won' }
    expect(() => adapter.buildResult({ ...args, extra: { [n]: 'bad type' }})).toThrow()
    expect(() => adapter.buildResult({ ...args, extra: { [n]: contract.extra_schema.properties[n].maximum!+1 }})).toThrow()
    expect(adapter.buildResult({ ...args, extra: { [n]: 1 } }).result.extra).toEqual({ [n]: 1 })
  })
})
