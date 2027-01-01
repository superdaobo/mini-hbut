import { matchAcLevelLabel, matchLightLevelLabel, stripRoomSuffix } from '../../utils/electricity_usage_ui'
import { normalizeDormPathValue } from '../../utils/dorm_selection'

interface Entry { value: string; label: string; children?: unknown }
export interface Room extends Entry { acRoom?: string; acLabel?: string }
export interface Floor extends Entry { number?: string; dual?: boolean; children: Room[] }
export interface Building extends Entry { children: Floor[] }
export interface Area extends Entry { children: Building[] }

export function findByValue<T extends Entry>(list: T[] | undefined, value: string) {
  return list?.find(item => item.value === value)
}

function entries(list: unknown): Entry[] {
  if (!Array.isArray(list)) return []
  return list.flatMap(item => {
    const value = normalizeDormPathValue(item?.value)
    if (!value) return []
    const label = String(item?.label ?? '').trim() || value
    return [{ value, label, children: item.children }]
  })
}

function rooms(light: Entry | undefined, ac: Entry | undefined): Room[] {
  const main = entries((light ?? ac)?.children)
  if (!light || !ac) return main
  const meters = new Map<string, Entry | undefined>()
  for (const room of entries(ac.children)) {
    const key = stripRoomSuffix(room.label)
    // Conflicting records cannot reliably identify a secondary meter.
    meters.set(key, meters.has(key) ? undefined : room)
  }
  return main.map(room => {
    const id = stripRoomSuffix(room.label)
    for (const key of ['1' + id, '6' + id, id]) {
      if (meters.has(key)) {
        const meter = meters.get(key)
        return meter ? { ...room, acRoom: meter.value, acLabel: meter.label } : room
      }
    }
    return room
  })
}

function floors(list: unknown, floorLabel: (number: string) => string): Floor[] {
  const grouped = new Map<string, { light?: Entry; ac?: Entry }>()
  const plain: Floor[] = []
  for (const level of entries(list)) {
    const light = matchLightLevelLabel(level.label)
    const number = light ?? matchAcLevelLabel(level.label)
    if (!number) {
      plain.push({ ...level, children: entries(level.children) })
      continue
    }
    const group = grouped.get(number) ?? {}
    group[light ? 'light' : 'ac'] = level
    grouped.set(number, group)
  }
  const merged = [...grouped].sort(([a], [b]) => Number(a) - Number(b)).map(([number, { light, ac }]) => ({
    value: `merged_${number}_${light?.value ?? ''}_${ac?.value ?? ''}`,
    label: floorLabel(number),
    number,
    dual: !!light && !!ac,
    children: rooms(light, ac)
  }))
  return [...merged, ...plain]
}

// Keep the original static dataset intact for other users of the resource cache.
export function dormTree(data: unknown, floorLabel: (number: string) => string): Area[] {
  return entries(data).map(area => ({
    ...area,
    children: entries(area.children).map(building => ({
      ...building,
      children: floors(building.children, floorLabel)
    }))
  }))
}

export function dormNodes(tree: Area[], path: string[]) {
  const area = findByValue(tree, path[0])
  const building = findByValue(area?.children, path[1])
  const level = findByValue(building?.children, path[2])
  const room = findByValue(level?.children, path[3])
  return { area, building, level, room }
}

export function demoDormPath(tree: Area[]): string[] {
  const area = findByValue(tree, 'nanhu') ?? tree[0]
  const building = findByValue(area?.children, 'dongyuan-1') ?? area?.children[0]
  const levels = building?.children ?? []
  const level = levels.find(item => item.dual && item.number === '3') ?? levels.find(item => item.dual) ?? levels[0]
  const room = findByValue(level?.children, 'dy1-l3-302') ?? level?.children[1] ?? level?.children[0]
  return area && building && level && room ? [area.value, building.value, level.value, room.value] : []
}
