// 教务 croommc 是名称，croombh 是编码。只规范化展示文字，不替换课程标识和原始字段。
const label = (value: unknown) => {
  const name = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  return name === '-' ? '' : name
}

export function courseLocation(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  const source = value as Record<string, unknown>
  const building = label(source.building)
  const room = label(source.location) || label(source.room) || label(source.room_code)
  if (!building || building === '自定义') return room
  if (!room || building === room) return building
  // 一教 301、实训中心 B201 等已含楼名，避免和“第一教学楼”叠写。
  if (room.startsWith(building + ' ') || !/[0-9０-９]/.test(room)) return room
  if (!/^[a-zA-Z0-9０-９][a-zA-Z0-9０-９ －-]*(?:室|教室)?$/.test(room)) return room
  return building + ' ' + room
}
