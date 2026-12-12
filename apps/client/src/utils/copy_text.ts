/** 仅在用户主动点击后写入给定文本，旧 WebView 下用临时选区。 */
export async function copyTextWithFallback(text: unknown): Promise<boolean> {
  const content = String(text ?? '').trim()
  if (!content) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content)
      return true
    }
  } catch { /* 兼容未提供原生剪贴板权限的宿主 */ }
  if (typeof document === 'undefined' || !document.body || !document.execCommand) return false
  const previous = document.activeElement
  const textarea = document.createElement('textarea')
  try {
    textarea.value = content
    textarea.readOnly = true
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    document.body.appendChild(textarea)
    textarea.select()
    return document.execCommand('copy') === true
  } catch {
    return false
  } finally {
    textarea.remove()
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
  }
}
