import { dormLayers, meterCacheKey, meterReading } from '../domain/electricity'
import { readStoredEntry } from './local_cache_storage'
import { isTestAccountStudentId } from './test_account.js'
import { captureAcademicSession } from '../features/academic/academicSession'

export interface DormSelection {
  path: string[]
  label: string
  acRoom: string
}

export function normalizeDormPathValue(value: unknown): string {
  const item = value as Record<string, unknown> | null
  const id = item && typeof item === 'object'
    ? item.value ?? item.id ?? item.label ?? item.name
    : value
  if (typeof id === 'number' && !Number.isFinite(id)) return ''
  return typeof id === 'number' || typeof id === 'string' ? String(id).trim() : ''
}

function normalizePath(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const path = Array.from(value, normalizeDormPathValue)
  if (!path.every(Boolean)) return null
  if (!dormLayers(path[2]).lightLayerId) return null
  return path
}

export function matchesDorm(selection: DormSelection | null, value: unknown): boolean {
  const path = normalizePath(value)
  return !!selection && !!path && selection.path.every((id, index) => id === path[index])
}

const keyFor = (sid: string) => `hbu_dorm_selection_v2:student:${sid}`

// Demo views share a selection in memory, never reading persistent rooms.
let preview: { dorm: DormSelection; current: () => boolean } | null = null

// The old key has no owner. Only reuse meters with an independent successful
// reading under this exact account. Resolve labels again from the campus tree.
function readLegacy(sid: string): DormSelection | null {
  const path = normalizePath(JSON.parse(localStorage.getItem('last_dorm_selection') ?? 'null'))
  if (!path) return null
  const [area, building, level, room] = path
  const { lightLayerId, acLayerId } = dormLayers(level)
  const hasReading = (layer: string, id: string) => {
    const key = meterCacheKey(sid, area, building, layer, id)
    const entry = readStoredEntry<{ success?: boolean; quantity?: unknown }>(key)
    return entry?.data?.success !== false && meterReading(entry?.data?.quantity) !== null
  }
  if (!lightLayerId || !hasReading(lightLayerId, room)) return null
  let acRoom = ''
  if (acLayerId) {
    try {
      const value = normalizeDormPathValue(JSON.parse(localStorage.getItem('last_dorm_ac_room') ?? 'null'))
      if (value && hasReading(acLayerId, value)) acRoom = value
    } catch {
      // A damaged secondary meter need not hide the verified primary reading.
    }
  }
  return { path, label: '', acRoom }
}

export function readDorm(studentId: string, demo = isTestAccountStudentId(studentId)): DormSelection | null {
  const sid = String(studentId ?? '').trim()
  if (demo) return preview?.current() ? { ...preview.dorm, path: [...preview.dorm.path] } : null
  if (!sid) return null
  try {
    const raw = localStorage.getItem(keyFor(sid))
    if (raw == null) return readLegacy(sid)
    const data = JSON.parse(raw)
    const path = normalizePath(data?.path)
    if (!path) return null
    const label = typeof data.label === 'string' ? data.label.trim() : ''
    const acRoom = dormLayers(path[2]).acLayerId ? normalizeDormPathValue(data.acRoom) : ''
    return { path, label, acRoom }
  } catch {
    return null
  }
}

export const getDormSelection = (studentId: string) => readDorm(studentId)?.path ?? []

export function saveDorm(
  studentId: string, selection: unknown, label = '', acRoom: unknown = '',
  demo = isTestAccountStudentId(studentId)
): boolean {
  const sid = String(studentId ?? '').trim()
  const path = normalizePath(selection)
  if (!sid || !path) return false
  try {
    const dorm = {
      path,
      label: String(label ?? '').trim(),
      acRoom: dormLayers(path[2]).acLayerId ? normalizeDormPathValue(acRoom) : ''
    }
    if (demo) preview = { dorm, current: captureAcademicSession(sid).current }
    else localStorage.setItem(keyFor(sid), JSON.stringify(dorm))
    return true
  } catch {
    return false
  }
}
