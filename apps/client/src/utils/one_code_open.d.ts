// 一码通官方应用打开助手类型声明（与 one_code_open.js 导出对齐）
export interface OneCodeAppOpenOptions {
  appCode?: string
  appName?: string
  code?: string
  name?: string
  app_code?: string
  app_name?: string
}

export interface OneCodeAppOpenPrepared {
  success: boolean
  openUrl: string
  payUrl: string
  hint: string
  message: string
  tid: string
}

export function prepareOneCodeAppOpen(
  opts?: OneCodeAppOpenOptions
): Promise<OneCodeAppOpenPrepared>

export function openOneCodeApp(
  opts?: OneCodeAppOpenOptions
): Promise<OneCodeAppOpenPrepared>
