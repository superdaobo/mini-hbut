import { TEST_ACCOUNT, isTestAccountCredentials } from './test_account.js'

const TEST_STUDENT_ID = TEST_ACCOUNT.studentId
const TEST_SEMESTER = '2025-2026-1'
const TEST_SYNC_TIME = '2026-07-06T08:00:00+08:00'
const DEMO_DISABLED_MESSAGE = '演示账号不执行真实操作'

const clone = (value) => {
  if (value == null) return value
  return JSON.parse(JSON.stringify(value))
}

const success = (payload = {}) => ({
  success: true,
  sync_time: TEST_SYNC_TIME,
  ...payload
})

const demoDisabled = (message = DEMO_DISABLED_MESSAGE) => ({
  success: false,
  demo_disabled: true,
  error: message,
  message
})

const resourceShareDisabled = () => ({
  ...demoDisabled(),
  url: 'data:text/plain;charset=utf-8,Mini-HBUT%20TestFlight%20demo%20resource',
  needAuth: false
})

const semestersPayload = success({
  semesters: ['2025-2026-1', '2024-2025-2', '2024-2025-1'],
  current: TEST_SEMESTER
})

const studentInfo = {
  student_id: TEST_STUDENT_ID,
  name: TEST_ACCOUNT.displayName,
  gender: '男',
  grade: '2026',
  college: '计算机学院',
  major: '软件工程',
  class_name: '软工2601',
  ethnicity: '汉族',
  birth_date: '2006-09-01',
  phone: '000****0000',
  email: 'demo.reviewer@example.com',
  id_number: '0000************00'
}

const studentInfoPayload = success({
  data: studentInfo,
  student_id: TEST_STUDENT_ID,
  name: TEST_ACCOUNT.displayName
})

const buildLocalDateYmd = (date) => {
  const yyyy = String(date.getFullYear())
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

const buildOffsetDateYmd = (offsetDays, baseDate = new Date()) => {
  const next = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays)
  return buildLocalDateYmd(next)
}

const makeGrade = ({ xnxq, kcbh, kcmc, xf, zhcj, xfjd, kcxz, skjs }) => ({
  xnxq,
  term: xnxq,
  kcbh,
  kcmc,
  course_name: kcmc,
  xf,
  course_credit: xf,
  hdxf: xf,
  earned_credit: xf,
  zhcj,
  final_score: zhcj,
  xfjd,
  kcxz,
  skjs,
  teacher: skjs,
  course_teacher: skjs
})

const grades = [
  // 2025-2026-1（7门，22.0学分）
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-SE-201',
    kcmc: '数据结构与算法',
    xf: '4.0',
    zhcj: '94',
    xfjd: '4.40',
    kcxz: '专业核心',
    skjs: '林致远'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-SE-202',
    kcmc: '计算机组成原理',
    xf: '4.0',
    zhcj: '89',
    xfjd: '3.90',
    kcxz: '专业核心',
    skjs: '赵启航'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-SE-203',
    kcmc: '操作系统原理',
    xf: '3.5',
    zhcj: '91',
    xfjd: '4.10',
    kcxz: '专业核心',
    skjs: '刘文博'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-SE-204',
    kcmc: '数据库系统原理',
    xf: '3.0',
    zhcj: '93',
    xfjd: '4.30',
    kcxz: '专业核心',
    skjs: '张景明'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-GE-204',
    kcmc: '大学英语 IV',
    xf: '2.0',
    zhcj: '优秀',
    xfjd: '4.50',
    kcxz: '公共基础',
    skjs: '周婉清'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-MA-201',
    kcmc: '概率论与数理统计',
    xf: '3.0',
    zhcj: '87',
    xfjd: '3.70',
    kcxz: '公共基础',
    skjs: '陈明远'
  }),
  makeGrade({
    xnxq: '2025-2026-1',
    kcbh: 'HBUT-SE-205',
    kcmc: '软件工程导论',
    xf: '2.5',
    zhcj: '95',
    xfjd: '4.50',
    kcxz: '专业核心',
    skjs: '许嘉禾'
  }),
  // 2024-2025-2（5门，16.5学分）
  makeGrade({
    xnxq: '2024-2025-2',
    kcbh: 'HBUT-MA-102',
    kcmc: '高等数学 A(下)',
    xf: '5.0',
    zhcj: '92',
    xfjd: '4.20',
    kcxz: '公共基础',
    skjs: '陈明远'
  }),
  makeGrade({
    xnxq: '2024-2025-2',
    kcbh: 'HBUT-SE-102',
    kcmc: '面向对象程序设计',
    xf: '3.5',
    zhcj: '96',
    xfjd: '4.60',
    kcxz: '专业核心',
    skjs: '林致远'
  }),
  makeGrade({
    xnxq: '2024-2025-2',
    kcbh: 'HBUT-SE-103',
    kcmc: '离散数学',
    xf: '3.0',
    zhcj: '88',
    xfjd: '3.80',
    kcxz: '专业核心',
    skjs: '吴思远'
  }),
  makeGrade({
    xnxq: '2024-2025-2',
    kcbh: 'HBUT-PH-102',
    kcmc: '大学物理 B',
    xf: '3.0',
    zhcj: '85',
    xfjd: '3.50',
    kcxz: '公共基础',
    skjs: '赵启航'
  }),
  makeGrade({
    xnxq: '2024-2025-2',
    kcbh: 'HBUT-GE-103',
    kcmc: '大学英语 III',
    xf: '2.0',
    zhcj: '90',
    xfjd: '4.00',
    kcxz: '公共基础',
    skjs: '周婉清'
  }),
  // 2024-2025-1（5门，16.0学分）
  makeGrade({
    xnxq: '2024-2025-1',
    kcbh: 'HBUT-MA-101',
    kcmc: '高等数学 A(上)',
    xf: '5.0',
    zhcj: '93',
    xfjd: '4.30',
    kcxz: '公共基础',
    skjs: '陈明远'
  }),
  makeGrade({
    xnxq: '2024-2025-1',
    kcbh: 'HBUT-SE-101',
    kcmc: '程序设计基础',
    xf: '3.5',
    zhcj: '91',
    xfjd: '4.10',
    kcxz: '专业核心',
    skjs: '林致远'
  }),
  makeGrade({
    xnxq: '2024-2025-1',
    kcbh: 'HBUT-MA-103',
    kcmc: '线性代数',
    xf: '2.5',
    zhcj: '89',
    xfjd: '3.90',
    kcxz: '公共基础',
    skjs: '张景明'
  }),
  makeGrade({
    xnxq: '2024-2025-1',
    kcbh: 'HBUT-GE-101',
    kcmc: '计算机导论',
    xf: '2.0',
    zhcj: '良好',
    xfjd: '3.80',
    kcxz: '通识选修',
    skjs: '吴思远'
  }),
  makeGrade({
    xnxq: '2024-2025-1',
    kcbh: 'HBUT-GE-102',
    kcmc: '思想道德与法治',
    xf: '3.0',
    zhcj: '90',
    xfjd: '4.00',
    kcxz: '必修',
    skjs: '李沐晴'
  })
]

const gradesPayload = success({ data: grades })

const ALL_WEEKS_1_TO_16 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
const EVEN_WEEKS_2_TO_16 = [2, 4, 6, 8, 10, 12, 14, 16]

const makeScheduleCourse = ({
  id,
  name,
  teacher,
  room,
  building,
  weekday,
  startPeriod,
  endPeriod,
  weeks = ALL_WEEKS_1_TO_16,
  weekText = '1-16周',
  credit = '3.0'
}) => ({
  id,
  name,
  teacher,
  room,
  room_code: room,
  building,
  class_name: '软工2601',
  semester: TEST_SEMESTER,
  credit,
  weekday,
  period: startPeriod,
  start_period: startPeriod,
  end_period: endPeriod,
  djs: endPeriod - startPeriod + 1,
  weeks: [...weeks],
  week_text: weekText,
  weeks_text: weekText
})

