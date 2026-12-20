import Link from 'next/link';
import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { PRODUCT_FACTS } from '@/content/docsFacts';

interface AcademicModule {
  id: string;
  title: string;
  entry: string;
  sources: string[];
  usage: string[];
  states: string[];
}

const academicModules: AcademicModule[] = [
  {
    id: 'grades',
    title: '1. 成绩查询与 GPA 计算',
    entry: '首页 → 教务服务 → 成绩查询（或默认快捷入口）',
    sources: [
      'apps/client/src/components/GradeView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/grade/service.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/grades.rs',
      'apps/client/src-tauri/crates/hbut-domain/Cargo.toml',
    ],
    usage: [
      '按学期聚合展示课程成绩卡片，顶部实时统计已修门数、获得总学分、算术平均分、平均学分绩点（GPA）及未通过门数摘要。',
      '筛选栏支持「全部学期 / 单学期」切换、课程名模糊检索、通过/未通过过滤、补考/重修标记筛选与多维排序，一键重置即可恢复默认视图。',
      '点击任意课程展开详情抽屉，透明展示平时/期末分项（若教务公开）、学分、绩点换算公式（绩点 = 分数 / 10 - 5）及学分绩点明细；领域计算由纯 Rust 库 apps/client/src-tauri/crates/hbut-domain 统一承载。',
      '顶部 Tab 同时保留「给分记录」快捷切页，点击课程详情中的任课教师姓名亦可一键带参跳转检索该教师历年给分分布。',
    ],
    states: [
      '支持 SQLite grades_cache 按学号离线持久化：断网或教务夜间维护时秒开本地快照，并在顶部展示非阻塞离线标识与上次同步时间（sync_time）。',
      '挂科识别严格区分「成绩暂未录入为空」「缓考/免修」与真实未达及格线课程，避免出分季误判恐慌。',
    ],
  },
  {
    id: 'grade-distribution',
    title: '2. 给分记录（教师 / 科目双模式）',
    entry: '首页 → 教务服务 → 给分记录；或 成绩查询 → 给分记录 Tab；或 课表/成绩详情点击教师名',
    sources: [
      'apps/client/src/components/GradeDistributionPage.vue',
      'apps/client/src/components/GradeDistributionView.vue',
      'apps/client/src/utils/grade_distribution.js',
      'apps/client/src/utils/grade_distribution_query.ts',
    ],
    usage: [
      '已升级为首页「教务服务」独立一级模块（紧邻成绩查询），同时与成绩页内 Tab 共享同一响应式状态视图，互不干扰滚动位置。',
      '支持「按教师查询」与「按科目查询」双模式自由切换：可观察特定任课教师在不同课程上的历年平均分、优秀率与各分数段人数柱状分布，或横向对比同一门课程不同教学班的给分差异。',
      '内置防抖与递增请求序号（requestSeq）乱序保护：快速切换模式或连续输入关键词时自动丢弃在途慢响应，杜绝旧词结果回写覆盖。',
    ],
    states: [
      '服务地址由 remote_config.json 的 backend.groups 主备两域架构统一健康调度下发，不再依赖早期 URL 字符串拼接派生。',
      '样本量较少的新开课程或未收录班次会明确展示空状态提示，仅供选课与学业规划参考。',
    ],
  },
  {
    id: 'schedule',
    title: '3. 时间画布课表与 AI 导课',
    entry: '底部主 Tab → 课表（或首页快捷入口 / 今日安排卡片）',
    sources: [
      'apps/client/src/components/ScheduleView.vue',
      'apps/client/src/utils/schedule_prefetch.js',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/schedule.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/schedule.rs',
    ],
    usage: [
      '统一周视图「时间画布」：同轴呈现教务排课、支持任意起止分钟的跨节次「个人日程（Event）」、以及复用考试缓存叠加的红色「考」字卡片（顶部支持全部/课表/日程三态过滤）。',
      '遇到选修撞课或单双周重叠时，可在「合并折叠 / 并排平铺」两种视图间切换；支持单门教务课隐藏恢复，以及自定义课程「仅删本周 / 删整学期」精细管理。',
      '右上角管理抽屉内置「AI 结构化导入」四步向导（复制含 16 色色板 Schema 的提示词 → 交给任意多模态大模型识别截图 → 粘贴 JSON 自动去重判冲 → 网格预览一键导入），并支持云同步与 .ics 日历导出。',
    ],
    states: [
      '冷启动优先读取本地渲染快照与 schedule_cache 实现零白屏秒开，后台静默校准当前教学周（resolveCurrentSemester）。',
      '选课中心选/退课成功后会自动广播刷新信号使课表即时重拉；手机桌面小组件深链点击可精准高亮定位对应节次。',
    ],
  },
  {
    id: 'classroom',
    title: '4. 空教室与学习时段规划',
    entry: '首页 → 教务服务 → 空教室（或首页自习空档推荐卡）',
    sources: [
      'apps/client/src/components/ClassroomView.vue',
      'apps/client/src/utils/classroom_snapshot.ts',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/classroom.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/classroom_query.rs',
    ],
    usage: [
      `${PRODUCT_FACTS.versionTag} 全新融合「个人学习时段规划」：自动综合你本周已同步的课程、个人日程与考试安排，识别出真正无冲突的可自习空档。`,
      '支持按具体日期、教学周、星期、多选连续节次与教学楼精准检索空闲教室，展示教室名称、校区、类型与座位容量，支持分页逐步展开。',
      '进入页面默认按当前时刻智能预选剩余节次，适合临时寻找换乘自习室或小组研讨场地。',
    ],
    states: [
      '采用短 TTL classroom_cache 兼顾实时性与弱网回退；在个人课表与考试尚未同步完整前不会盲目推断全天为空闲，避免误导。',
      '学校后端预热慢响应时自动重试并保留上一屏有效结果，无匹配教室时给出放宽节次或楼栋建议。',
    ],
  },
  {
    id: 'exams',
    title: '5. 考试安排与倒计时',
    entry: '首页 → 教务服务 → 考试安排',
    sources: [
      'apps/client/src/components/ExamView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/exam.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/exams.rs',
    ],
    usage: [
      '按学期拉取全部期末/期中/补考安排，卡片清晰列出课程名、考试性质、日期、起止时间、考场楼栋教室与座位号。',
      '待考科目按开考时间升序置顶并醒目展示「今天 / 明天 / 剩余 N 天」倒计时；已结束科目自动下沉弱化归档。',
      '拉取成功的考试快照会自动同步至「时间画布课表（红色考字卡）」与 Android / iOS 考试倒计时桌面小组件。',
    ],
    states: [
      '支持本地离线缓存回退并显示 sync_time；时间暂未排定的科目会在课表时间轴以虚线占位卡安全展示，不抛解析异常。',
    ],
  },
  {
    id: 'ranking',
    title: '6. 绩点与算术平均分排名',
    entry: '首页 → 教务服务 → 绩点排名',
    sources: [
      'apps/client/src/components/RankingView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/ranking.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/ranking.rs',
    ],
    usage: [
      '支持按单学期或入学以来全部学期查看个人 GPA、算术平均分（avg_score）、累计学分，以及在行政班、专业、学院三个维度的名次与总人数百分位。',
      '页面拆分为个人核心指标卡、绩点排名对比卡与平均分排名对比卡，切换学期下拉框即时重算。',
    ],
    states: [
      '内置会话过期自动重登重试与本地缓存兜底；若学院教务尚未生成当期排名，会明确提示「暂无排名数据」。',
    ],
  },
  {
    id: 'course-selection',
    title: '7. 选课中心（实时选退课与已选查询）',
    entry: '首页 → 教务服务 → 选课中心',
    sources: [
      'apps/client/src/components/CourseSelectionView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/course_selection.rs',
    ],
    usage: [
      '提供「实时选课」与「已选信息查询」双工作台：选课模式自动加载开放选课轮次（批次）、学分上限与多维筛选器（课程性质、归属、校区、网课标识等）。',
      '课程卡片直观标出剩余容量、已选状态与当前课表时间冲突预警；含实验/习题子教学班的课程会引导先完成子班选择再二次确认提交。',
      '支持在开放轮次内一键选课与退课，操作成功后即时刷新批次列表并通知课表页失效重拉。',
    ],
    states: [
      '选课属于强实时交易操作，严禁使用过期离线缓存冒充实时余量；非选课开放期会友好提示「当前暂无开放选课批次」，此时仍可使用「信息查询」核对本学期已选课程。',
    ],
  },
  {
    id: 'global-schedule',
    title: '8. 全校课表（蹭课与班级课表查询）',
    entry: '首页 → 教务服务 → 全校课表',
    sources: [
      'apps/client/src/components/GlobalScheduleView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/qxzkb.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/qxzkb_options.rs',
    ],
    usage: [
      '支持按学期、开课院系、课程名称、任课教师、行政班级、课程性质与节次组合检索全校排课大表。',
      '支持从列表一键聚合切入「班级课表网格视图」，按周次浏览目标行政班完整周课表，方便跨专业旁听、转专业排课参考或师生核对教室占用。',
    ],
    states: [
      '筛选项字典与公共查询结果写入独立的 qxzkb_public_cache 公共缓存表，弱网下仍可查阅已加载过的班级课表。',
    ],
  },
  {
    id: 'academic-progress-and-plan',
    title: '9. 学业完成情况与培养方案',
    entry: '首页 → 教务服务 → 学业情况 / 培养方案',
    sources: [
      'apps/client/src/components/AcademicProgressView.vue',
      'apps/client/src/components/TrainingPlanView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/training_plan.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/academic_progress.rs',
    ],
    usage: [
      '「学业完成情况」按课程性质、培养方案、教学计划与毕业最低学分要求生成可折叠分类树，逐类标出要求学分、已获学分、修读中与未修缺口课程。',
      '「培养方案」支持按年级、开课学期、院系与联动教研室、课程编号检索专业完整教学计划，提前规划高年级选修路径。',
    ],
    states: [
      '两模块均支持长周期 SQLite 离线快照（含 training_plan_cache），毕业审核季即使教务高峰拥堵也可随时离线核对学分缺口。',
    ],
  },
  {
    id: 'teaching-eval',
    title: '10. 学生评教（只读进度核查 + 官方入口）',
    entry: '首页 → 教务服务 → 学生评教',
    sources: [
      'apps/client/src/components/TeachingEvalView.vue',
      'apps/client/src/features/academic/useTeachingEvaluation.ts',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/teaching_eval.rs',
    ],
    usage: [
      '自动汇总当前开放的学评教与问卷调查批次（区分课程教学评价与综合问卷），清晰分组展示「待评」与「已完成」进度百分比及具体待评教师名单。',
      '点击任意问卷可预览评价指标详情；需要正式打分提交时，点击页面「前往官方评教页面」即可安全唤起教务系统完成提交，兼顾进度提醒与评教合规稳妥。',
    ],
    states: [
      '未到期末/期中评教开放窗口时展示「当前暂无开放评教任务」空状态；App Store 审核访客态下自动按只读合规策略收敛。',
    ],
  },
  {
    id: 'calendar-inbox-profile-orientation',
    title: '11. 校历、校内信箱、学籍档案与智慧迎新',
    entry: '首页 → 教务服务 → 校历 / 校内信箱；我的 → 顶部学籍卡；首页 → 智慧迎新',
    sources: [
      'apps/client/src/components/CalendarView.vue',
      'apps/client/src/components/SchoolInboxView.vue',
      'apps/client/src/components/StudentInfoView.vue',
      'apps/client/src/components/SmartOrientationView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/school_inbox.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/student_info.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/smart_orientation.rs',
    ],
    usage: [
      '校历（CalendarView）：按学期展示教学周次起止日期、法定节假日备注与当前教学周高亮，是全端周次推算的权威基准。',
      '校内信箱（SchoolInboxView）：聚合教务系统站内通知与选课/调停课提醒，支持富文本安全净化预览与已读状态同步（教师身份下仅改本地已读标记，严守零远程写请求）。',
      '个人学籍档案（StudentInfoView）：在「我的」页点击顶部个人卡片进入，查阅院系、专业、行政班、学制与预计毕业时间等只读学籍字段（超长 TTL 缓存）。',
      '智慧迎新（SmartOrientationView）：提供消息、班导师、辅导员、宿舍分配与新生信息 5 个只读 Tab，支持免登录浏览迎新公共指引。',
    ],
    states: [
      '校内信箱兼容融合门户密码登录与 Casdoor OIDC / 设备直登会话，缺失登录方式标记时自动回退教务通知通道，不会误报掉线。',
    ],
  },
];

