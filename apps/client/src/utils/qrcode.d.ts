// 浏览器端二维码生成类型声明（与 qrcode.js 导出对齐）
export interface QrDataUrlOptions {
  width?: number
  margin?: number
  text?: string
}

export function qrToDataURL(
  text: string,
  options?: QrDataUrlOptions
): Promise<string>