const scheduleCourses = [
  // 周一（3门：早 + 午 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-1',
    name: '高等数学 A',
    teacher: '陈明远',
    room: '一教 301',
    building: '第一教学楼',
    weekday: 1,
    startPeriod: 1,
    endPeriod: 2,
    credit: '5.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-2',
    name: '数据结构与算法',
    teacher: '林致远',
    room: '计算机楼 304',
    building: '计算机楼',
    weekday: 1,
    startPeriod: 5,
    endPeriod: 6,
    credit: '4.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-3',
    name: '形势与政策',
    teacher: '李沐晴',
    room: '一教 301',
    building: '第一教学楼',
    weekday: 1,
    startPeriod: 9,
    endPeriod: 10,
    weeks: EVEN_WEEKS_2_TO_16,
    weekText: '2-16双周',
    credit: '1.0'
  }),
  // 周二（3门：早 + 下午 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-4',
    name: '计算机组成原理',
    teacher: '赵启航',
    room: '二教 205',
    building: '第二教学楼',
    weekday: 2,
    startPeriod: 1,
    endPeriod: 2,
    credit: '4.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-5',
    name: '体育（羽毛球）',
    teacher: '孙明哲',
    room: '南区体育馆',
    building: '南区体育馆',
    weekday: 2,
    startPeriod: 7,
    endPeriod: 8,
    credit: '1.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-6',
    name: '人工智能导论',
    teacher: '吴思远',
    room: '三教 408',
    building: '第三教学楼',
    weekday: 2,
    startPeriod: 9,
    endPeriod: 10,
    credit: '2.0'
  }),
  // 周三（2门：上午 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-7',
    name: '操作系统原理',
    teacher: '刘文博',
    room: '二教 205',
    building: '第二教学楼',
    weekday: 3,
    startPeriod: 3,
    endPeriod: 4,
    credit: '3.5'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-8',
    name: 'Linux 系统实践',
    teacher: '林致远',
    room: '实训楼 502',
    building: '实训楼',
    weekday: 3,
    startPeriod: 9,
    endPeriod: 10,
    credit: '2.0'
  }),
  // 周四（2门：上午 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-9',
    name: '数据库系统原理',
    teacher: '张景明',
    room: '计算机楼 304',
    building: '计算机楼',
    weekday: 4,
    startPeriod: 3,
    endPeriod: 4,
    credit: '3.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-10',
    name: '大学英语 IV',
    teacher: '周婉清',
    room: '三教 408',
    building: '第三教学楼',
    weekday: 4,
    startPeriod: 9,
    endPeriod: 10,
    credit: '2.0'
  }),
  // 周五（2门：早 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-11',
    name: '概率论与数理统计',
    teacher: '陈明远',
    room: '一教 301',
    building: '第一教学楼',
    weekday: 5,
    startPeriod: 1,
    endPeriod: 2,
    credit: '3.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-12',
    name: '软件工程导论',
    teacher: '许嘉禾',
    room: '二教 205',
    building: '第二教学楼',
    weekday: 5,
    startPeriod: 9,
    endPeriod: 10,
    credit: '2.5'
  }),
  // 周六（2门：上午实验 + 晚）
  makeScheduleCourse({
    id: 'demo-schedule-13',
    name: '大学物理实验',
    teacher: '赵启航',
    room: '工程实训中心 B201',
    building: '工程实训中心',
    weekday: 6,
    startPeriod: 3,
    endPeriod: 4,
    weeks: EVEN_WEEKS_2_TO_16,
    weekText: '2-16双周',
    credit: '1.5'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-14',
    name: '计算机网络',
    teacher: '刘文博',
    room: '计算机楼 304',
    building: '计算机楼',
    weekday: 6,
    startPeriod: 9,
    endPeriod: 10,
    credit: '3.5'
  }),
  // 周日（2门：下午 + 晚实训）
  makeScheduleCourse({
    id: 'demo-schedule-15',
    name: '马克思主义基本原理',
    teacher: '李沐晴',
    room: '三教 408',
    building: '第三教学楼',
    weekday: 7,
    startPeriod: 5,
    endPeriod: 6,
    credit: '3.0'
  }),
  makeScheduleCourse({
    id: 'demo-schedule-16',
    name: '创新创业实训',
    teacher: '许嘉禾',
    room: '实训楼 502',
    building: '实训楼',
    weekday: 7,
    startPeriod: 9,
    endPeriod: 10,
    credit: '2.0'
  })
]

const schedulePayload = success({
  data: scheduleCourses,
  meta: {
    semester: TEST_SEMESTER,
    start_date: '2026-03-02',
    current_week: 8,
    total_weeks: 20,
    vacation_notice: ''
  }
})

const buildExamsPayload = (now = new Date()) => success({
  data: [
    {
      course_name: '数据结构与算法',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(3, now),
      exam_time: '09:00-11:00',
      location: '计算机楼 304',
      seat_no: '12'
    },
    {
      course_name: '计算机组成原理',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(5, now),
      exam_time: '14:00-16:00',
      location: '二教 205',
      seat_no: '08'
    },
    {
      course_name: '操作系统原理',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(7, now),
      exam_time: '09:00-11:00',
      location: '二教 310',
      seat_no: '21'
    },
    {
      course_name: '数据库系统原理',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(10, now),
      exam_time: '14:00-16:00',
      location: '一教 301',
      seat_no: '15'
    },
    {
      course_name: '概率论与数理统计',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(12, now),
      exam_time: '09:00-11:00',
      location: '一教 201',
      seat_no: '27'
    },
    {
      course_name: '大学英语 IV',
      exam_type: '期末考试',
      exam_date: buildOffsetDateYmd(15, now),
      exam_time: '14:00-16:00',
      location: '三教 408',
      seat_no: '04'
    }
  ]
})

const rankingPayload = success({
  data: {
    student_id: TEST_STUDENT_ID,
    name: TEST_ACCOUNT.displayName,
    major: '软件工程',
    gpa: '3.92',
    avg_score: '91.1',
    gpa_class_rank: 3,
    gpa_class_total: 42,
    gpa_major_rank: 11,
    gpa_major_total: 180,
    gpa_college_rank: 32,
    gpa_college_total: 640,
    avg_class_rank: 3,
    avg_class_total: 42,
    avg_major_rank: 12,
    avg_major_total: 180,
    avg_college_rank: 35,
    avg_college_total: 640
  }
})

const calendarPayload = success({
  data: [
    { ny: '2026-03', zc: 1, monday: '2', tuesday: '3', wednesday: '4', thursday: '5', friday: '6', saturday: '7', sunday: '8', bz: '开学周' },
    { ny: '2026-03', zc: 2, monday: '9', tuesday: '10', wednesday: '11', thursday: '12', friday: '13', saturday: '14', sunday: '15', bz: '' },
    { ny: '2026-03', zc: 3, monday: '16', tuesday: '17', wednesday: '18', thursday: '19', friday: '20', saturday: '21', sunday: '22', bz: '' },
    { ny: '2026-03', zc: 4, monday: '23', tuesday: '24', wednesday: '25', thursday: '26', friday: '27', saturday: '28', sunday: '29', bz: '' },
    { ny: '2026-04', zc: 5, monday: '30', tuesday: '31', wednesday: '1', thursday: '2', friday: '3', saturday: '4', sunday: '5', bz: '清明节' },
    { ny: '2026-04', zc: 6, monday: '6', tuesday: '7', wednesday: '8', thursday: '9', friday: '10', saturday: '11', sunday: '12', bz: '' },
    { ny: '2026-04', zc: 7, monday: '13', tuesday: '14', wednesday: '15', thursday: '16', friday: '17', saturday: '18', sunday: '19', bz: '' },
    { ny: '2026-04', zc: 8, monday: '20', tuesday: '21', wednesday: '22', thursday: '23', friday: '24', saturday: '25', sunday: '26', bz: '期中教学检查' }
  ],
  meta: {
    semester: TEST_SEMESTER,
    start_date: '2026-03-02',
    current_week: 8,
    total_weeks: 20
  }
})

