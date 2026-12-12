import { courseLocation } from '../domain/courseLocation'

// 高频口语和拼音索引只参与匹配；显示文本来自当前语言的目录。
const SERVICE_ALIASES = Object.freeze({
  grades: ['成绩', '分数', '绩点', '绩点查询', '成绩查询', '我的成绩', '我的绩点', 'gpa', 'cjcx', 'chengjichaxun', 'jd', 'jidian'],
  grade_distribution: ['给分', '给分记录', '给分分布', '老师给分', 'gfjl', 'geifenjilu'],
  classroom: ['空教室', '教室', '自习室', '哪有空教室', 'kjs', 'kongjiaoshi', 'zxs'],
  electricity: ['电费', '宿舍电费', '剩余电量', '还剩多少电', '电费余额', '余额', 'dfcx', 'dianfeichaxun'],
  transactions: ['交易', '消费', '一卡通', '一码通', '流水', 'jyjl', 'jiaoyijilu'],
  exams: ['考试', '考试安排', '考场', '最近考试', '考试时间', 'ksap', 'kaoshianpai', 'kaochang'],
  ranking: ['排名', '绩点排名', '专业排名', 'jdpm', 'jidianpaiming'],
  campus_code: ['校园码', '二维码', '一码通', '亮码', '付款码', 'xym', 'xiaoyuanma', 'ymt'],
  calendar: ['校历', '日历', '学期', 'xl', 'xiaoli'],
  school_inbox: ['消息', '通知', '公告', '收件箱', '教务消息', 'xxxx', 'xuexiaoxiaoxi'],
  academic: ['学业', '学分', '完成度', 'xyqk', 'xueyeqingkuang'],
  qxzkb: ['全校课表', '课程', '排课', 'qxkb', 'quanxiaokebiao'],
  course_selection: ['选课', '退课', '通识课', 'xkzx', 'xuankezhongxin'],
  training: ['培养方案', '方案', '课程设置', 'pyfa', 'peiyangfangan'],
  teaching_eval: ['评教', '教学评价', '教学评教', '老师评价', 'jxpj', 'pj', 'jiaoxuepingjiao'],
  library: ['图书', '图书馆', '馆藏', '借书', 'tscx', 'tsg', 'tushuchaxun', 'tushuguan'],
  library_reserve: ['座位', '占座', '图书馆预约', '静音仓', '研讨室', 'tsgyy', 'zw', 'tushuguanyuyue', 'zuowei'],
  chaoxing_reserve: ['预约', '学习通预约', '超星预约', 'cxyy', 'yuyue'],
  campus_map: ['地图', '校园地图', '平面图', '照片', 'xydt', 'xiaoyuanditu'],
  campus_guide: ['导览', '校园导览', 'POI', '景点', '导航', 'xydl', 'xiaoyuandaolan'],
  resource_share: ['资料', '文件', '分享', '下载', '网盘', 'zywp', 'ziyuanwangpan'],
  chaoxing_class: ['学习通', '超星', '邀请码', '入班', '班级资料', '课件', 'zlfx', 'ziliaofenxiang'],
  chaoxing_hub: ['学习通', '超星', '作业', '待办', '课程中心', '签到', 'xxt', 'kczx', 'xuexitong', 'kechengzhongxin',
    '作业截止', '作业什么时候交', '学习通考试', '学习通作业', 'zuoye', 'assignments', 'homework', '課題', '課題の締切'],
  chaoxing_inbox: ['学习通消息', '超星通知', '学习通收件箱', 'sjx', 'shoujianxiang'],
  broadband: ['网费', '宽带', '教育网', '网费缴纳', 'jywwf', 'wf', 'jiaoyuwangwangfei'],
  towergo: ['小塔', '小塔出行', '出行', '电动车', '电单车', '骑行', '骑车', '单车', '扫码用车', 'xtcx', 'xiaotachuxing'],
  ai: ['AI', '助手', '校园助手', 'xyzs', 'xiaoyuanzhushou'],
  schedule: ['课表', '今日课表', '今天有什么课', '下一节课', '本周课表', '我的课表', 'kb', 'kebiao', 'schedule'],
  campus_network: ['校园网', '上网', '网络认证', 'xyw', 'xiaoyuanwang', 'wifi'],
  notifications: ['通知', '提醒', '通知设置', '消息中心', 'tz', 'tongzhi'],
  settings: ['设置', '主题', '深色模式', '暗色', '语言', '外观', '个性化', '字体', 'sz', 'shezhi', 'theme', 'language'],
  privacy_data: ['隐私', '清除缓存', '清理数据', 'ysysj', 'yinsi', 'cache'],
  identity_auth_history: ['授权记录', 'sqjl', 'shouquanjilu'],
  export_center: ['导出', 'dczx', 'daochu'],
  school_website: ['官网', '学校官网', 'xxgw', 'guanwang'],
  quick_links: ['快捷链接', '门户', 'kjlj', 'kuaijielianjie'],
  service_stats: ['服务统计', 'fwtj', 'fuwutongji'],
  app_center: ['应用中心', '应用', 'yyzx', 'yingyongzhongxin'],
  official: ['公告动态', 'ggdt', 'gonggao'],
  feedback: ['反馈', '意见反馈', 'yjfk', 'fankui'],
  me: ['我的', '个人中心', 'wd', 'wode'],
  studentinfo: ['个人信息', '资料', 'grxx', 'gerenxinxi'],
  teacherprofile: ['教师资料', '个人信息', 'jszl', 'jiaoshiziliao'],
  teacherteaching: ['我的教学', 'wdjx', 'wodejiaoxue'],
  teacherexams: ['监考', 'ksyjk', 'jiankao'],
  teachernotifications: ['教务通知', 'jwtz', 'jiaowutongzhi'],
  teacherattendance: ['考勤', '点名', 'xskq', 'kaoqin'],
  teacherworkload: ['工作量', 'jsgzl', 'jiaoshigongzuoliang'],
  teacherexamaffairs: ['考试事务', 'kssw', 'kaoshishiwu'],
  teachercredits: ['学分统计', 'xftj', 'xuefentongji'],
  teacheradjustment: ['调课', '停课', '补课', 'ttbsq', 'tiaoke'],
  teacherroster: ['花名册', '学生名册', 'xsmc', 'xueshengmingce'],
  teachergradeentry: ['成绩录入', 'cjlr', 'chengjiluru'],
  teacherchaoxinganalytics: ['学习通学情', 'xxtxq', 'xueqing'],
  teacherportal: ['办事大厅', 'bsdt', 'banshidating'],
  teacherclassschedule: ['班级课表', 'bjkb', 'banjikebiao'],
  teacherroomschedule: ['教室课表', 'jskb', 'jiaoshikebiao'],
  teachercampuscode: ['校园码', 'xym', 'xiaoyuanma'],
  teacherworkflow: ['工作流', 'gzl', 'gongzuoliu'],
  teacheronecode: ['一码通', 'jsymt', 'ymt', 'yimatong']
})

