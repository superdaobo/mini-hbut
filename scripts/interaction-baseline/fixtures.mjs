// 仅供临时浏览器上下文使用。所有路径映射成固定代号，绝不记录请求参数。
export const origin = 'http://127.0.0.1:39190'
export const syntheticId = '0'.repeat(10)
export const cases = [
  'home-cold', 'home-hot', 'home-weak', 'home-school',
  'schedule-cold', 'schedule-hot', 'schedule-weak',
  'grades-cold', 'grades-hot', 'grades-weak', 'grades-fail',
  'login-cold', 'login-weak', 'login-school', 'login-fail',
  'entry-first', 'entry-return', 'entry-weak', 'entry-service',
  'entry-denied', 'entry-fail', 'entry-offline', 'entry-fallback'
]

const semester = '2026-2027-1'
const identity = { student_id: syntheticId, role: 'student' }
const schedule = {
  meta: { semester, current_week: 8, total_weeks: 20, start_date: '2026-09-07', today: '2026-10-26' },
  data: [{
    id: 'fixture', name: 'M03A', weekday: 1, period: 1, start_period: 1, end_period: 2,
    djs: 2, weeks: Array.from({ length: 16 }, (_, i) => i + 1), semester, room: 'M03'
  }]
}
const grades = [{
  term: semester, xnxq: semester, course_name: 'M03B', kcmc: 'M03B',
  course_credit: '1', final_score: '81', kcbh: 'M03'
}]
const paths = new Map(Object.entries({
  '/bridge/login': 'login',
  '/bridge/restore_session': 'restore',
  '/bridge/sync_schedule': 'schedule',
  '/bridge/sync_grades': 'grades',
  '/bridge/fetch_semesters': 'terms',
  '/bridge/fetch_exams': 'exams',
  '/bridge/fetch_student_info': 'info',
  '/bridge/fetch_ranking': 'rank',
  '/bridge/fetch_training_plan_options': 'training',
  '/bridge/schedule/custom/list': 'custom',
  '/bridge/schedule/event/list-range': 'events',
  '/auth/session': 'session',
  '/auth/login': 'authorize',
  '/api/game-platform/v1/catalog': 'catalog',
  '/api/game-platform/v1/me/wallet': 'wallet',
  '/api/game-platform/v1/me/daily-tasks': 'tasks',
  '/api/game-platform/v1/leaderboards': 'board'
}))

export const callNames = new Set([...paths.values(), 'other'])

export function classify(url) {
  if (url.origin !== origin) return 'blocked'
  return paths.get(url.pathname) ??
    (/^\/(bridge|api|auth|v2)\//.test(url.pathname) ? 'other' : 'asset')
}

// 一次只改变一个变量。静态资源来自本地，延迟仅注入合成接口。
export function delays(mode, key) {
  return {
    network: mode === 'weak' ? 320 : 40,
    service: mode === 'service' ? 300 : 20,
    school: ['login', 'schedule', 'grades', 'terms'].includes(key) ? (mode === 'school' ? 360 : 80) : 0
  }
}

export function fixture(key, mode, confirmed) {
  if (mode === 'offline') return { status: 0 }
  if ((mode === 'fail' && ['login', 'grades', 'authorize'].includes(key)) ||
      (mode === 'denied' && key === 'authorize' && confirmed)) {
    return { status: 503, json: { success: false, error: 'fixture unavailable' } }
  }
  const wrap = data => ({ success: true, data })
  const bodies = {
    login: wrap(identity), restore: wrap(identity),
    schedule: wrap({ success: true, ...schedule }), grades: wrap(wrap(grades)),
    exams: wrap(wrap([])), info: wrap(wrap(identity)), rank: wrap(wrap([])),
    training: wrap({ success: true, options: {} }),
    terms: wrap({ success: true, current: semester, semesters: [semester] }),
    custom: wrap(wrap([])), events: wrap(wrap([])),
    session: { authenticated: confirmed ? mode !== 'denied' : !['first', 'denied', 'fail'].includes(mode) },
    authorize: { authorization_url: '/confirm' },
    catalog: { games: [{ id: 'hbut_campus_dash' }] },
    wallet: { coin_balance: 42, level: 1, xp_total: 0 },
    tasks: { tasks: [] }, board: { board: 'verified', entries: [] }
  }
  if (!Object.hasOwn(bodies, key)) return { status: 404, json: { success: false } }
  return { status: 200, json: bodies[key] }
}
