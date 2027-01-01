import {
  normalizePersonalEventSnapshot,
  readAutoUploadMeta,
  stableStringify,
  writeAutoUploadMeta
} from './cloud_sync_storage.js'
import { pushDebugLog } from './debug_logger'

type EventRecord = Record<string, unknown>

const indexEvents = async (events: EventRecord[]) => {
  const encoder = new TextEncoder()
  const records = await Promise.all(events.map(async (event) => {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(stableStringify(event)))
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    return [String(event.id), { event, fingerprint }] as const
  }))
  return new Map(records)
}

const eventUpdatedAt = (event: EventRecord): number => {
  const value = String(event.updated_at || event.created_at || '')
  // SQLite CURRENT_TIMESTAMP 为 UTC，旧快照也可能已经含 RFC 3339 时区。
  const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(' ', 'T') + 'Z' : value
  return Date.parse(utc) || 0
}

export const recordSyncedPersonalEvents = async (studentId: string, events: unknown[], isCurrent = () => true) => {
  try {
    const indexed = await indexEvents(normalizePersonalEventSnapshot(events))
    if (!isCurrent()) return
    writeAutoUploadMeta(studentId, {
      syncedPersonalEvents: Object.fromEntries([...indexed].map(([id, entry]) => [id, entry.fingerprint]))
    })
  } catch {
    pushDebugLog('CloudSync', '无法保存个人日程同步基线', 'warn')
  }
}

export const mergePersonalEventsForLogin = async (
  studentId: string,
  localEvents: EventRecord[],
  remoteEvents: EventRecord[]
): Promise<{ events: EventRecord[]; changed: boolean }> => {
  const [local, remote] = await Promise.all([indexEvents(localEvents), indexEvents(remoteEvents)])
  const saved = readAutoUploadMeta(studentId).syncedPersonalEvents
  const baseline = saved && typeof saved === 'object' && !Array.isArray(saved)
    ? new Map(Object.entries(saved))
    : null
  const events: EventRecord[] = []
  let changed = false
  for (const id of new Set([...local.keys(), ...remote.keys()])) {
    const here = local.get(id)
    const there = remote.get(id)
    // 有基线时保留本地新增、修改和删除。旧客户端没有基线时，先保留双方独有项。
    const chosen = baseline
      ? here?.fingerprint !== baseline.get(id) ? here : there
      : here && (!there || eventUpdatedAt(here.event) >= eventUpdatedAt(there.event)) ? here : there
    if (chosen) events.push(chosen.event)
    if (chosen?.fingerprint !== here?.fingerprint) changed = true
  }
  return { events, changed }
}