const PLAYGROUND_SEARCH_ALIASES = Object.freeze([
  '游乐场', 'ylc', 'hgylc', 'youlechang',
  '湖工游乐场',
  '小游戏',
  '游戏',
  '漂流瓶',
  '积分'
])

const safeText = (value) => String(value ?? '').trim()
const normalizeText = (value) => safeText(value).toLowerCase().replace(/\s+/g, '')
const toPositiveInt = (value, fallback = 0) => {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.floor(num)
}

const WEEKDAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
const isOrderedCharMatch = (value, query) => {
  const normalized = normalizeText(value)
  if (!normalized || !query) return false
  let cursor = 0
  for (const char of query) {
    cursor = normalized.indexOf(char, cursor)
    if (cursor < 0) return false
    cursor += 1
  }
  return true
}

const scoreText = (value, query, weight) => {
  const normalized = normalizeText(value)
  if (!normalized || !query) return 0
  if (normalized === query) return weight + 40
  if (normalized.startsWith(query)) return weight + 20
  if (normalized.includes(query)) return weight
  if (isOrderedCharMatch(normalized, query)) return Math.max(1, weight - 18)
  return 0
}

const scoreService = (module, query) => {
  const aliases = [
    ...(Array.isArray(module?.aliases) ? module.aliases : []),
    ...(Object.prototype.hasOwnProperty.call(SERVICE_ALIASES, module?.id) ? SERVICE_ALIASES[module.id] : [])
  ]
  return Math.max(
    scoreText(module?.name, query, 120),
    scoreText(module?.desc || module?.description, query, 70),
    scoreText(module?.id, query, 45),
    ...aliases.map((alias) => scoreText(alias, query, 95))
  )
}

