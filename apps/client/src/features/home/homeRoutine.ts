import { isTestAccountStudentId } from '../../utils/test_account.js'
import { isTemporaryLoginSession } from '../../utils/session_flags'

// 本地白名单。只计首页主动打开的常规服务，不跟踪搜索、消息正文、定位、导航或第三方应用。
const services = [
  'calendar', 'library', 'campus_code', 'academic', 'training', 'classroom',
  'exams', 'grades', 'ranking', 'electricity', 'chaoxing_hub', 'school_inbox'
] as const
const mask = (1 << 14) - 1
const prefix = 'hbu_home_routine_v1:student:'

export interface HomeRoutine {
  gap: boolean
  enabled: boolean
  day: number
  hiddenToday: boolean
  // 每个时段一个 14 位整数。最低位代表今天用过，不保留次数、精确时间或原始操作。
  visits: Record<string, number[]>
}

export function routineStorageKey(sid: string, role: string) {
  const id = sid.trim()
  if (!id || role !== 'student' || isTemporaryLoginSession()) return ''
  return prefix + (isTestAccountStudentId(id) ? 'demo' : id)
}

export function clearHomeRoutine(sid: string) {
  const id = sid.trim()
  if (id) localStorage.removeItem(prefix + (isTestAccountStudentId(id) ? 'demo' : id))
}

const dateIndex = (at: Date) => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86400000
const band = (at: Date) => {
  const hour = at.getHours()
  return hour < 11 ? 0 : hour < 14 ? 1 : hour < 18 ? 2 : 3
}

export function routineForDay(value: unknown, at: Date): HomeRoutine {
  const day = dateIndex(at)
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Partial<HomeRoutine>
  const result: HomeRoutine = {
    enabled: raw.enabled === true, gap: raw.gap !== false, day, hiddenToday: false, visits: {}
  }
  if (!result.enabled || !Number.isSafeInteger(raw.day) || raw.day === undefined) return result
  const elapsed = day - raw.day
  if (elapsed < 0 || elapsed >= 14) return result
  result.hiddenToday = !elapsed && raw.hiddenToday === true
  for (const id of services) {
    const values = raw.visits?.[id]
    if (!Array.isArray(values) || values.length !== 4) continue
    const slots = values.map(n => Number.isInteger(n) && n > 0 && n <= mask ? (n << elapsed) & mask : 0)
    if (slots.some(Boolean)) result.visits[id] = slots
  }
  return result
}

export function readHomeRoutine(key: string, at: Date) {
  if (key) {
    try {
      const raw = localStorage.getItem(key)
      if (raw && raw.length <= 4096) {
        const stored = JSON.parse(raw)
        const result = routineForDay(stored, at)
        if (stored?.day !== result.day && result.enabled) {
          try { writeHomeRoutine(key, result, at) } catch { /* 清理失败也不使用过期记录 */ }
        }
        return result
      }
    } catch { /* 私密模式和损坏数据都按未开启处理 */ }
  }
  return routineForDay(null, at)
}

export function writeHomeRoutine(key: string, data: HomeRoutine, at: Date) {
  if (!key) return
  if (!data.enabled && data.gap) localStorage.removeItem(key)
  else localStorage.setItem(key, JSON.stringify(routineForDay(data, at)))
}

export function recordHomeService(sid: string, role: string, id: string, at = new Date()) {
  if (!services.some(service => service === id)) return
  const key = routineStorageKey(sid, role)
  if (!key) return
  const routine = readHomeRoutine(key, at)
  if (!routine.enabled) return
  const hours = routine.visits[id] || [0, 0, 0, 0]
  const index = band(at)
  if (hours[index] & 1) return
  hours[index] |= 1
  routine.visits[id] = hours
  try { writeHomeRoutine(key, routine, at) } catch { /* 存储失败不影响跳转 */ }
}

export function suggestHomeService(data: HomeRoutine, at: Date, allowed: ReadonlySet<string>, pinned: ReadonlySet<string>) {
  const current = routineForDay(data, at)
  if (!current.enabled || current.hiddenToday) return null
  const index = band(at)
  let match: string | null = null
  let best = 0
  for (const id of services) {
    if (!allowed.has(id) || pinned.has(id)) continue
    const history = current.visits[id]?.[index] || 0
    if (history & 1) continue
    let count = 0
    let score = 0
    for (let offset = 1; offset < 14; offset++) {
      if (!(history & (1 << offset))) continue
      count++
      score += 14 - offset
    }
    // 十四天内至少三个不同日期，且最近七天内仍有使用。
    if (count >= 3 && (history & 0xfe) && score > best) {
      match = id
      best = score
    }
  }
  return match
}
