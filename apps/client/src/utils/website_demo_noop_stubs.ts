/**
 * 官网离线演示包专用原生/调试辅助模块空实现桩集合。
 * 网页演示环境不执行本地热更新、截图导出和远程调试桥接，编译期替换以精简 /app-demo 首屏体积。
 */
export const getHotUpdateStorageLayout = () => ({
  rootDir: '',
  stagingDir: '',
  currentDir: '',
  stateFile: '',
})
export const checkHotBundleManifest = async () => ({ available: false, reason: 'website-demo' })
export const downloadHotBundle = async () => ({ ok: false })
export const verifyHotBundle = async () => ({ ok: false })
export const stageHotBundle = async () => ({ ok: false })
export const markHotBundleForNextLaunch = async () => ({ ok: false })
export const rollbackHotBundle = async () => ({ ok: false })
export const readHotBundleState = async () => ({
  currentVersion: '',
  pendingVersion: '',
  failedVersions: [],
  lastCheckAt: '',
})
export const writeMockHotBundleState = async () => {}
export const writeHotBundleBytesForTest = async () => {}

export const CAPTURE_READY_TIMEOUT_MS = 3000
export const blobToDataUrl = async (): Promise<string> => ''
export const waitForCaptureReady = async () => {}
export const resolveCaptureTarget = (): HTMLElement => document.body
export const resolveCaptureBackgroundColor = (): string => '#ffffff'
export const captureElementToBlob = async (): Promise<Blob> => new Blob()
export const renderElementToCanvas = async (): Promise<HTMLCanvasElement> => document.createElement('canvas')

export const DEBUG_SCREENSHOT_CAPTURE_TIMEOUT_MS = 12_000
export const escapeCssAttributeValue = (value: string): string => String(value ?? '')
export const executeDebugScreenshotRequest = async () => ({ ok: false })
export const resolveDebugScreenshotBackgroundColor = (): string => '#ffffff'
export const initDebugBridgeClient = async () => {}
