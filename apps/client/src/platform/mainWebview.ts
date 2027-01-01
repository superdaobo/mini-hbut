import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { isTauriRuntime } from './native'

// 仅供显示和提前拒绝。本人命令仍由原生端核验窗口、账号及设备证明。
export function isMainWebview() {
  try {
    return typeof window !== 'undefined' && window.self === window.top && isTauriRuntime() &&
      getCurrentWindow().label === 'main' && getCurrentWebview().label === 'main'
  } catch {
    return false
  }
}
