import { invokeNative } from '../platform/native'

// A late migration must never recreate a credential the user just forgot.
const operations = new Map<string, Promise<void>>()

function serialized<T>(accountKey: string, task: () => Promise<T>): Promise<T> {
  const previous = operations.get(accountKey) ?? Promise.resolve()
  const result = previous.then(task)
  const done = result.then(() => {}, () => {})
  operations.set(accountKey, done)
  void done.then(() => {
    if (operations.get(accountKey) === done) operations.delete(accountKey)
  })
  return result
}

const legacyDeviceKey = 'hbu_device_crypto_key_v2'

function localValue(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Retire the old WebView key only when no known encrypted record still needs it. */
export function retireWebCopy(key: string, expected?: string): void {
  try {
    if (expected !== undefined && localStorage.getItem(key) !== expected) return
    localStorage.removeItem(key)
    if (!localStorage.getItem(legacyDeviceKey)) return
    for (let i = 0; i < localStorage.length; i++) {
      const item = localStorage.key(i)
      if (!item || item.startsWith('cred:') || item.startsWith('hbu_forum_admin_secret:')
        || item === 'hbu_credentials' || item === 'hbu_cx_password') return
    }
    localStorage.removeItem(legacyDeviceKey)
  } catch {
    // Restricted WebView storage must not interrupt login or logout.
  }
}

async function read(accountKey: string): Promise<string> {
  const value: unknown = await invokeNative('load_remembered_credential', { accountKey })
  return typeof value === 'string' ? value : ''
}

async function writeVerified(accountKey: string, password: string): Promise<boolean> {
  await invokeNative('save_remembered_credential', { accountKey, password })
  return (await read(accountKey)) === password
}

export function saveNativeCredential(accountKey: string, value: string, webKey: string): Promise<boolean> {
  return serialized(accountKey, async () => {
    try {
      if (!value) {
        retireWebCopy(webKey)
        await invokeNative('delete_remembered_credential', { accountKey })
        return true
      }
      if (!await writeVerified(accountKey, value)) return false
      retireWebCopy(webKey)
      return true
    } catch {
      return false
    }
  })
}

/** The OS store is authoritative. Only a missing entry can be migrated. */
export function readNativeCredential(
  accountKey: string,
  webKey: string,
  decode: (raw: string) => Promise<string>
): Promise<string> {
  return serialized(accountKey, async () => {
    try {
      const current = await read(accountKey)
      const raw = localValue(webKey)
      if (!raw) return current
      if (current) {
        if (await decode(raw).catch(() => '') === current) retireWebCopy(webKey, raw)
        return current
      }
      const legacy = await decode(raw)
      if (!legacy || localValue(webKey) !== raw) return ''
      if (!await writeVerified(accountKey, legacy)) return ''
      retireWebCopy(webKey, raw)
      return legacy
    } catch {
      // Do not turn a locked or broken store into a missing entry or a plaintext fallback.
      return ''
    }
  })
}
