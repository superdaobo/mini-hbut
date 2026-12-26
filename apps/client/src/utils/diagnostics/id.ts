/** 轻量 ID 生成：供命令观察器独立引用，避免引入整张模块枚举表。 */
export const newEventId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID() as string
  // For old insecure-context WebViews: correlation only, never an authentication credential.
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
export const newTrace = () => newEventId().replace(/-/g,'')
