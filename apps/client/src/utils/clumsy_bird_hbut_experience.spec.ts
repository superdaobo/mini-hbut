import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import FlappyGame, {
  GAMEPLAY_LIMITS,
  getPipeGap,
  getPipeSpawnInterval,
  getPipeSpeed
} from '../../../../website/modules-src/clumsy_bird_hbut/project/src/game/FlappyGame.js'
import * as FlappyModule from '../../../../website/modules-src/clumsy_bird_hbut/project/src/game/FlappyGame.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../')
const clumsyBirdSrcDir = path.join(rootDir, 'website/modules-src/clumsy_bird_hbut/project/src')

function readClumsyBirdSource(relativePath: string) {
  return fs.readFileSync(path.join(clumsyBirdSrcDir, relativePath), 'utf8')
}

function createMockContext() {
  // 访问器经闭包变量读写，规避对象字面量 setter 的 this 类型推断限制
  let fillStyleValue = ''
  let strokeStyleValue = ''
  let lineWidthValue = 1
  let fontValue = ''
  let textAlignValue = ''
  return {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    quadraticCurveTo: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    set fillStyle(value) { fillStyleValue = value },
    get fillStyle() { return fillStyleValue },
    set strokeStyle(value) { strokeStyleValue = value },
    get strokeStyle() { return strokeStyleValue },
    set lineWidth(value) { lineWidthValue = value },
    get lineWidth() { return lineWidthValue },
    set font(value) { fontValue = value },
    get font() { return fontValue },
    set textAlign(value) { textAlignValue = value },
    get textAlign() { return textAlignValue }
  } as unknown as CanvasRenderingContext2D & Record<string, unknown>
}

function createMockCanvas(options: {
  clientWidth?: number
  clientHeight?: number
  context?: CanvasRenderingContext2D & Record<string, unknown>
} = {}) {
  const context = options.context || createMockContext()
  return {
    parentElement: {
      clientWidth: options.clientWidth ?? 360,
      clientHeight: options.clientHeight ?? 640
    },
    style: {},
    width: 0,
    height: 0,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getContext: vi.fn(() => context)
  } as unknown as HTMLCanvasElement
}

describe('clumsy_bird_hbut experience contract', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => '0'),
      setItem: vi.fn()
    })
    vi.stubGlobal('document', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      devicePixelRatio: 2
    })
  })

  it('uses campus themed text without emoji badges in the shell and canvas prompts', () => {
    const source = readClumsyBirdSource('main.js')
    expect(source).toContain('夜航南湖')
    expect(source).toContain('书廊 → 柳岸 → 钟楼')
    expect(source).toContain("board:'classic'")
    expect(source).not.toMatch(/[🐦🏆👆]/u)
  })

  it('starts a fresh SDK run when a new flight starts', () => {
    const s = readClumsyBirdSource('main.js')
    expect(s).toMatch(/function fly\(\).*?intro[\s\S]*?sdk\.startRun\(\{replaceActive:true\}\)/)
    expect(s.match(/\.finish\(/g)).toHaveLength(1)
    expect(s).toContain('current.finish(resultOf(s,Math.max(prior,best)))')
  })

  it('keeps compact mobile controls readable in the header', () => {
    const css = readClumsyBirdSource('style.css')
    const kit = fs.readFileSync(path.join(rootDir,'website/playground-kit/tokens.css'),'utf8')
    expect(css).toMatch(/canvas\s*\{[^}]*touch-action:\s*none/)
    expect(kit).toMatch(/--pg-hit-min:\s*44px/)
    expect(kit).toMatch(/min-height:\s*var\(--pg-hit-min\)/)
  })

  it('calculates one portrait canvas layout with high-DPI backing pixels', () => {
    expect(FlappyModule).toHaveProperty('calculateFlappyCanvasLayout')

    const layout = FlappyModule.calculateFlappyCanvasLayout({
      containerWidth: 360,
      containerHeight: 640,
      devicePixelRatio: 2
    })

    expect(layout).toMatchObject({
      logicalWidth: 320,
      logicalHeight: 480,
      cssWidth: 360,
      cssHeight: 540,
      pixelWidth: 720,
      pixelHeight: 1080
    })
    expect(layout.renderScale).toBeCloseTo(2.25, 3)
  })

  it('applies the canvas layout without leaving the bitmap at logical-only size', () => {
    const canvas = createMockCanvas({ clientWidth: 360, clientHeight: 640 })
    const game = new FlappyGame(canvas)

    expect(canvas.style.width).toBe('360px')
    expect(canvas.style.height).toBe('540px')
    expect(canvas.width).toBe(720)
    expect(canvas.height).toBe(1080)
    expect(game.renderScale).toBeCloseTo(2.25, 3)
  })

  it('renders through a single logical transform after clearing the physical canvas', () => {
    const context = createMockContext()
    const canvas = createMockCanvas({ clientWidth: 360, clientHeight: 640, context })
    const game = new FlappyGame(canvas)

    game._render()

    expect(context.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 720, 1080)
    expect(context.setTransform).toHaveBeenCalledWith(2.25, 0, 0, 2.25, 0, 0)
  })

  it('uses an embedded portrait shell without fixed-body double scaling', () => {
    const css = readClumsyBirdSource('style.css')
    const kit = fs.readFileSync(path.join(rootDir,'website/playground-kit/stage.js'),'utf8')
    expect(css).not.toMatch(/body\s*\{[^}]*position:\s*fixed/s)
    expect(kit).toContain('visualViewport')
    expect(kit).toContain('safe.w-8)/width')
    expect(kit).toMatch(/Math\.max\(0,bottom-y0\)\/height/)
  })

  it('uses bounded progressive difficulty helpers', () => {
    expect(getPipeGap(0)).toBe(GAMEPLAY_LIMITS.gapInitial)
    expect(getPipeGap(80)).toBe(GAMEPLAY_LIMITS.gapMin)
    expect(getPipeGap(80)).toBeGreaterThanOrEqual(GAMEPLAY_LIMITS.gapMin)

    expect(getPipeSpeed(0)).toBe(GAMEPLAY_LIMITS.speedInitial)
    expect(getPipeSpeed(80)).toBe(GAMEPLAY_LIMITS.speedMax)
    expect(getPipeSpeed(80)).toBeLessThanOrEqual(GAMEPLAY_LIMITS.speedMax)

    expect(getPipeSpawnInterval(0)).toBe(GAMEPLAY_LIMITS.spawnInitialMs)
    expect(getPipeSpawnInterval(80)).toBe(GAMEPLAY_LIMITS.spawnMinMs)
    expect(getPipeSpawnInterval(80)).toBeGreaterThanOrEqual(GAMEPLAY_LIMITS.spawnMinMs)
  })

  it('spawns an initial campus gate when play starts', () => {
    const game = new FlappyGame(createMockCanvas())
    const states: string[] = []
    game.onStateChange = (state: string) => states.push(state)

    game._handleTap()

    expect(states).toEqual(['playing'])
    expect(game.pipes).toHaveLength(1)
    expect(game.pipes[0].x).toBeGreaterThan(230)
    expect(game.pipeTimerMs).toBeLessThan(0)
  })

  it('resets score and obstacles after game over tap without starting accidentally', () => {
    const game = new FlappyGame(createMockCanvas())

    game._handleTap()
    game.score = 3
    game.pipes.push({ x: 100, topHeight: 100, bottomY: 250, passed: false, width: 52 })
    game._gameOver()
    game._handleTap()

    expect(game.getState()).toBe('ready')
    expect(game.getScore()).toBe(0)
    expect(game.pipes).toHaveLength(0)
  })
})