const scoreRecommendedApp = (app, query) => {
  const isBuiltinPlayground =
    Boolean(app?.isBuiltin) || safeText(app?.appId) === 'builtin-hbut-playground'
  const aliases = [
    ...(Array.isArray(app?.aliases) ? app.aliases : []),
    ...(isBuiltinPlayground ? PLAYGROUND_SEARCH_ALIASES : [])
  ]
  return Math.max(
    scoreText(app?.name, query, 120),
    scoreText(app?.description, query, 70),
    scoreText(app?.appId, query, 45),
    ...aliases.map((alias) => scoreText(alias, query, 95))
  )
}

const normalizeNoticeSummary = (notice) =>
  safeText(notice?.summary || notice?.description || notice?.content || '')

const byScoreThenTitle = (a, b) => {
  if (b.score !== a.score) return b.score - a.score
  return safeText(a.title).localeCompare(safeText(b.title), 'zh-Hans-CN')
}

const normalizeWeeks = (weeks) => {
  if (!Array.isArray(weeks)) return []
  return weeks.map((item) => Number(item)).filter((item) => Number.isFinite(item) && item > 0)
}

const getCoursePeriodRange = (course) => {
  const startPeriod = toPositiveInt(course?.period ?? course?.start_period, 0)
  if (startPeriod < 1 || startPeriod > 99) return null
  const endByField = toPositiveInt(course?.end_period, 0)
  const span = Math.max(1, toPositiveInt(course?.djs ?? course?.duration, 1))
  const computedEnd = endByField > 0 ? endByField : startPeriod + span - 1
  const endPeriod = Math.max(startPeriod, computedEnd)
  return { startPeriod, endPeriod }
}

const resolvePeriodTime = (periodTimeMap, period, field, fallback) =>
  safeText(periodTimeMap?.[period]?.[field] || fallback)

const getWeeklyCourseSignature = (course, room, teacher, weekday) => {
  const name = safeText(course?.name)
  const className = safeText(course?.class_name)
  const building = safeText(course?.building)
  const custom = course?.is_custom ? '1' : '0'
  return normalizeText(`${weekday}|${name}|${teacher}|${room}|${className}|${building}|${custom}`)
}

export const buildWeeklyCourseSearchEntries = ({
  courses = [],
  currentWeek = 1,
  periodTimeMap = {}
} = {}) => {
  const safeWeek = toPositiveInt(currentWeek, 1)
  const normalized = (Array.isArray(courses) ? courses : [])
    .filter((course) => {
      const name = safeText(course?.name)
      const weekday = toPositiveInt(course?.weekday, 0)
      const weeks = normalizeWeeks(course?.weeks)
      return name && weekday >= 1 && weekday <= 7 && (weeks.length === 0 || weeks.includes(safeWeek))
    })
    .map((course) => {
      const range = getCoursePeriodRange(course)
      if (!range) return null
      const weekday = toPositiveInt(course?.weekday, 0)
      const room = courseLocation(course) || '-'
      const teacher = safeText(course?.teacher || '-')
      return {
        ...course,
        weekday,
        weekdayLabel: WEEKDAY_LABELS[weekday] || `周${weekday}`,
        startPeriod: range.startPeriod,
        endPeriod: range.endPeriod,
        room,
        teacher,
        signature: getWeeklyCourseSignature(course, room, teacher, weekday)
      }
    })
    .filter(Boolean)
    .sort((a, b) =>
      a.weekday - b.weekday ||
      a.startPeriod - b.startPeriod ||
      a.endPeriod - b.endPeriod ||
      safeText(a.name).localeCompare(safeText(b.name), 'zh-Hans-CN')
    )

  const merged = []
  let index = 0
  while (index < normalized.length) {
    const current = normalized[index]
    let endPeriod = current.endPeriod
    let nextIndex = index + 1
    while (nextIndex < normalized.length) {
      const next = normalized[nextIndex]
      if (next.signature === current.signature && next.startPeriod <= endPeriod + 1) {
        endPeriod = Math.max(endPeriod, next.endPeriod)
        nextIndex += 1
        continue
      }
      break
    }

    const startText = resolvePeriodTime(periodTimeMap, current.startPeriod, 'start', safeText(current.start))
    const endText = resolvePeriodTime(periodTimeMap, endPeriod, 'end', safeText(current.end))
    const dedupeKey = normalizeText([
      safeWeek,
      current.weekday,
      current.name,
      current.teacher,
      current.room,
      current.startPeriod,
      endPeriod
    ].join('|'))
    merged.push({
      key: `week-${safeWeek}-${current.weekday}-${current.startPeriod}-${endPeriod}-${current.name}-${current.room}-${current.teacher}`,
      dedupeKey,
      name: current.name,
      room: current.room,
      teacher: current.teacher,
      weekday: current.weekday,
      weekdayLabel: current.weekdayLabel,
      startPeriod: current.startPeriod,
      endPeriod,
      start: startText,
      end: endText
    })
    index = nextIndex
  }
  return merged
}