const commonStates: Array<{ term: string; desc: string }> = [
  {
    term: '9 / 10 位学号全兼容',
    desc: '教务解析器与会话守卫完整兼容 10 位本科生学号与 9 位研究生学号；若你是教职工工号，请直接参阅专页「教师端指南」。',
  },
  {
    term: '按账号隔离离线快照',
    desc: '除实时选退课外，成绩、课表、考试、排名、空教室、学业进度、培养方案、校历与学籍均按学号/学期写入本地 SQLite 缓存表，离线回退时统一标注 sync_time。',
  },
  {
    term: '会话自愈与重登边界',
    desc: '当教务系统 JSESSIONID 过期时，Rust session_guard 会自动读取系统原生 Keyring / AndroidKeyStore 凭据静默重登续期并重放原请求，无需手动反复输密码。',
  },
];

export default function AcademicServices() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="教务服务全量指南"
        lead={`本页完整覆盖 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）学生端全部教务与学业模块：成绩与 GPA、教师/科目双模给分记录、时间画布课表、空教室时段规划、考试、排名、选课、全校课表、学业完成度、培养方案、学生评教、校历、校内信箱、学籍档案与智慧迎新。`}
      />

      <Callout tone="info" title="教职工用户请前往「教师端指南」">
        如果你使用教职工工号登录客户端，教务系统将自动切换为 <strong>100% 严格只读白名单模式</strong>（含课表主 Tab「我的 / 班级 / 教室」三档网格、授课教学班、监考、考勤、工作量、成绩录入进度等 18 个专属视图），请直接阅读{' '}
        <Link href="/docs/teacher-guide">教师端全量指南</Link>。
      </Callout>

      <DocSection id="common-mechanisms" title="通用会话与离线保障机制">
        <DefinitionList items={commonStates} />
      </DocSection>

      <DocSection id="modules" title="十二大教务模块入口、用法与状态边界">
        {academicModules.map((module) => (
          <div key={module.id} className="mb-10 last:mb-0">
            <h3 id={module.id}>{module.title}</h3>
            <p>
              <strong>客户端入口：</strong>
              {module.entry}
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>受控源码路径：</strong>
              {module.sources.map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <h4>核心能力与操作要点</h4>
            <ul>
              {module.usage.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h4>运行状态与异常兜底</h4>
            <ul>
              {module.states.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="source-evidence" title="架构与源码证据总表">
        <ul>
          <li>
            <strong>首页教务分组元数据</strong>：<code>apps/client/src/config/dashboard_modules.ts</code>（定义 12 项学生教务模块 ID 与排序），动态路由注册表位于 <code>apps/client/src/app/viewRegistry.ts</code>。
          </li>
          <li>
            <strong>教务 HTTP 解析与会话层</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/mod.rs</code> 及其子模块（<code>grades.rs</code>、<code>schedule.rs</code>、<code>exams.rs</code>、<code>ranking.rs</code>、<code>classroom_query.rs</code>、<code>academic_progress.rs</code>、<code>training_plan.rs</code>、<code>calendar.rs</code>、<code>student_info.rs</code>），全校课表独立位于 <code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/qxzkb.rs</code>。
          </li>
          <li>
            <strong>GPA 纯领域内核与 SQLite 离线表</strong>：纯计算逻辑抽离于 <code>apps/client/src-tauri/crates/hbut-domain/Cargo.toml</code>，数据库迁移与多表缓存位于 <code>apps/client/src-tauri/crates/mini-hbut-core/src/db.rs</code> 与 <code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="阅读教师端全量指南" href="/docs/teacher-guide">
          查看教职工只读安全白名单、课表三档内嵌网格与 18 项教学考务专属视图。
        </DocCard>
        <DocCard title="继续阅读校园生活指南" href="/docs/campus-life">
          了解照明/空调双计费电费、双轨图书馆预约、双地图导览、小塔出行与校园网认证。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
