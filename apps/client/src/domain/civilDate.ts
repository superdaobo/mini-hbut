/** 将 Date 格式化为本地时区 YYYY-MM-DD */
export const formatLocalDateKey = (date: Date = new Date()): string => {
  const safe = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  const yyyy = String(safe.getFullYear())
  const mm = String(safe.getMonth() + 1).padStart(2, '0')
  const dd = String(safe.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/** 按本地时区解析 YYYY-MM-DD，避免 new Date('YYYY-MM-DD') 按 UTC 午夜解析在负时区偏移一天 */
export const parseLocalIsoDate = (dateText: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText ?? '').trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const parsed = new Date(year, month - 1, day)
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null
  }
  return parsed
}