const toAcademicCourse = (item) => ({
  kcbh: item.kcbh,
  kcmc: item.kcmc,
  xf: item.xf,
  hdxf: item.hdxf,
  xfjd: item.xfjd,
  zhcj: item.zhcj,
  xnxq: item.xnxq,
  kcxz: item.kcxz,
  kkyxmc: '计算机学院',
  skjs: item.skjs,
  wczt: '已修通过'
})

const ACADEMIC_PUBLIC_CODES = new Set([
  'HBUT-MA-101',
  'HBUT-MA-102',
  'HBUT-MA-103',
  'HBUT-MA-201',
  'HBUT-PH-102',
  'HBUT-GE-103',
  'HBUT-GE-102'
])
const ACADEMIC_MAJOR_CORE_CODES = new Set([
  'HBUT-SE-101',
  'HBUT-SE-102',
  'HBUT-SE-103',
  'HBUT-SE-201',
  'HBUT-SE-202',
  'HBUT-SE-203',
  'HBUT-SE-204'
])

const academicPayload = success({
  data: {
    summary: {
      gpa: '3.92',
      pjcj: '91.1',
      hdzxf: '54.5',
      yxkms: String(grades.length),
      bjgms: '0',
      gpazypm: '11/180',
      xwjdpm: '11/180'
    },
    tree: [
      {
        nodeId: 'demo-public-required',
        nodeName: '公共基础必修',
        yqzdxf: '24',
        yqzgxf: '30',
        kcList: grades
          .filter((item) => ACADEMIC_PUBLIC_CODES.has(item.kcbh))
          .map(toAcademicCourse)
      },
      {
        nodeId: 'demo-major-core',
        nodeName: '专业核心必修',
        yqzdxf: '24',
        yqzgxf: '32',
        kcList: grades
          .filter((item) => ACADEMIC_MAJOR_CORE_CODES.has(item.kcbh))
          .map(toAcademicCourse)
      },
      {
        nodeId: 'demo-practice-elective',
        nodeName: '实践与通识选修',
        yqzdxf: '6',
        yqzgxf: '12',
        kcList: grades
          .filter((item) => !ACADEMIC_PUBLIC_CODES.has(item.kcbh) && !ACADEMIC_MAJOR_CORE_CODES.has(item.kcbh))
          .map(toAcademicCourse)
      }
    ]
  }
})

const trainingOptionsPayload = success({
  options: {
    grade: [{ value: '2026', label: '2026级' }],
    kkxq: [
      { value: '2025-2026-1', label: '2025-2026-1' },
      { value: '2024-2025-2', label: '2024-2025-2' },
      { value: '2024-2025-1', label: '2024-2025-1' }
    ],
    kkyx: [{ value: 'demo-college', label: '计算机学院' }],
    kkjys: [{ value: 'demo-jys', label: '软件工程系' }],
    kcxz: [
      { value: '专业核心', label: '专业核心' },
      { value: '公共基础', label: '公共基础' },
      { value: '必修', label: '必修' },
      { value: '通识选修', label: '通识选修' }
    ],
    kcgs: [
      { value: '理论', label: '理论' },
      { value: '实验', label: '实验' }
    ]
  },
  defaults: {
    grade: '2026',
    kkxq: TEST_SEMESTER,
    kkyx: 'demo-college',
    kkjys: 'demo-jys'
  }
})

const trainingCoursesPayload = success({
  data: grades.map((item, index) => ({
    id: `demo-training-${index + 1}`,
    kcbh: item.kcbh,
    kcmc: item.kcmc,
    xf: item.xf,
    kcxz: item.kcxz,
    sfbx: item.kcxz === '通识选修' ? '选修' : '必修',
    kcgs: index % 4 === 1 ? '实验' : '理论',
    gradename: '2026级',
    ksxs: item.kcxz === '通识选修' ? '考查' : '考试',
    kkyxmc: '计算机学院',
    kkjysmc: '软件工程系',
    kkxq: item.xnxq
  })),
  page: 1,
  total: grades.length,
  totalPages: 1
})

const buildDormRooms = (prefix, floorNum, count) =>
  Array.from({ length: count }, (_, idx) => {
    const roomNo = `${floorNum}${String(idx + 1).padStart(2, '0')}`
    return {
      value: `${prefix}-${roomNo}`,
      label: `${roomNo}房间`
    }
  })

const buildDualDormLevels = (buildingPrefix, floors, roomsPerFloor) => {
  const levels = []
  floors.forEach((floorNum) => {
    const lightPrefix = `${buildingPrefix}-l${floorNum}`
    const acPrefix = `${buildingPrefix}-ac${floorNum}`
    levels.push(
      {
        value: lightPrefix,
        label: `照明${floorNum}层`,
        children: buildDormRooms(lightPrefix, floorNum, roomsPerFloor)
      },
      {
        value: acPrefix,
        label: `空调${floorNum}层`,
        children: buildDormRooms(acPrefix, floorNum, roomsPerFloor)
      }
    )
  })
  return levels
}

const buildPlainDormLevels = (buildingPrefix, floors, roomsPerFloor) =>
  floors.map((floorNum) => {
    const levelPrefix = `${buildingPrefix}-f${floorNum}`
    return {
      value: levelPrefix,
      label: `${floorNum}层`,
      children: buildDormRooms(levelPrefix, floorNum, roomsPerFloor)
    }
  })

const demoDormitoryDataset = [
  {
    value: 'nanhu',
    label: '南湖校区',
    children: [
      {
        value: 'dongyuan-1',
        label: '东苑1栋',
        children: buildDualDormLevels('dy1', [2, 3, 4], 6)
      },
      {
        value: 'xiyuan-3',
        label: '西苑3栋',
        children: buildDualDormLevels('xy3', [2, 3], 4)
      },
      {
        value: 'zhongqu-5',
        label: '中区5栋',
        children: buildPlainDormLevels('zq5', [2, 3], 4)
      }
    ]
  },
  {
    value: 'xunsihe',
    label: '巡司河校区',
    children: [
      {
        value: 'beiyuan-2',
        label: '北苑2栋',
        children: buildDualDormLevels('by2', [2], 4)
      }
    ]
  }
]

