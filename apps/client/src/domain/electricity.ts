type Id = string | number

/** 普通楼层就是照明表编号，合并楼层携带照明和空调两个不同的表号。 */
export function dormLayers(value: Id) {
  const level = String(value ?? '').trim()
  if (!level.startsWith('merged_')) return { lightLayerId: level, acLayerId: null }
  const [, floor, light, ac] = /^merged_([^_]+)_([^_]*)_([^_]*)$/.exec(level) ?? []
  // 某些楼只有单一类型的表。此时房间路径对应唯一的表，不要拿合并标签当表号。
  if (!floor) return { lightLayerId: null, acLayerId: null }
  return { lightLayerId: light || ac || null, acLayerId: light && ac ? ac : null }
}

export function meterCacheKey(studentId: string, area: Id, building: Id, layer: Id, room: Id) {
  return `electricity:${studentId}:${area}-${building}-${layer}-${room}`
}

// 0 度是有效读数。空串、null、布尔值和损坏的缓存不应触发低电量提醒。
export function meterReading(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const raw = String(value).trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return null
  const result = Number(raw)
  return Number.isFinite(result) ? result : null
}

export const LOW_METER_KWH = 10

export function meterText(value: unknown): string | null {
  return meterReading(value) === null ? null : String(value).trim()
}

/** A successful account lookup may still omit individual readings. */
export function parseMeterFields(template: unknown) {
  const fields = { balance: null as string | null, quantity: null as string | null }
  if (!Array.isArray(template)) return fields
  for (const item of template) {
    if (item?.code === 'balance') fields.balance = meterText(item.value)
    if (item?.code === 'quantity') fields.quantity = meterText(item.value)
  }
  return fields
}
