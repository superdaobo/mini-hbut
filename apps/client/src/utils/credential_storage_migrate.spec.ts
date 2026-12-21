import { beforeEach, describe, expect, it, vi } from 'vitest'

const invokeNative = vi.fn()
const memoryStore = new Map<string, string>()

function installLocalStorageMock() {
  memoryStore.clear()
  const api = {
    getItem: (key: string) => (memoryStore.has(String(key)) ? memoryStore.get(String(key))! : null),
    setItem: (key: string, value: string) => {
      memoryStore.set(String(key), String(value))
    },
    removeItem: (key: string) => {
      memoryStore.delete(String(key))
    },
    clear: () => memoryStore.clear(),
    key: (index: number) => Array.from(memoryStore.keys())[index] ?? null,
    get length() {
      return memoryStore.size
    }
  }
  Object.defineProperty(globalThis, 'localStorage', {
    value: api,
    configurable: true,
    writable: true
  })
}

vi.mock('../platform/native', () => ({
  isTauriRuntime: () => true,
  isNativeHostRuntime: () => true,
  invokeNative: (...args: unknown[]) => invokeNative(...args)
}))

vi.mock('./encryption.js', () => ({
  encryptData: async (data: { password?: string }) =>
    JSON.stringify({ __enc: true, password: data?.password || '' }),
  decryptData: async (raw: string) => {
    const parsed = JSON.parse(raw)
    if (parsed?.__enc) return { password: parsed.password }
    return parsed
  }
}))

