import { isNativeHostRuntime } from '../platform/native'
import { decryptData, encryptData } from './encryption'
import { isAppStoreBuild } from '../config/app_store_policy'
import { readNativeCredential, retireWebCopy, saveNativeCredential } from './nativeCredential'

export const HBUT_CREDENTIAL_PREFIX = 'hbut:'
export const CHAOXING_CREDENTIAL_PREFIX = 'cx:'
export const CAMPUS_CREDENTIAL_PREFIX = 'campus:'

interface LegacyCredentialMigrationInput {
  legacyPasswordKey?: string
  legacyPlaintext?: string
  accountKey: string
}

interface PortalRememberCredentialInput {
  username?: string | null
  studentId?: string | null
  password?: string | null
  remember?: boolean
}

const webStorageKey = (accountKey: string): string => `cred:${accountKey}`
const portalPasswordMemory = new Map<string, string>()

export const buildHbutAccountKey = (username: unknown): string =>
  `${HBUT_CREDENTIAL_PREFIX}${String(username ?? '').trim()}`

export const buildChaoxingAccountKey = (account: unknown): string =>
  `${CHAOXING_CREDENTIAL_PREFIX}${String(account ?? '').trim()}`

export const buildCampusAccountKey = (username: unknown): string =>
  `${CAMPUS_CREDENTIAL_PREFIX}${String(username ?? '').trim()}`

export function rememberPortalPasswordInMemory(studentId: unknown, password: unknown): void {
  const sid = String(studentId ?? '').trim()
  const value = String(password ?? '').trim()
  if (sid && value) portalPasswordMemory.set(sid, value)
}

export function peekPortalPasswordInMemory(studentId: unknown): string {
  return String(portalPasswordMemory.get(String(studentId ?? '').trim()) ?? '').trim()
}

async function decodeBackup(raw: string): Promise<string> {
  const data = await decryptData(raw)
  return typeof data.password === 'string' ? data.password : ''
}

async function loadEncryptedWebBackup(accountKey: string): Promise<string> {
  try {
    const raw = localStorage.getItem(webStorageKey(accountKey))
    return raw ? await decodeBackup(raw) : ''
  } catch {
    return ''
  }
}

export async function saveRememberedCredential(
  accountKey: unknown,
  password: unknown
): Promise<boolean> {
  const key = String(accountKey ?? '').trim()
  const value = String(password ?? '')
  if (!key) return false
  const webKey = webStorageKey(key)
  if (key.startsWith(HBUT_CREDENTIAL_PREFIX)) {
    const id = key.slice(HBUT_CREDENTIAL_PREFIX.length)
    if (value) rememberPortalPasswordInMemory(id, value)
    else portalPasswordMemory.delete(id)
  }
  if (isNativeHostRuntime()) return saveNativeCredential(key, value, webKey)
  if (!value || isAppStoreBuild()) {
    retireWebCopy(webKey)
    return !value
  }
  try {
    localStorage.setItem(webKey, await encryptData({ password: value }))
    return await loadEncryptedWebBackup(key) === value
  } catch {
    return false
  }
}

export async function loadRememberedCredential(accountKey: unknown): Promise<string> {
  const key = String(accountKey ?? '').trim()
  if (!key) return ''
  if (isNativeHostRuntime()) return readNativeCredential(key, webStorageKey(key), decodeBackup)
  return isAppStoreBuild() ? '' : loadEncryptedWebBackup(key)
}

export async function deleteRememberedCredential(accountKey: unknown): Promise<void> {
  await saveRememberedCredential(accountKey, '')
}

async function readLegacyStoredPassword(raw: string): Promise<string> {
  if (!raw) return ''

  try {
    const decrypted = await decryptData(raw)
    const password = String(decrypted.password ?? '').trim()
    if (password) return password
  } catch {
    // 非 AES 密文。
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const password = String((parsed as Record<string, unknown>).password ?? '').trim()
      if (password) return password
    }
  } catch {
    // 非 JSON。
  }
  // An unreadable structured record must not become the next saved password.
  if (raw.trimStart().startsWith('{') || raw.trimStart().startsWith('[')
    || (raw.length >= 44 && /^[A-Za-z0-9+/]+=*$/.test(raw) && raw.length % 4 === 0)) {
    return ''
  }
  return raw
}

