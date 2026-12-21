/**
 * 导出中心跨原生宿主保存桥接（Tauri + HarmonyOS NEXT 免宽权 Picker，#1503）。
 */
import { invokeNative } from '../../platform/native'
import { isHarmonyRuntime } from '../../platform/runtime'

export interface NativeExportSaveResult {
  path: string
  saved_to?: string
  canceled?: boolean
}

export const saveNativeExportFile = async (
  fileName: string,
  mimeType: string,
  contentBase64: string,
  preferMedia = false
): Promise<NativeExportSaveResult> => {
  if (isHarmonyRuntime()) {
    const { exportFileOnHarmony } = await import('../../platform/adapters/harmony')
    const pickerRes = await exportFileOnHarmony({
      fileName,
      mimeType,
      contentBase64,
      preferMedia
    })
    if (pickerRes) {
      if (pickerRes.canceled) {
        return { path: '', saved_to: 'canceled', canceled: true }
      }
      if (pickerRes.ok) {
        return { path: pickerRes.uri || fileName, saved_to: pickerRes.savedTo }
      }
    }
  }
  return invokeNative<NativeExportSaveResult>('save_export_file', {
    req: {
      fileName,
      mimeType,
      contentBase64,
      preferMedia
    }
  })
}