const hashDemoSeed = (text) => {
  let hash = 2166136261
  const input = String(text || '')
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const extractElectricityRoomToken = (keyOrPayload) => {
  if (typeof keyOrPayload === 'string') {
    const raw = keyOrPayload.trim()
    const roomMatch = raw.match(/([a-z]+\d+-(?:ac|l|f)\d+-\d+)$/i)
    if (roomMatch) return roomMatch[1].toLowerCase()
    return raw.toLowerCase()
  }
  if (keyOrPayload && typeof keyOrPayload === 'object') {
    const payload =
      keyOrPayload.payload && typeof keyOrPayload.payload === 'object'
        ? keyOrPayload.payload
        : keyOrPayload
    const room = String(payload.room_id ?? payload.room ?? payload.roomVerify ?? '').trim()
    if (room) return room.toLowerCase()
    const parts = [
      payload.area_id ?? payload.area,
      payload.building_id ?? payload.building,
      payload.layer_id ?? payload.level
    ]
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
    return parts.join('-').toLowerCase()
  }
  return ''
}

export const getTestAccountDormitoryDataset = () => clone(demoDormitoryDataset)

export const resolveTestAccountElectricityBalance = (keyOrPayload = '') => {
  const token = extractElectricityRoomToken(keyOrPayload)
  if (token === 'dy1-l3-302' || !token || token === `electricity:${TEST_STUDENT_ID}:light`) {
    return success({
      balance: '39.67',
      quantity: '68.40',
      status: '正常'
    })
  }
  if (token === 'dy1-ac3-302') {
    return success({
      balance: '65.42',
      quantity: '112.80',
      status: '正常'
    })
  }
  const isAc = /-ac\d+-/i.test(token) || token.includes(':ac')
  if (token === 'dy1-l3-301' || (!isAc && /-(?:l|f)\d+-301$/i.test(token))) {
    return success({
      balance: '3.94',
      quantity: '6.80',
      status: '余额偏低'
    })
  }

  const seed = hashDemoSeed(token)
  const quantityNum = isAc
    ? 58.0 + (seed % 1071) / 10
    : 24.5 + (seed % 941) / 10
  const balanceNum = quantityNum * 0.58
  return success({
    balance: balanceNum.toFixed(2),
    quantity: quantityNum.toFixed(2),
    status: quantityNum < 10 ? '余额偏低' : '正常'
  })
}

const DEFAULT_DAILY_USAGE = [3.4, 4.1, 3.8, 5.2, 4.6, 3.9, 4.2]
const DEFAULT_MONTHLY_USAGE = [96.4, 88.2, 114.6, 128.5, 142.0, 108.3]

export const resolveTestAccountElectricityUsageStats = (args = {}) => {
  const now = new Date()
  const roomVerify = String(args?.roomVerify || args?.roomPath?.[3] || 'dy1-l3-302').trim().toLowerCase()
  const roomName = String(args?.roomLabel || '').trim() || '南湖校区 东苑1栋 3层 302房间'
  const isDefaultRoom = !roomVerify || roomVerify === 'dy1-l3-302'
  const seed = hashDemoSeed(roomVerify || 'dy1-l3-302')
  const scale = isDefaultRoom ? 1 : 0.78 + (seed % 51) / 100

  const dailyValues = DEFAULT_DAILY_USAGE.map((base, idx) => {
    if (isDefaultRoom) return base
    const jitter = (((seed >> (idx * 3)) & 7) - 3) * 0.12
    return Number(Math.max(1.2, base * scale + jitter).toFixed(1))
  })
  const points = dailyValues.map((value, idx) => {
    const dateStr = buildOffsetDateYmd(idx - (dailyValues.length - 1), now)
    return {
      label: dateStr,
      date: dateStr,
      value,
      unit: '度'
    }
  })

  const monthlyValues = DEFAULT_MONTHLY_USAGE.map((base, idx) => {
    if (isDefaultRoom) return base
    const jitter = (((seed >> (idx * 4)) & 15) - 7) * 1.4
    return Number(Math.max(36.0, base * scale + jitter).toFixed(1))
  })
  const monthPoints = monthlyValues.map((value, idx) => {
    const offset = monthlyValues.length - 1 - idx
    const cursor = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    const ym = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`
    return {
      label: ym,
      date: ym,
      value,
      unit: '度'
    }
  })

  return {
    success: true,
    source: 'selected',
    room_name: roomName,
    today_use: String(dailyValues[dailyValues.length - 1].toFixed(1)),
    points,
    month_points: monthPoints
  }
}

const electricityPayload = resolveTestAccountElectricityBalance('dy1-l3-302')

const classroomBuildingsPayload = success({
  data: [
    { code: '1', name: '第一教学楼' },
    { code: '2', name: '第二教学楼' },
    { code: '3', name: '第三教学楼' },
    { code: '4', name: '实训楼' },
    { code: '5', name: '计算机楼' }
  ]
})

const demoClassrooms = [
  { id: 'demo-room-101', name: '一教 101', room: '101', room_name: '一教 101', building: '第一教学楼', floor: '1', type: '多媒体教室', campus: '南湖校区', capacity: 80, seats: 80 },
  { id: 'demo-room-203', name: '一教 203', room: '203', room_name: '一教 203', building: '第一教学楼', floor: '2', type: '多媒体教室', campus: '南湖校区', capacity: 60, seats: 60 },
  { id: 'demo-room-305', name: '一教 305', room: '305', room_name: '一教 305', building: '第一教学楼', floor: '3', type: '阶梯教室', campus: '南湖校区', capacity: 120, seats: 120 },
  { id: 'demo-room-2202', name: '二教 202', room: '202', room_name: '二教 202', building: '第二教学楼', floor: '2', type: '多媒体教室', campus: '南湖校区', capacity: 72, seats: 72 },
  { id: 'demo-room-2308', name: '二教 308', room: '308', room_name: '二教 308', building: '第二教学楼', floor: '3', type: '智慧教室', campus: '南湖校区', capacity: 96, seats: 96 },
  { id: 'demo-room-3204', name: '三教 204', room: '204', room_name: '三教 204', building: '第三教学楼', floor: '2', type: '多媒体教室', campus: '南湖校区', capacity: 72, seats: 72 },
  { id: 'demo-room-3410', name: '三教 410', room: '410', room_name: '三教 410', building: '第三教学楼', floor: '4', type: '阶梯教室', campus: '南湖校区', capacity: 108, seats: 108 },
  { id: 'demo-room-4306', name: '实训楼 306', room: '306', room_name: '实训楼 306', building: '实训楼', floor: '3', type: '专业机房', campus: '南湖校区', capacity: 56, seats: 56 },
  { id: 'demo-room-4502', name: '实训楼 502', room: '502', room_name: '实训楼 502', building: '实训楼', floor: '5', type: '软件实训室', campus: '南湖校区', capacity: 64, seats: 64 },
  { id: 'demo-room-5304', name: '计算机楼 304', room: '304', room_name: '计算机楼 304', building: '计算机楼', floor: '3', type: '研讨教室', campus: '南湖校区', capacity: 60, seats: 60 }
]

const resolveTestAccountClassrooms = (filter = {}) => {
  const buildingFilter = String(filter?.building || '').trim()
  const filtered = buildingFilter && buildingFilter !== 'all'
    ? demoClassrooms.filter((item) => item.building === buildingFilter || item.room_name.includes(buildingFilter))
    : demoClassrooms
  const list = filtered.length > 0 ? filtered : demoClassrooms
  const periods = Array.isArray(filter?.periods) && filter.periods.length > 0
    ? filter.periods
    : [1, 2, 3, 4]
  return success({
    data: clone(list),
    meta: {
      date_str: '2026-04-20',
      date_iso: '2026-04-20',
      week: Number(filter?.week) || 8,
      weekday: Number(filter?.weekday) || 1,
      weekday_name: '周一',
      semester: TEST_SEMESTER,
      periods,
      periods_str: `第${periods.join(',')}节`,
      total: list.length,
      loaded: list.length,
      truncated: false,
      filters_applied: true,
      filter_mode: 'student_period_query',
      availability: 'period_free',
      query_time: TEST_SYNC_TIME
    }
  })
}

const classroomPayload = resolveTestAccountClassrooms()

const loginAccessPayload = success({
  data: {
    current_login: {
      client_ip: '127.0.0.1',
      ip_location: 'TestFlight 演示环境',
      login_time: TEST_SYNC_TIME,
      browser: 'Mini HBUT Demo'
    },
    current_logins: [
      {
        client_ip: '127.0.0.1',
        ip_location: 'TestFlight 演示环境',
        login_time: TEST_SYNC_TIME,
        browser: 'Mini HBUT Demo'
      }
    ],
    app_access_records: [
      {
        app_name: 'mini-hbut',
        access_time: TEST_SYNC_TIME,
        auth_result: '成功',
        browser: 'Mini HBUT Demo'
      }
    ],
    auth_info: {
      phone_verified: true,
      phone: '138****2026',
      email_verified: true,
      email: 'reviewer@example.com',
      password_hint: '演示账号'
    },
    app_access_pagination: {
      page: 1,
      page_size: 10,
      total: 1,
      total_pages: 1
    }
  }
})

const libraryDictPayload = success({
  data: {
    resourceType: [{ code: 'BK', name: '图书' }],
    publisher: [{ code: 'demo-publisher', name: '高等教育出版社' }],
    author: [{ code: 'demo-author', name: '演示作者' }],
    discode1: [{ code: 'TP', name: '计算机技术' }],
    langCode: [{ code: 'chi', name: '中文' }],
    countryCode: [{ code: 'CN', name: '中国' }],
    locationId: [{ code: 'demo-lib', name: '南湖校区图书馆' }]
  }
})

const libraryBook = {
  recordId: 'demo-book-1',
  title: '软件工程导论',
  author: '演示作者',
  publisher: '高等教育出版社',
  publishYear: '2024',
  isbn: '9787040000000',
  callNo: ['TP311.5/DEMO'],
  locationName: '南湖校区图书馆',
  processTypeName: '可借'
}

const librarySearchPayload = success({
  data: {
    searchResult: [libraryBook],
    numFound: 1,
    facetResult: {
      resourceType: { BK: 1 },
      publisher: { demo_publisher: 1 },
      author: { demo_author: 1 },
      discode1: { TP: 1 },
      langCode: { chi: 1 },
      countryCode: { CN: 1 },
      locationId: { demo_lib: 1 }
    }
  }
})

const libraryDetailPayload = success({
  data: {
    detail: {
      ...libraryBook,
      adstract: '这是演示账号预置的图书详情，用于 TestFlight 审核浏览。'
    },
    holding: {
      orderFlag: '0'
    },
    holding_items: [
      {
        locationName: '南湖校区图书馆',
        callNo: 'TP311.5/DEMO',
        statusName: '在架'
      }
    ]
  }
})

const courseSelectionOverviewPayload = success({
  data: {
    tabs: [
      {
        xkgzid: 'demo-batch',
        xkgzMc: '演示选课批次',
        kklx: '01'
      }
    ],
    pcencs: {
      'demo-batch': 'demo-pcenc'
    },
    has_valid_pcencs: true,
    message: '演示账号仅展示选课流程，不允许提交真实选课。'
  }
})

const courseSelectionListPayload = success({
  data: {
    condition: {},
    available_ratio: '100',
    occupied_slots: [],
    count: 1,
    courses: [
      {
        id: 'demo-course-selection-1',
        jxbid: 'demo-course-selection-1',
        kcmc: '创新创业基础',
        kcbh: 'DEMO-XK-001',
        teacher: '演示教师',
        xf: '2.0',
        kcxz: '通识选修',
        schedule: '周二第7-8节',
        capacity: 80,
        selected: 12
      }
    ],
    message: ''
  }
})

const campusCodeConfigPayload = success({
  resultData: {
    disableOnline: false,
    enableOffline: true,
    refreshSecond: 60
  }
})

const campusCodePayload = success({
  resultData: {
    qrcode: `MINI-HBUT-DEMO-${TEST_STUDENT_ID}`,
    balance: '88.80',
    idSerial: TEST_STUDENT_ID,
    userName: TEST_ACCOUNT.displayName
  }
})

const qxzkbOptionsPayload = success({
  data: {
    xnxq: [{ value: TEST_SEMESTER, label: TEST_SEMESTER }],
    yx: [{ value: 'demo-college', label: '计算机学院' }],
    nj: [{ value: '2026', label: '2026级' }]
  }
})

const onlineLearningPayload = success({
  data: {
    connected: true,
    status: 'ready',
    message: '演示账号学习平台数据',
    courses: [
      {
        id: 'demo-online-1',
        course_id: 'demo-online-course',
        clazz_id: 'demo-online-class',
        title: '软件工程导论',
        teacher: '演示教师',
        progress_text: '已完成 65%',
        progress_rate: 65,
        pending_count: 2
      }
    ]
  }
})

const onlineOutlinePayload = success({
  data: {
    sections: [
      {
        id: 'demo-section-1',
        title: '第一章 软件工程概述',
        tasks: [
          {
            id: 'demo-task-1',
            title: '课程导学',
            type: 'video',
            status: '已完成',
            progress: '100%'
          },
          {
            id: 'demo-task-2',
            title: '章节测验',
            type: 'quiz',
            status: '未完成',
            progress: '0%'
          }
        ]
      }
    ]
  }
})

const schoolInboxPayload = {
  items: [
    {
      id: 'demo-inbox-1',
      title: 'TestFlight 演示通知',
      summary: '这是演示账号的预置消息。',
      body: '<p>这是演示账号的预置消息内容，用于审核人员浏览学校消息模块。</p>',
      createdAt: TEST_SYNC_TIME,
      isRead: false,
      source: 'portal'
    }
  ],
  fetchedAt: TEST_SYNC_TIME,
  source: 'portal'
}

const forumCategories = [
  { id: 1, slug: 'campus', name: '校园广场', description: 'TestFlight 演示校园交流' },
  { id: 2, slug: 'study', name: '学习互助', description: '演示账号预置学习讨论' }
]

const forumThreads = [
  {
    id: 101,
    category_id: 1,
    title: 'TestFlight 演示帖',
    content_md: '这是演示账号预置的社区帖子，不会连接真实论坛服务。',
    author_student_id: TEST_STUDENT_ID,
    created_at: TEST_SYNC_TIME,
    updated_at: TEST_SYNC_TIME,
    reply_count: 1,
    up_count: 3,
    down_count: 0,
    attachment_ids: []
  },
  {
    id: 102,
    category_id: 2,
    title: '课程资料互助演示',
    content_md: '这里展示学习互助模块的本地演示内容。',
    author_student_id: '2026000002',
    created_at: TEST_SYNC_TIME,
    updated_at: TEST_SYNC_TIME,
    reply_count: 0,
    up_count: 1,
    down_count: 0,
    attachment_ids: ['demo-forum-attachment']
  }
]

const forumReplies = [
  {
    id: 201,
    thread_id: 101,
    content_md: '这是一条本地演示回复。',
    author_student_id: '2026000002',
    created_at: TEST_SYNC_TIME,
    up_count: 2,
    down_count: 0,
    attachment_ids: []
  }
]

const forumPolls = [
  {
    id: 301,
    title: 'TestFlight 审核体验投票',
    description: '本地演示投票，不会写入远端。',
    status: 'active',
    created_at: TEST_SYNC_TIME,
    my_vote_option_id: null,
    options: [
      { id: 1, label: '界面清晰', score: 10, votes: 8 },
      { id: 2, label: '功能完整', score: 9, votes: 6 },
      { id: 3, label: '需要改进', score: 3, votes: 1 }
    ]
  }
]

const forumProfile = {
  student_id: TEST_STUDENT_ID,
  nickname: TEST_ACCOUNT.displayName,
  avatar_url: '',
  bio: 'TestFlight 本地演示社区资料',
  is_admin: false
}

const forumStats = {
  thread_count: 1,
  reply_count: 1,
  bookmark_count: 1,
  checkin_count: 3
}

const forumBadges = [
  { badge_key: 'reviewer', display_name: '审核体验官' }
]

const forumDemoDisabled = (message = '未知测试账号 forum 请求已拦截') => ({
  success: false,
  demo_disabled: true,
  error: message,
  message
})

const resourceShareXml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getcontentlength>0</d:getcontentlength></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/TestFlight演示资料/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getcontentlength>0</d:getcontentlength></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/TestFlight演示资料/使用说明.txt</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>128</d:getcontentlength><d:getcontenttype>text/plain</d:getcontenttype></d:prop></d:propstat>
  </d:response>
</d:multistatus>`

const cachePayloads = new Map([
  ['semesters', semestersPayload],
  [`grades:${TEST_STUDENT_ID}`, gradesPayload],
  [`schedule:${TEST_STUDENT_ID}`, schedulePayload],
  [`schedule:${TEST_STUDENT_ID}:${TEST_SEMESTER}`, schedulePayload],
  [`studentinfo:${TEST_STUDENT_ID}`, studentInfoPayload],
  [`student_info:${TEST_STUDENT_ID}`, studentInfoPayload],
  [`ranking:${TEST_STUDENT_ID}`, rankingPayload],
  [`ranking:${TEST_STUDENT_ID}:all`, rankingPayload],
  [`ranking:${TEST_STUDENT_ID}:current`, rankingPayload],
  [`ranking:${TEST_STUDENT_ID}:${TEST_SEMESTER}`, rankingPayload],
  [`calendar:${TEST_STUDENT_ID}:current`, calendarPayload],
  [`calendar:${TEST_STUDENT_ID}:${TEST_SEMESTER}`, calendarPayload],
  [`academic:${TEST_STUDENT_ID}:1`, academicPayload],
  [`academic:${TEST_STUDENT_ID}:0`, academicPayload],
  [`academic:${TEST_STUDENT_ID}:2`, academicPayload],
  [`academic:${TEST_STUDENT_ID}:4`, academicPayload],
  [`training:options:${TEST_STUDENT_ID}`, trainingOptionsPayload],
  [`training:jys:${TEST_STUDENT_ID}:demo-college`, success({ data: trainingOptionsPayload.options.kkjys })],
  [`electricity:${TEST_STUDENT_ID}:light`, electricityPayload],
  ['classroom:buildings', classroomBuildingsPayload]
])

export const getTestAccountGrades = () => clone(grades)

export const seedTestAccountCaches = (setCachedData, studentId = TEST_STUDENT_ID) => {
  if (typeof setCachedData !== 'function') return []
  const sid = String(studentId || TEST_STUDENT_ID).trim() || TEST_STUDENT_ID
  const examsPayload = buildExamsPayload()
  const entries = [
    [`grades:${sid}`, gradesPayload],
    [`schedule:${sid}`, schedulePayload],
    [`schedule:${sid}:${TEST_SEMESTER}`, schedulePayload],
    [`studentinfo:${sid}`, studentInfoPayload],
    [`student_info:${sid}`, studentInfoPayload],
    [`exams:${sid}:current`, examsPayload],
    [`exams:${sid}:${TEST_SEMESTER}`, examsPayload],
    [`ranking:${sid}:current`, rankingPayload],
    [`ranking:${sid}:all`, rankingPayload],
    [`calendar:${sid}:current`, calendarPayload],
    [`calendar:${sid}:${TEST_SEMESTER}`, calendarPayload],
    [`academic:${sid}:1`, academicPayload],
    [`training:options:${sid}`, trainingOptionsPayload],
    [`training:jys:${sid}:demo-college`, success({ data: trainingOptionsPayload.options.kkjys })],
    [`training:${sid}:1:${JSON.stringify(trainingOptionsPayload.defaults)}`, trainingCoursesPayload],
    [`electricity:${sid}:light`, electricityPayload]
  ]

  entries.forEach(([key, payload]) => setCachedData(key, clone(payload)))
  return entries.map(([key]) => key)
}

export const resolveTestAccountCachePayload = (key) => {
  const text = String(key || '').trim()
  if (!text) return null
  if (text.startsWith(`electricity:${TEST_STUDENT_ID}:`) || text.startsWith('electricity::')) {
    return resolveTestAccountElectricityBalance(text)
  }
  if (text.startsWith(`exams:${TEST_STUDENT_ID}`)) return buildExamsPayload()
  if (cachePayloads.has(text)) return clone(cachePayloads.get(text))
  if (text.startsWith(`grades:${TEST_STUDENT_ID}`)) return clone(gradesPayload)
  if (text.startsWith(`schedule:${TEST_STUDENT_ID}`)) return clone(schedulePayload)
  if (text.startsWith(`studentinfo:${TEST_STUDENT_ID}`) || text.startsWith(`student_info:${TEST_STUDENT_ID}`)) return clone(studentInfoPayload)
  if (text.startsWith(`ranking:${TEST_STUDENT_ID}`)) return clone(rankingPayload)
  if (text.startsWith(`calendar:${TEST_STUDENT_ID}`)) return clone(calendarPayload)
  if (text.startsWith(`academic:${TEST_STUDENT_ID}`)) return clone(academicPayload)
  if (text.startsWith(`training:options:${TEST_STUDENT_ID}`)) return clone(trainingOptionsPayload)
  if (text.startsWith(`training:jys:${TEST_STUDENT_ID}`)) return success({ data: clone(trainingOptionsPayload.options.kkjys) })
  if (text.startsWith(`training:${TEST_STUDENT_ID}:`)) return clone(trainingCoursesPayload)
  if (text.startsWith('classroom:')) {
    if (text === 'classroom:buildings' || text.endsWith(':buildings')) return clone(classroomBuildingsPayload)
    const buildingMatch = text.match(/:b([^:]+)/)
    let building = ''
    if (buildingMatch && buildingMatch[1] && buildingMatch[1] !== 'all') {
      try {
        building = decodeURIComponent(buildingMatch[1])
      } catch {
        building = buildingMatch[1]
      }
    }
    return building ? resolveTestAccountClassrooms({ building }) : clone(classroomPayload)
  }
  return null
}

export const resolveTestAccountHttpResponse = (method, url, data = {}) => {
  const httpMethod = String(method || '').toLowerCase()
  const path = String(url || '')

  if (httpMethod === 'post' && path.includes('/v2/start_login')) {
    if (!isTestAccountCredentials(data?.username, data?.password)) return null
    return success({
      data: {
        student_id: TEST_STUDENT_ID,
        name: TEST_ACCOUNT.displayName,
        login_method: 'test_account'
      }
    })
  }

  if (httpMethod === 'get' && path.includes('/v2/semesters')) return clone(semestersPayload)
  if (httpMethod === 'get' && path.includes('/v2/qxzkb/options')) return clone(qxzkbOptionsPayload)
  if (httpMethod === 'get' && path.includes('/v2/classroom/buildings')) return clone(classroomBuildingsPayload)

  if (httpMethod !== 'post') return null
  if (path.includes('/v2/quick_fetch')) return clone(gradesPayload)
  if (path.includes('/v2/grade_teacher')) return success({ by_kcbh: {}, semesters: {} })
  if (path.includes('/v2/schedule/custom/list')) return success({ data: [] })
  if (path.includes('/v2/schedule/custom/add') || path.includes('/v2/schedule/custom/update') || path.includes('/v2/schedule/custom/delete')) return demoDisabled()
  if (path.includes('/v2/schedule/event/list')) return success({ data: [] })
  if (path.includes('/v2/schedule/export_calendar')) return success({ url: 'mini-hbut-demo-calendar://readonly' })
  if (path.includes('/v2/schedule/query')) return clone(schedulePayload)
  if (path.includes('/v2/student_login_access')) return clone(loginAccessPayload)
  if (path.includes('/v2/student_info')) return clone(studentInfoPayload)
  if (path.includes('/v2/exams')) return buildExamsPayload()
  if (path.includes('/v2/ranking')) return clone(rankingPayload)
  if (path.includes('/v2/calendar')) return clone(calendarPayload)
  if (path.includes('/v2/academic_progress')) return clone(academicPayload)
  if (path.includes('/v2/classroom/query')) return resolveTestAccountClassrooms(data)
  if (path.includes('/v2/training_plan/options')) return clone(trainingOptionsPayload)
  if (path.includes('/v2/training_plan/jys')) return success({ data: clone(trainingOptionsPayload.options.kkjys) })
  if (path.includes('/v2/training_plan')) return clone(trainingCoursesPayload)
  if (path.includes('/v2/electricity/balance')) return resolveTestAccountElectricityBalance(data)
  if (path.includes('/v2/campus_code/config')) return clone(campusCodeConfigPayload)
  if (path.includes('/v2/campus_code/qrcode')) return clone(campusCodePayload)
  if (path.includes('/v2/campus_code/order_status')) return success({ resultData: { status: '5' } })
  if (path.includes('/v2/library/dict')) return clone(libraryDictPayload)
  if (path.includes('/v2/library/search')) return clone(librarySearchPayload)
  if (path.includes('/v2/library/detail')) return clone(libraryDetailPayload)
  if (path.includes('/v2/qxzkb/jcinfo')) return success({ data: [] })
  if (path.includes('/v2/qxzkb/zyxx')) return success({ data: [] })
  if (path.includes('/v2/qxzkb/kkjys')) return success({ data: [] })
  if (path.includes('/v2/qxzkb/query')) return success({ data: [] })
  if (path.includes('/v2/course_selection/overview')) return clone(courseSelectionOverviewPayload)
  if (path.includes('/v2/course_selection/list')) return clone(courseSelectionListPayload)
  if (path.includes('/v2/course_selection/end_time')) return success({ data: { remaining_seconds: 3600, countdown_text: '01:00:00', is_preview: false } })
  if (path.includes('/v2/course_selection/selected_courses')) return success({ data: { courses: [] } })
  if (path.includes('/v2/course_selection/child_classes')) return success({ data: { classes: [] } })
  if (path.includes('/v2/course_selection/select') || path.includes('/v2/course_selection/withdraw')) return demoDisabled()
  if (path.includes('/v2/course_selection/detail_intro')) return success({ data: { intro: '演示课程说明。' } })
  if (path.includes('/v2/course_selection/detail_teacher')) return success({ data: { teachers: [{ name: '演示教师', title: '讲师' }] } })
  if (path.includes('/v2/online_learning/sync_now') || path.includes('/v2/online_learning/clear_cache')) return demoDisabled()
  if (path.includes('/v2/online_learning/overview')) return clone(onlineLearningPayload)
  if (path.includes('/v2/online_learning/sync_runs')) return success({ data: { runs: [] } })
  if (path.includes('/v2/chaoxing/session_status')) return success({ data: { connected: true, status: 'ready', message: '演示会话已连接' } })
  if (path.includes('/v2/chaoxing/courses') || path.includes('/v2/yuketang/courses')) return clone(onlineLearningPayload)
  if (path.includes('/v2/chaoxing/course_outline') || path.includes('/v2/yuketang/course_outline')) return clone(onlineOutlinePayload)
  if (path.includes('/v2/chaoxing/course_progress') || path.includes('/v2/yuketang/course_progress')) return success({ data: { percent: 65, progress_text: '已完成 65%' } })
  if (path.includes('/v2/chaoxing/knowledge_cards') || path.includes('/v2/chaoxing/video_status') || path.includes('/v2/yuketang/course_chapters') || path.includes('/v2/yuketang/leaf_info')) return clone(onlineOutlinePayload)
  if (path.includes('/v2/chaoxing/report_progress') || path.includes('/v2/yuketang/heartbeat') || path.includes('/v2/chaoxing/launch_url') || path.includes('/v2/yuketang/qr_login')) return demoDisabled()

  return null
}

export const resolveTestAccountNativeResponse = (command, args = {}) => {
  const name = String(command || '').trim()
  if (!name) return null

  if (name === 'fetch_student_info') return clone(studentInfoPayload)
  if (name === 'sync_grades') return clone(gradesPayload)
  if (name === 'sync_schedule') return clone(schedulePayload)
  if (name === 'fetch_semesters') return clone(semestersPayload)
  if (name === 'fetch_exams') return buildExamsPayload()
  if (name === 'fetch_ranking') return clone(rankingPayload)
  if (name === 'fetch_calendar_data') return clone(calendarPayload)
  if (name === 'fetch_academic_progress') return clone(academicPayload)
  if (name === 'fetch_training_plan_options') return clone(trainingOptionsPayload)
  if (name === 'fetch_training_plan_jys') return success({ data: clone(trainingOptionsPayload.options.kkjys) })
  if (name === 'fetch_training_plan_courses') return clone(trainingCoursesPayload)
  if (name === 'fetch_classroom_buildings') return clone(classroomBuildingsPayload)
  if (name === 'fetch_classrooms') return resolveTestAccountClassrooms(args)
  if (name === 'fetch_personal_login_access_info') return clone(loginAccessPayload)
  if (name === 'get_grade_teacher_cache' || name === 'sync_grade_teachers_current_semester') return success({ by_kcbh: {}, semesters: {} })
  if (name === 'list_custom_schedule_courses' || name === 'list_all_custom_schedule_courses') return success({ data: [] })
  if (name === 'add_custom_schedule_course' || name === 'update_custom_schedule_course' || name === 'delete_custom_schedule_course') return demoDisabled()
  if (name === 'export_schedule_calendar') return success({ url: 'mini-hbut-demo-calendar://readonly' })
  if (name === 'electricity_query_account') {
    const resolved = resolveTestAccountElectricityBalance(args)
    return {
      success: true,
      resultData: {
        utilityStatusName: resolved.status,
        sync_time: resolved.sync_time,
        templateList: [
          { code: 'balance', value: resolved.balance },
          { code: 'quantity', value: resolved.quantity }
        ]
      }
    }
  }
  if (name === 'electricity_usage_stats') return resolveTestAccountElectricityUsageStats(args)
  if (name.startsWith('campus_code_')) {
    if (name.includes('config')) return clone(campusCodeConfigPayload)
    if (name.includes('qrcode')) return clone(campusCodePayload)
    return success({ resultData: { status: '5' } })
  }
  if (name.startsWith('fetch_library') || name.startsWith('search_library')) {
    if (name.includes('dict')) return clone(libraryDictPayload)
    return clone(librarySearchPayload)
  }
  if (name === 'fetch_library_book_detail') return clone(libraryDetailPayload)
  if (name.startsWith('fetch_qxzkb')) return success({ data: [] })
  if (name.includes('course_selection')) {
    if (name.includes('select_') || name.includes('withdraw')) return demoDisabled()
    return success({ data: {} })
  }
  if (name.startsWith('online_learning') || name.startsWith('chaoxing_') || name.startsWith('yuketang_')) {
    if (name.includes('sync') || name.includes('clear') || name.includes('report') || name.includes('heartbeat') || name.includes('qr_login')) return demoDisabled()
    return clone(onlineLearningPayload)
  }
  if (name === 'fetch_transaction_history') return success({ data: [] })
  if (name === 'school_inbox_fetch') return clone(schoolInboxPayload)
  if (name === 'school_inbox_detail_fetch') {
    const fallback = args?.fallback && typeof args.fallback === 'object' ? args.fallback : schoolInboxPayload.items[0]
    return { ...clone(fallback), body: fallback.body || schoolInboxPayload.items[0].body }
  }
  if (name === 'school_inbox_mark_read') return { success: true }
  if (name === 'resource_share_list_dir_native') return { success: true, xml: resourceShareXml }
  if (name === 'resource_share_direct_url_native') return resourceShareDisabled()
  if (name === 'resource_share_fetch_file_payload_native') return demoDisabled()
  if (name === 'get_cookies') return ''
  if (name === 'restore_session' || name === 'restore_latest_session' || name === 'login') return { student_id: TEST_STUDENT_ID, name: TEST_ACCOUNT.displayName }
  if (name === 'logout' || name === 'refresh_session' || name === 'set_offline_user_context') return { success: true }
  if (name === 'refresh_electricity_token') return { success: true }
  if (name === 'get_ocr_runtime_status') return { success: true, status: 'disabled', demo: true }
  if (name === 'hbut_ai_init' || name === 'hbut_ai_chat' || name === 'hbut_ai_upload') return demoDisabled('演示账号不调用 AI 服务')

  return null
}

const parseForumPath = (path) => {
  try {
    return new URL(String(path || '/'), 'https://mini-hbut.local')
  } catch {
    return new URL('/', 'https://mini-hbut.local')
  }
}

const isFormDataPayload = (value) =>
  typeof FormData !== 'undefined' && value instanceof FormData

const normalizeForumBody = (body) =>
  body && typeof body === 'object' && !isFormDataPayload(body) ? body : {}

const findForumThread = (threadId) => {
  const id = Number(threadId || 0)
  return forumThreads.find((thread) => Number(thread.id) === id) || forumThreads[0]
}

export const resolveTestAccountForumResponse = (path, options = {}) => {
  const method = String(options?.method || 'GET').toUpperCase()
  const url = parseForumPath(path)
  const pathname = url.pathname.replace(/\/+$/, '') || '/'
  const body = normalizeForumBody(options?.body)

  if (pathname === '/auth/token') {
    return {
      token: 'test-account-forum-token',
      expires_at: 4102444800
    }
  }

  if (method === 'GET' && pathname === '/categories') {
    return { items: clone(forumCategories) }
  }
  if (method === 'POST' && pathname === '/categories') {
    return {
      id: Number(body.id || 99),
      slug: String(body.slug || 'demo').trim() || 'demo',
      name: String(body.name || '演示版块').trim() || '演示版块',
      description: String(body.description || '').trim()
    }
  }

  if (method === 'GET' && pathname === '/threads/hot') {
    return { items: clone(forumThreads) }
  }
  if (method === 'GET' && pathname === '/threads') {
    const categoryId = Number(url.searchParams.get('category_id') || 0)
    const items = categoryId
      ? forumThreads.filter((thread) => Number(thread.category_id) === categoryId)
      : forumThreads
    return { items: clone(items) }
  }
  if (method === 'GET' && pathname === '/search') {
    const query = String(url.searchParams.get('q') || '').trim().toLowerCase()
    const items = query
      ? forumThreads.filter((thread) =>
        `${thread.title} ${thread.content_md}`.toLowerCase().includes(query)
      )
      : forumThreads
    return { items: clone(items) }
  }
  if (method === 'POST' && pathname === '/threads') {
    return {
      ...clone(forumThreads[0]),
      id: 901,
      category_id: Number(body.category_id || forumCategories[0].id),
      title: String(body.title || '演示新帖').trim() || '演示新帖',
      content_md: String(body.content_md || '演示账号本地发帖内容').trim(),
      attachment_ids: Array.isArray(body.attachment_ids) ? clone(body.attachment_ids) : [],
      reply_count: 0,
      created_at: TEST_SYNC_TIME,
      updated_at: TEST_SYNC_TIME
    }
  }

  const threadMatch = pathname.match(/^\/threads\/([^/]+)$/)
  if (method === 'GET' && threadMatch) {
    const thread = findForumThread(threadMatch[1])
    return {
      thread: clone(thread),
      replies: Number(thread.id) === 101 ? clone(forumReplies) : []
    }
  }

  const replyMatch = pathname.match(/^\/threads\/([^/]+)\/replies$/)
  if (method === 'POST' && replyMatch) {
    return {
      id: 902,
      thread_id: Number(replyMatch[1] || 0),
      content_md: String(body.content_md || '演示账号本地回复').trim(),
      author_student_id: TEST_STUDENT_ID,
      created_at: TEST_SYNC_TIME,
      up_count: 0,
      down_count: 0,
      attachment_ids: Array.isArray(body.attachment_ids) ? clone(body.attachment_ids) : []
    }
  }

  if (method === 'POST' && (
    /^\/posts\/[^/]+\/reactions$/.test(pathname) ||
    /^\/threads\/[^/]+\/bookmark$/.test(pathname) ||
    pathname === '/follows' ||
    pathname === '/reports' ||
    pathname === '/messages' ||
    pathname === '/checkins'
  )) {
    return { success: true, demo: true }
  }

  if (method === 'GET' && pathname === '/polls') {
    return { items: clone(forumPolls) }
  }
  if (method === 'POST' && /^\/polls\/[^/]+\/votes$/.test(pathname)) {
    return {
      ...clone(forumPolls[0]),
      my_vote_option_id: Number(body.option_id || forumPolls[0].options[0].id)
    }
  }
  if (method === 'POST' && pathname === '/admin/polls') {
    return {
      id: 903,
      title: String(body.title || '演示管理员投票').trim() || '演示管理员投票',
      description: String(body.description || '').trim(),
      status: 'active',
      created_at: TEST_SYNC_TIME,
      my_vote_option_id: null,
      options: Array.isArray(body.options)
        ? body.options.map((option, index) => ({
          id: index + 1,
          label: String(option.label || `选项 ${index + 1}`).trim(),
          score: Number(option.score || 0),
          votes: 0
        }))
        : clone(forumPolls[0].options)
    }
  }
  if (method === 'POST' && /^\/admin\/polls\/[^/]+\/close$/.test(pathname)) {
    return {
      ...clone(forumPolls[0]),
      status: 'closed'
    }
  }

  if (method === 'GET' && pathname === '/me/summary') {
    return {
      profile: clone(forumProfile),
      stats: clone(forumStats)
    }
  }
  if (method === 'GET' && pathname === '/me/threads') return { items: clone(forumThreads.slice(0, 1)) }
  if (method === 'GET' && pathname === '/me/replies') {
    return {
      items: forumReplies.map((reply) => ({
        ...clone(reply),
        thread_title: forumThreads.find((thread) => Number(thread.id) === Number(reply.thread_id))?.title || '演示帖子'
      }))
    }
  }
  if (method === 'GET' && pathname === '/me/bookmarks') return { items: clone(forumThreads.slice(1, 2)) }
  if (method === 'GET' && pathname === '/notifications') {
    return {
      items: [
        {
          id: 401,
          title: 'TestFlight 演示通知',
          content: '这是本地演示社区通知。',
          created_at: TEST_SYNC_TIME,
          is_read: 0
        }
      ]
    }
  }
  if (method === 'GET' && pathname === '/messages') {
    return {
      items: [
        {
          id: 501,
          sender_student_id: '2026000002',
          receiver_student_id: TEST_STUDENT_ID,
          content: '欢迎体验 Mini-HBUT 社区演示。',
          created_at: TEST_SYNC_TIME
        }
      ]
    }
  }
  if (method === 'GET' && pathname === '/badges') return { items: clone(forumBadges) }

  const userMatch = pathname.match(/^\/users\/([^/]+)$/)
  if (method === 'GET' && userMatch) {
    const target = decodeURIComponent(userMatch[1])
    return {
      profile: {
        ...clone(forumProfile),
        student_id: target,
        nickname: target === TEST_STUDENT_ID ? TEST_ACCOUNT.displayName : `演示用户 ${target.slice(-4)}`
      },
      stats: clone(forumStats),
      badges: clone(forumBadges)
    }
  }

  if (method === 'POST' && pathname === '/attachments') {
    return {
      attachment_id: 'demo-forum-attachment',
      url: 'data:text/plain;charset=utf-8,Mini-HBUT%20forum%20demo%20attachment'
    }
  }

  if (method === 'GET' && pathname === '/backups') return { items: [] }
  if (method === 'GET' && pathname === '/admin/reports') return { items: [] }
  if (method === 'GET' && pathname === '/admin/users') return { items: [] }
  if (method === 'GET' && pathname === '/admin/backups') return { items: [] }
  if (method === 'POST' && pathname.startsWith('/admin/')) {
    return { success: true, demo: true }
  }

  return forumDemoDisabled()
}