export async function migrateLegacyCredential({
  legacyPasswordKey,
  legacyPlaintext = '',
  accountKey
}: LegacyCredentialMigrationInput): Promise<void> {
  const key = String(accountKey ?? '').trim()
  if (!key) return
  if (!legacyPasswordKey) {
    if (legacyPlaintext && !await loadRememberedCredential(key)) {
      await saveRememberedCredential(key, legacyPlaintext)
    }
    return
  }
  const ownerKey = legacyPasswordKey === 'hbu_credentials' ? 'hbu_username'
    : legacyPasswordKey === 'hbu_cx_password' ? 'hbu_cx_account' : null
  const raw = localStorage.getItem(legacyPasswordKey)
  if (!raw) return
  if (ownerKey) {
    const owner = localStorage.getItem(ownerKey)?.trim()
    if (!owner || key !== (ownerKey === 'hbu_username' ? buildHbutAccountKey(owner) : buildChaoxingAccountKey(owner))) return
  }
  if (isNativeHostRuntime()) {
    await readNativeCredential(key, legacyPasswordKey, readLegacyStoredPassword)
    return
  }
  const legacy = await readLegacyStoredPassword(raw)
  if (!legacy) return
  const existing = await loadRememberedCredential(key)
  if (existing === legacy || (!existing && await saveRememberedCredential(key, legacy))) {
    retireWebCopy(legacyPasswordKey, raw)
  }
}

export async function loadPortalRememberedPassword(username: unknown): Promise<string> {
  const sid = String(username ?? '').trim()
  if (!sid) return ''
  const cached = peekPortalPasswordInMemory(sid)
  if (cached) return cached

  await migrateLegacyCredential({
    legacyPasswordKey: 'hbu_credentials',
    accountKey: buildHbutAccountKey(sid)
  })
  const password = await loadRememberedCredential(buildHbutAccountKey(sid))
  // Native lookup already tries the legacy session key for a missing portal entry.
  if (password) rememberPortalPasswordInMemory(sid, password)
  return password
}

export async function preservePortalRememberedPasswordOnLogout(): Promise<void> {
  try {
    const username = String(localStorage.getItem('hbu_username') ?? '').trim()
    if (!username || localStorage.getItem('hbu_remember') === 'false') return
    localStorage.setItem('hbu_remember', 'true')
    const password = peekPortalPasswordInMemory(username) || (await loadPortalRememberedPassword(username))
    if (password) await syncPortalRememberCredential({ username, studentId: username, password, remember: true })
  } finally {
    portalPasswordMemory.clear()
  }
}

export async function loadChaoxingRememberedPassword(account: unknown): Promise<string> {
  const normalized = String(account ?? '').trim()
  if (!normalized) return ''
  await migrateLegacyCredential({
    legacyPasswordKey: 'hbu_cx_password',
    accountKey: buildChaoxingAccountKey(normalized)
  })
  return loadRememberedCredential(buildChaoxingAccountKey(normalized))
}

export async function syncPortalRememberCredential({
  username,
  studentId,
  password,
  remember = true
}: PortalRememberCredentialInput): Promise<void> {
  const value = remember ? String(password ?? '') : ''
  if (remember && !value) return

  const keys = new Set<string>()
  const loginName = String(username ?? '').trim()
  const sid = String(studentId ?? '').trim()
  if (loginName) keys.add(buildHbutAccountKey(loginName))
  if (sid) keys.add(buildHbutAccountKey(sid))
  let verified = keys.size > 0
  for (const accountKey of keys) {
    if (!await saveRememberedCredential(accountKey, value)) verified = false
  }
  if (verified || !remember) retireWebCopy('hbu_credentials')
}

export async function ensureRememberedPasswordCached(username: unknown): Promise<void> {
  const sid = String(username ?? '').trim()
  if (!sid || localStorage.getItem('hbu_remember') === 'false') return
  // This read also populates memory and migrates old entries. A cache hit
  // must not rewrite the same secure record on every launch or session check.
  await loadPortalRememberedPassword(sid)
}
