import directory from '../fixtures/buildings.json'
import type { CampusBuilding } from '../types'

// 只接受明确的教学楼、图书馆和体育馆。不从楼层、数字、相似名或私人日程猜测目的地。
const allowed = new Set(['teaching', 'library', 'sports'])
const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, '')
  .replace(/^第([一二三四])教学楼/, '$1教')
const local = directory.buildings.filter(item => allowed.has(item.category)).map(item => ({
  id: item.id,
  names: [item.name, ...(item.aliases || [])].map(normalize)
}))
const roomSuffix = /^-?[A-Za-z]?\d{2,4}[A-Za-z]?(?:室|教室)?$/

export function courseBuildingId(room: string) {
  if (!room || room.length > 80) return null
  const label = normalize(room)
  const matches = local.filter(item => item.names.some(name => label === name ||
    (label.startsWith(name) && roomSuffix.test(label.slice(name.length)))))
  return matches.length === 1 ? matches[0].id : null
}

export function courseBuildingFrom(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const id = (payload as { buildingId?: unknown }).buildingId
  return local.find(item => item.id === id)?.id ?? null
}

export function resolveCourseBuilding(buildings: readonly CampusBuilding[], id: string | null) {
  const source = local.find(item => item.id === id)
  if (!source) return null
  // 在线点位可能已换编号，按唯一名称相交，并拒绝编号与名称指向不同楼栋的情况。
  const matches = buildings.filter(building => allowed.has(building.category) &&
    [building.name, ...(building.aliases || [])].some(name => source.names.includes(normalize(name))))
  if (matches.length !== 1) return null
  if (buildings.some(building => building.id === id && building !== matches[0])) return null
  return matches[0]
}