describe('credential_storage migrateLegacyCredential', () => {
  beforeEach(() => {
    installLocalStorageMock()
    localStorage.setItem('hbu_username', '2510231106')
    invokeNative.mockReset()
  })

  function useVault() {
    const data = new Map<string, string>()
    invokeNative.mockImplementation(async (cmd: string, args: { accountKey: string; password: string }) => {
      if (cmd === 'save_remembered_credential') data.set(args.accountKey, args.password)
      if (cmd === 'delete_remembered_credential') data.delete(args.accountKey)
      if (cmd === 'load_remembered_credential') return data.get(args.accountKey) ?? null
    })
    return data
  }

  it('uses only system storage and does not back up failed writes to the WebView', async () => {
    const { saveRememberedCredential } = await import('./credential_storage')
    const data = useVault()
    expect(await saveRememberedCredential('campus:fixture', 'one')).toBe(true)
    expect(data.has('campus:fixture')).toBe(true)
    invokeNative.mockRejectedValueOnce(new Error('offline'))
    expect(await saveRememberedCredential('campus:fixture', 'two')).toBe(false)
    expect(Array.from(memoryStore.keys())).toEqual(['hbu_username'])
  })

  it('moves individual legacy records only after verification and retains the shared key until the last one', async () => {
    const { loadRememberedCredential } = await import('./credential_storage')
    const data = useVault()
    const root = 'hbu_device_crypto_key_v2'
    localStorage.setItem(root, 'fixture')
    for (const k of ['cx:a', 'campus:b']) {
      localStorage.setItem('cred:' + k, JSON.stringify({ __enc: true, password: 'sample' }))
    }
    expect(await loadRememberedCredential('cx:a')).toBe('sample')
    expect(localStorage.getItem('cred:cx:a')).toBeNull()
    expect(localStorage.getItem(root)).toBeTruthy()
    expect(await loadRememberedCredential('campus:b')).toBe('sample')
    expect(localStorage.getItem(root)).toBeNull()
    expect(data.size).toBe(2)
  })

  it('does not shadow a vault error or recreate a forgotten entry during an in-flight migration', async () => {
    const { loadRememberedCredential, deleteRememberedCredential } = await import('./credential_storage')
    const data = useVault()
    const key = 'cx:fixture'
    localStorage.setItem('cred:' + key, JSON.stringify({ __enc: true, password: 'sample' }))
    invokeNative.mockRejectedValueOnce(new Error('locked'))
    expect(await loadRememberedCredential(key)).toBe('')
    expect(data.size).toBe(0)
    expect(localStorage.getItem('cred:' + key)).toBeTruthy()
    await Promise.all([loadRememberedCredential(key), deleteRememberedCredential(key)])
    expect(data.has(key)).toBe(false)
    expect(localStorage.getItem('cred:' + key)).toBeNull()
  })

  it('does not bypass an unavailable OS store with a second password lookup', async () => {
    const { loadPortalRememberedPassword } = await import('./credential_storage')
    invokeNative.mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce('stale')
    expect(await loadPortalRememberedPassword('locked-fixture')).toBe('')
    expect(invokeNative.mock.calls).toEqual([
      ['load_remembered_credential', { accountKey: 'hbut:locked-fixture' }]
    ])
  })

  it('never associates a legacy login with another account or replaces a newer stored value', async () => {
    const { migrateLegacyCredential } = await import('./credential_storage')
    const data = useVault()
    const current = 'hbut:2510231106'
    const legacyPasswordKey = 'hbu_credentials'
    localStorage.setItem(legacyPasswordKey, 'old-value')
    await migrateLegacyCredential({ accountKey: 'hbut:other', legacyPasswordKey })
    expect(invokeNative).not.toHaveBeenCalled()
    data.set(current, 'updated-value')
    await migrateLegacyCredential({ accountKey: current, legacyPasswordKey })
    expect(data.get(current)).toBe('updated-value')
    expect(localStorage.getItem(legacyPasswordKey)).toBe('old-value')
  })

  it('saves one record per distinct login and forgets both an alias and its student ID', async () => {
    const { syncPortalRememberCredential, ensureRememberedPasswordCached } = await import('./credential_storage')
    const data = useVault()
    const id = 'fixtureLogin'
    await syncPortalRememberCredential({ username: id, studentId: id, password: 'sample' })
    await ensureRememberedPasswordCached(id)
    expect(invokeNative.mock.calls.filter(([cmd]) => cmd === 'save_remembered_credential')).toHaveLength(1)
    data.set('hbut:alias', 'sample')
    await syncPortalRememberCredential({ username: 'alias', studentId: id, remember: false })
    expect(data.size).toBe(0)
  })

  it('does not save damaged encrypted records as passwords', async () => {
    const { migrateLegacyCredential } = await import('./credential_storage')
    const data = useVault()
    for (const value of ['{broken', 'a'.repeat(64)]) {
      localStorage.setItem('hbu_credentials', value)
      await migrateLegacyCredential({ accountKey: 'hbut:2510231106', legacyPasswordKey: 'hbu_credentials' })
      expect(data.size).toBe(0)
      expect(localStorage.getItem('hbu_credentials')).toBe(value)
    }
  })

  it('does not remove legacy key when new store cannot verify password', async () => {
    const { migrateLegacyCredential, buildHbutAccountKey } = await import(
      './credential_storage.js'
    )

    localStorage.setItem('hbu_credentials', 'legacy-secret-pass')
    invokeNative.mockImplementation(async (cmd: string) => {
      if (cmd === 'save_remembered_credential') return
      if (cmd === 'load_remembered_credential') return ''
      return null
    })

    const setItem = localStorage.setItem.bind(localStorage)
    localStorage.setItem = ((k: string, v: string) => {
      if (String(k).startsWith('cred:')) return
      return setItem(k, v)
    }) as typeof localStorage.setItem

    await migrateLegacyCredential({
      legacyPasswordKey: 'hbu_credentials',
      accountKey: buildHbutAccountKey('2510231106')
    })

    expect(localStorage.getItem('hbu_credentials')).toBe('legacy-secret-pass')
  })

  it('removes legacy key only after verified native read', async () => {
    const { migrateLegacyCredential, buildHbutAccountKey, loadRememberedCredential } =
      await import('./credential_storage.js')

    localStorage.setItem('hbu_credentials', 'legacy-ok-pass')
    const store = new Map<string, string>()
    invokeNative.mockImplementation(async (cmd: string, args?: { accountKey?: string; password?: string }) => {
      if (cmd === 'save_remembered_credential') {
        store.set(String(args?.accountKey || ''), String(args?.password || ''))
        return
      }
      if (cmd === 'load_remembered_credential') {
        return store.get(String(args?.accountKey || '')) || ''
      }
      return null
    })

    await migrateLegacyCredential({
      legacyPasswordKey: 'hbu_credentials',
      accountKey: buildHbutAccountKey('2510231106')
    })

    expect(localStorage.getItem('hbu_credentials')).toBeNull()
    const loaded = await loadRememberedCredential(buildHbutAccountKey('2510231106'))
    expect(loaded).toBe('legacy-ok-pass')
  })
})
