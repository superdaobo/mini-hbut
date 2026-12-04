// src/features/appCenter/rememberedApps.ts
//
// Issue #1253：「首次确认 + 可选记住此应用」的本机授权记忆层。
//
// 安全红线：
//   - 按 studentId 分桶存入 localStorage，切换账号互不干扰；
//   - 仅存公开元数据（appId / appName / rememberedAt），绝不存任何 token / code / cookie / 凭据；
//   - 所有存储访问均有异常兜底，隐私模式或 Node 单测环境永不崩溃。

export interface RememberedAppLogin {
  appId: string
  appName: string
  rememberedAt: number
}

export interface RememberedAppsStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 记忆列表变更事件（供 AppCenterView 实时同步「已记住自动授权」徽章与撤销按钮） */
export const REMEMBERED_APPS_CHANGED_EVENT = 'hbu-app-center-remembered-changed'

const STORAGE_KEY_PREFIX = 'hbu_app_center_remembered_apps_v1:'
const MAX_KEY_LEN = 128
const MAX_NAME_LEN = 128
const MAX_ENTRIES_PER_STUDENT = 100

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/g

const normalizeStudentId = (studentId: unknown): string => {
  const sid = String(studentId ?? '').trim()
  if (!sid || sid.length > MAX_KEY_LEN) return ''
  return sid
}

const normalizeAppKey = (appKey: unknown): string => {
  const key = String(appKey ?? '').trim()
  if (!key || key.length > MAX_KEY_LEN) return ''
  return key
}

const normalizeAppName = (appName: unknown, fallbackAppKey: string): string => {
  const cleaned = String(appName ?? '')
    .trim()
    .replace(CONTROL_CHAR_RE, '')
    .slice(0, MAX_NAME_LEN)
  return cleaned || fallbackAppKey
}

const storageKeyForStudent = (studentId: string): string => `${STORAGE_KEY_PREFIX}${studentId}`

const resolveStorage = (storage?: RememberedAppsStorageLike): RememberedAppsStorageLike | null => {
  if (storage) return storage
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // 隐私模式或禁用 storage 时安全降级
  }
  return null
}

const emitRememberedChanged = (studentId: string): void => {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(REMEMBERED_APPS_CHANGED_EVENT, { detail: { studentId } })
      )
    }
  } catch {
    // 非浏览器环境忽略
  }
}

const readBucket = (studentId: string, storage?: RememberedAppsStorageLike): RememberedAppLogin[] => {
  const sid = normalizeStudentId(studentId)
  if (!sid) return []
  const store = resolveStorage(storage)
  if (!store) return []
  try {
    const raw = store.getItem(storageKeyForStudent(sid))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const list: RememberedAppLogin[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const record = item as Record<string, unknown>
      const appId = normalizeAppKey(record.appId)
      if (!appId || seen.has(appId)) continue
      const rememberedAt = Number(record.rememberedAt)
      // 严格白名单构造，绝不透传或保留任何额外字段
      list.push({
        appId,
        appName: normalizeAppName(record.appName, appId),
        rememberedAt: Number.isFinite(rememberedAt) && rememberedAt >= 0 ? Math.floor(rememberedAt) : 0
      })
      seen.add(appId)
      if (list.length >= MAX_ENTRIES_PER_STUDENT) break
    }
    return list
  } catch {
    return []
  }
}

const writeBucket = (
  studentId: string,
  entries: RememberedAppLogin[],
  storage?: RememberedAppsStorageLike
): boolean => {
  const sid = normalizeStudentId(studentId)
  if (!sid) return false
  const store = resolveStorage(storage)
  if (!store) return false
  try {
    const key = storageKeyForStudent(sid)
    if (entries.length === 0) {
      store.removeItem(key)
    } else {
      store.setItem(key, JSON.stringify(entries))
    }
    emitRememberedChanged(sid)
    return true
  } catch {
    return false
  }
}

/** 判断指定学号是否已明确勾选「记住此应用」 */
export const isAppLoginRemembered = (
  studentId: string,
  appKey: string,
  storage?: RememberedAppsStorageLike
): boolean => {
  const key = normalizeAppKey(appKey)
  if (!key) return false
  return readBucket(studentId, storage).some((entry) => entry.appId === key)
}

/** 记住某应用的授权偏好（仅存 appId / appName / rememberedAt） */
export const rememberAppLogin = (
  studentId: string,
  appKey: string,
  appName: string,
  storage?: RememberedAppsStorageLike,
  now: number = Date.now()
): boolean => {
  const sid = normalizeStudentId(studentId)
  const key = normalizeAppKey(appKey)
  if (!sid || !key) return false
  const timestamp = Number.isFinite(now) && now >= 0 ? Math.floor(now) : Date.now()
  const nextEntry: RememberedAppLogin = {
    appId: key,
    appName: normalizeAppName(appName, key),
    rememberedAt: timestamp
  }
  const existing = readBucket(sid, storage).filter((entry) => entry.appId !== key)
  const updated = [nextEntry, ...existing].slice(0, MAX_ENTRIES_PER_STUDENT)
  return writeBucket(sid, updated, storage)
}

/** 取消记住某应用（下次从应用中心打开将重新弹出确认框） */
export const forgetAppLogin = (
  studentId: string,
  appKey: string,
  storage?: RememberedAppsStorageLike
): boolean => {
  const sid = normalizeStudentId(studentId)
  const key = normalizeAppKey(appKey)
  if (!sid || !key) return false
  const existing = readBucket(sid, storage)
  const filtered = existing.filter((entry) => entry.appId !== key)
  if (filtered.length === existing.length) return false
  return writeBucket(sid, filtered, storage)
}

/** 列出指定学号当前已记住自动授权的应用列表 */
export const listRememberedAppLogins = (
  studentId: string,
  storage?: RememberedAppsStorageLike
): RememberedAppLogin[] => readBucket(studentId, storage)

/** 清空指定学号的全部记住应用偏好 */
export const clearRememberedAppLogins = (
  studentId: string,
  storage?: RememberedAppsStorageLike
): void => {
  const sid = normalizeStudentId(studentId)
  if (!sid) return
  const store = resolveStorage(storage)
  if (!store) return
  try {
    store.removeItem(storageKeyForStudent(sid))
    emitRememberedChanged(sid)
  } catch {
    // 忽略存储异常
  }
}
