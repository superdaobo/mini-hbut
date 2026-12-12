// 24 × 24 网格。描边本身可独立辨识，辅色只用于双层图标。
// 服务 ID 来自已过滤的首页目录。这里仅提供画法，不能决定服务可见性。
type Ink = 'blue' | 'iris' | 'teal' | 'leaf' | 'amber' | 'coral'
const glyph = (ink: Ink, stroke: string, shade: string) => ({ ink, stroke, shade })

const grid = 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Z'
const sheet = 'M7 3h10q3 0 3 3v12q0 3-3 3H7q-3 0-3-3V6q0-3 3-3Z'
const calendar = 'M7 2v4m10-4v4M3 9h18M6 4h12q3 0 3 3v11q0 3-3 3H6q-3 0-3-3V7q0-3 3-3Z'
const header = 'M3 9V7q0-3 3-3h12q3 0 3 3v2Z'
const circle = 'M21.5 12a9.5 9.5 0 1 1-19 0a9.5 9.5 0 1 1 19 0Z'
const clipboard = 'M8 4H6a2 2 0 0 0-2 2v13q0 2 2 2h12q2 0 2-2V6a2 2 0 0 0-2-2h-2'
const clip = 'M10 2h4a2 2 0 0 1 2 2v2H8V4a2 2 0 0 1 2-2Z'
const person = 'M14 7a4 4 0 1 0-8 0a4 4 0 1 0 8 0ZM2 20a8 7 0 0 1 12-6'
const pin = 'M16 15s-5-4-5-8a5 5 0 1 1 10 0c0 4-5 8-5 8Z'
const services = {
  grades: glyph('blue',
    'M19 9A7 7 0 1 1 5 9a7 7 0 1 1 14 0ZM8 15l-2 7 6-3 6 3-2-7M9 9l2 2 4-4',
    'M19 9A7 7 0 1 1 5 9a7 7 0 1 1 14 0Z'),
  exams: glyph('teal', clipboard + clip + 'M8.5 13l2.5 2.5 5-5', clip + 'M4 17h16v2q0 2-2 2H6q-2 0-2-2Z'),
  classroom: glyph('leaf',
    'M2 21h20M5 21V6q0-2 2-2h10q2 0 2 2v15M5 4l9-2v19M11 12v1',
    'M5 4l9-2v19H5Z'),
  electricity: glyph('coral', 'M14 2 4 14h7l-1 8L20 10h-7Z', 'M14 2 4 14h7l-1 8L20 10h-7Z'),
  ranking: glyph('amber',
    'M3 21V11h6V4h6v10h6v7ZM9 11v10m6-7v7M12 8v1',
    'M9 4h6v17H9Z'),
  app_center: glyph('blue', 'M12 2 21 7v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5', 'M12 12l9-5v10l-9 5Z'),
  teacherportal: glyph('blue',
    'M5 3h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM17.5 3v7M14 6.5h7M5 14h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2v-3q0-2 2-2ZM16 14h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2v-3q0-2 2-2Z',
    'M4 4h5v5H4Zm11 11h5v5h-5Z'),
  grade_distribution: glyph('iris', 'M3 21h18M4 17v-6h3v6M10.5 17V3h3v14M17 17V8h3v9', 'M10.5 3h3v14h-3Z'),
  calendar: glyph('iris', calendar + 'M8 13h.3m3.7 0h.3m3.7 0h.3M8 17h.3m3.7 0h.3', header),
  schedule: glyph('amber', calendar + 'M8 15l2.5 2.5L16 12', header),
  school_inbox: glyph('iris', grid + 'M4 6l8 7 8-7', 'M3 6l9 7 9-7v12q0 2-2 2H5q-2 0-2-2Z'),
  academic: glyph('leaf', 'M3 3v15q0 3 3 3h15M6 15l5-5 3.5 3.5L21 6m-5 0h5v5', 'M6 15l5-5 3.5 3.5L21 6v12H6Z'),
  qxzkb: glyph('blue', grid + 'M3 10h18M9 4v16M3 15h18', 'M3 10V6q0-2 2-2h4v16H5q-2 0-2-2Z'),
  course_selection: glyph('amber', 'M3 6l1.5 1.5 3-4M11 6h10M3 13l1.5 1.5 3-4M11 13h10M4 20h2m5 0h10', 'M10 4h12v4H10Zm0 7h12v4H10Z'),
  training: glyph('blue', 'M8 3h8v6H8ZM3 15h6v6H3Zm12 0h6v6h-6ZM6 15v-3h12v3M12 9v3', 'M8 3h8v6H8ZM3 15h6v6H3Z'),
  teaching_eval: glyph('iris', 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z', 'M12 2l3 6 7 1-5 5 1 7-6-3Z'),
  chaoxing_hub: glyph('blue', 'M2 8l10-5 10 5-10 5ZM6 10v7q6 5 12 0v-7M22 8v7', 'M2 8l10-5 10 5-10 5Z'),
  chaoxing_inbox: glyph('iris', 'M2 13l4-9h12l4 9v5q0 2-2 2H4q-2 0-2-2Zm0 0h6q4 6 8 0h6', 'M2 13h6q4 6 8 0h6v5q0 2-2 2H4q-2 0-2-2Z'),
  chaoxing_class: glyph('blue', 'M3 6q0-2 2-2h5l3 3h6q2 0 2 2v9q0 2-2 2H5q-2 0-2-2ZM3 10h18', 'M3 10h18v8q0 2-2 2H5q-2 0-2-2Z'),
  campus_code: glyph('teal', 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3Zm11 1h3v3h4v3M14 20v1m7-7v.5', 'M3 3h7v7H3Zm11 0h7v7h-7Z'),
  transactions: glyph('coral', 'M3 9V7q0-2 3-2l11-2v5M3 9q0-1 2-1h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2Zm18 3h-5a2.5 2.5 0 0 0 0 5h5', 'M3 9V7q0-2 3-2l11-2v5ZM21 12h-5a2.5 2.5 0 0 0 0 5h5Z'),
  broadband: glyph('teal', 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6.5 6.5 0 0 1 8 0M12 20v-.4', 'M2 8a16 16 0 0 1 20 0L12 20Z'),
  sports_venue: glyph('leaf', circle + 'M3 12h18M12 3v18M6 5q6 7 0 14M18 5q-6 7 0 14', circle),
  library: glyph('leaf', 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2Zm0 0v15M6 9h2', 'M12 6Q8 3 2 4v15q6-1 10 2Z'),
  library_reserve: glyph('iris', 'M6 14V6q0-3 3-3h6q3 0 3 3v8M5 14h14a2 2 0 1 1 0 4H5a2 2 0 1 1 0-4ZM7 18l-1 4m11-4 1 4', 'M6 14V6q0-3 3-3h6q3 0 3 3v8Z'),
  chaoxing_reserve: glyph('blue', calendar + 'M12 12v3l3 2', header),
  campus_map: glyph('teal', pin + 'M16 7h.1M7 5 2 7v14l7-3 6 3 7-3v-5M9 14v4', pin),
  campus_guide: glyph('blue', circle + 'M16.5 7.5l-2.8 6.2-6.2 2.8 2.8-6.2Z', 'M16.5 7.5l-2.8 6.2-6.2 2.8 2.8-6.2Z'),
  resource_share: glyph('blue', 'M7 19a5 5 0 0 1-1-10 6.5 6.5 0 0 1 12.7 1A4.5 4.5 0 0 1 18 19ZM12 16v-6l-3 3m3-3 3 3', 'M6 9a6.5 6.5 0 0 1 12.7 1Z'),
  towergo: glyph('leaf', 'M9 16a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0Zm13.2 0a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0ZM5.4 16 9 9h7l-5 7L7 6h3M13 4h2l3.6 12', 'M9 9h7l-5 7Z'),
  ai: glyph('iris', 'M12 2l2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8ZM20 2v4m-2-2h4', 'M12 2l2.8 7.2L22 12l-7.2 2.8L12 22Z'),
  teacherattendance: glyph('leaf', person + 'M15 18l2 2 5-6', 'M14 7a4 4 0 1 0-8 0a4 4 0 1 0 8 0Z'),
  teacherworkload: glyph('amber', 'M5 7h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V9q0-2 2-2ZM9 7V3h6v4M3 12q9 4 18 0m-9 2v2', 'M3 12q9 4 18 0v7q0 2-2 2H5q-2 0-2-2Z'),
  teacherexamaffairs: glyph('coral', sheet + 'M8 8h7M8 14l3 3 5-5', 'M4 3h3v18H4Z'),
  teacheradjustment: glyph('teal', 'M3 8h17l-5-5M21 16H4l5 5', 'M15 3v5h5ZM4 16h5v5Z'),
  teacherroster: glyph('blue', sheet + 'M2 8h4m-4 8h4M15 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM9 17q3.5-4 7 0', 'M4 3h3v18H4Z'),
  teachergradeentry: glyph('blue', 'M11 4H5q-2 0-2 2v13q0 2 2 2h13q2 0 2-2v-6M9 15l1-4 9-9 3 3-9 9Z', 'M9 15l1-4 9-9 3 3-9 9Z')
}

const aliases: Record<string, keyof typeof services> = {
  teacherteaching: 'chaoxing_hub', teacherexams: 'exams', teachernotifications: 'school_inbox',
  teachercredits: 'grades', teacherchaoxinganalytics: 'academic',
  teacherclassschedule: 'schedule', teacherroomschedule: 'classroom', teachercampuscode: 'campus_code',
  teacherworkflow: 'training', teacheronecode: 'transactions'
}
const icons = new Map(Object.entries(services))
for (const [id, key] of Object.entries(aliases)) icons.set(id, services[key])

export const serviceGlyph = (id: string) => icons.get(id)
