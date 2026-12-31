/** patch_ios_camera_usage.mjs 类型声明（供 TS 契约测试 import） */
export declare const CAMERA_USAGE_KEY: string
export declare const PHOTO_LIBRARY_USAGE_KEY: string
export declare const CAMERA_USAGE_TEXT: string
export declare const PHOTO_LIBRARY_USAGE_TEXT: string
export declare const USAGE_DESCRIPTIONS: ReadonlyArray<{ key: string; text: string }>
export declare function escapeXmlText(value: string): string
export declare function unescapeXmlText(value: string): string
export declare function hasUsageDescription(xml: string, key: string, text: string): boolean
export declare function hasCameraUsage(xml: string): boolean
export declare function upsertUsageDescription(xml: string, key: string, text: string): {
  xml: string
  changed: boolean
}
export declare function upsertCameraUsage(xml: string): { xml: string; changed: boolean }