const dedupeSearchItems = (items) => {
  const map = new Map()
  for (const item of items) {
    const key = safeText(item?.dedupeKey || item?.id)
    if (!key) continue
    const existing = map.get(key)
    if (!existing || item.score > existing.score) map.set(key, item)
  }
  return [...map.values()]
}

export const buildHomeSearchSections = ({
  query = '',
  modules = [],
  recommendedApps = [],
  courses = [],
  notices = [],
  sectionNames = {},
  limitPerSection = 6
} = {}) => {
  const normalizedQuery = normalizeText(query)
  if (!normalizedQuery) return []

  // 搜索结果统一转成可点击条目，页面层只负责导航与展示。
  const serviceItems = (Array.isArray(modules) ? modules : [])
    .filter(module => module?.available !== false && module?.enabled !== false)
    .map((module) => ({
      type: 'service',
      id: safeText(module?.id),
      title: safeText(module?.name),
      subtitle: safeText(module?.desc || module?.description),
      target: safeText(module?.id),
      iconKey: safeText(module?.iconKey || module?.id),
      color: safeText(module?.color),
      requiresLogin: module?.requiresLogin === true,
      score: scoreService(module, normalizedQuery)
    }))
    .filter((item) => item.id && item.title && item.score > 0)
    .sort(byScoreThenTitle)
    .slice(0, limitPerSection)

  const recommendedItems = (Array.isArray(recommendedApps) ? recommendedApps : [])
    .map((app) => ({
      type: 'recommended_app',
      id: safeText(app?.appId),
      title: safeText(app?.name),
      subtitle: safeText(app?.description),
      iconUrl: safeText(app?.iconUrl),
      isBuiltin: Boolean(app?.isBuiltin),
      raw: app,
      score: scoreRecommendedApp(app, normalizedQuery)
    }))
    .filter((item) => item.id && item.title && item.score > 0)
    .sort(byScoreThenTitle)
    .slice(0, limitPerSection)

  const courseItems = (Array.isArray(courses) ? courses : [])
    .map((course, index) => {
      const title = safeText(course?.name)
      const room = safeText(course?.room)
      const teacher = safeText(course?.teacher)
      const weekday = safeText(course?.weekdayLabel)
      const time = [safeText(course?.start), safeText(course?.end)].filter(Boolean).join(' - ')
      const score = Math.max(
        scoreText(title, normalizedQuery, 110),
        scoreText(room, normalizedQuery, 80),
        scoreText(teacher, normalizedQuery, 65),
        scoreText(weekday, normalizedQuery, 45)
      )
      return {
        type: 'course',
        id: safeText(course?.key || `course-${index}`),
        dedupeKey: safeText(course?.dedupeKey || course?.key || `course-${index}`),
        title,
        subtitle: [weekday, time, room, teacher].filter(Boolean).join(' · '),
        target: 'schedule',
        score
      }
    })
    .filter((item) => item.title && item.score > 0)
  const dedupedCourseItems = dedupeSearchItems(courseItems)
    .sort(byScoreThenTitle)
    .slice(0, limitPerSection)

  const noticeItems = (Array.isArray(notices) ? notices : [])
    .map((notice, index) => {
      const title = safeText(notice?.title)
      const summary = normalizeNoticeSummary(notice)
      const score = Math.max(
        scoreText(title, normalizedQuery, 100),
        scoreText(summary, normalizedQuery, 65)
      )
      return {
        type: 'notice',
        id: safeText(notice?.id || notice?.title || `notice-${index}`),
        title,
        subtitle: summary,
        target: 'notice',
        raw: notice,
        score
      }
    })
    .filter((item) => item.title && item.score > 0)
    .sort(byScoreThenTitle)
    .slice(0, limitPerSection)

  return [
    { title: sectionNames.services || '服务', items: serviceItems },
    { title: sectionNames.apps || '推荐应用', items: recommendedItems },
    { title: sectionNames.courses || '课程', items: dedupedCourseItems },
    { title: sectionNames.notices || '资讯', items: noticeItems }
  ].filter((section) => section.items.length > 0)
}
