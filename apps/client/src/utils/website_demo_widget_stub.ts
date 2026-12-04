/**
 * 官网离线演示包专用桌面小组件空实现桩。
 * 网页端不存在 Android/iOS 原生桌面小组件，编译期通过 vite.website-demo.config.ts 替换
 * 原 widget_bridge（~33 KB），避免无用原生桥接逻辑进入 /app-demo 首屏预加载。
 */
export type NativeWidgetThemeMode = 'system' | 'light' | 'dark'

export function resolveWeekIndexForSnapshot(_now: Date = new Date()): number {
  return 1
}

export async function afterScheduleRefresh(..._args: unknown[]): Promise<void> {}

export async function tryWriteSnapshotFromCache(_sid: string): Promise<void> {}

export async function clearWidgetForLogout(): Promise<void> {}

export async function debugWidgetPaths(): Promise<unknown> {
  return null
}

export async function writeElectricityToWidget(_data: unknown): Promise<void> {}

export async function writeExamToWidget(_data: unknown): Promise<void> {}

export async function writeTodayEventsToWidget(..._args: unknown[]): Promise<void> {}

export async function writeWidgetThemeColor(_color: string): Promise<void> {}

export async function writeWidgetThemeMode(_mode: NativeWidgetThemeMode): Promise<void> {}
