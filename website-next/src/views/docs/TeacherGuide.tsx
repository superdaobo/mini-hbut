import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { PairTable } from '@/views/docs/_parts/dev-b/Lists';
import { CLIENT_SCALE_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

export default function TeacherGuide() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="教师端全量指南"
        lead={`${PRODUCT_FACTS.name} 自教师门户 V2 起提供完整的教职工专属工作台，覆盖今日授课、三档应用内课表网格、考务监考、工作量、考勤统计与教师一码通等 ${CLIENT_SCALE_FACTS.teacherReadonlyViews} 个专属视图，并在底层强制执行 100% 只读安全边界。`}
      />

      <DocSection id="overview-and-safety" title="设计定位与 100% 只读安全承诺">
        <p>
          教师端并非对学生端界面的简单改字，而是从身份识别、首页分类、课表数据源到本地缓存作用域完全独立的双角色体系。考虑到教务管理后台涉及成绩录入、调停课审批与学籍信息等高敏感操作，客户端在架构层立下了不可绕过的只读安全防线：
        </p>

        <Callout tone="info" title="Rust 底层 Fail-Closed 只读白名单">
          所有教师侧教务网络请求均必须通过{' '}
          <code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/readonly.rs</code>{' '}
          登记校验：默认仅放行已审计的查询路径，并自动拦截包含{' '}
          <code>save / add / create / update / delete / submit / confirm / import / export / approve</code>{' '}
          等写动词词根的接口，从根源上杜绝误改成绩、误触重算或误提交工作流审批。
        </Callout>

        <DefinitionList
          items={[
            {
              term: '零服务端写操作',
              desc: '成绩录入进度、调停补记录、个人申请/待办/经办工作流与通知均以只读方式展示；通知「已读」状态仅记录在设备本地。',
            },
            {
              term: '一码通禁付款码',
              desc: '教师校园码仅提供身份通行二维码与补助钱包/本人流水只读查看，主动屏蔽付款码生成与消费扣款接口。',
            },
            {
              term: '缓存作用域物理隔离',
              desc: (
                <>
                  教师缓存、提醒快照与本地已读状态统一采用{' '}
                  <code>{'teacher:{accountId}:{semester}'}</code> 作用域键，与学生端的{' '}
                  <code>{'student:'}</code> 命名空间完全隔离，同一台设备切换师生多账号绝不串数据。
                </>
              ),
            },
            {
              term: '脱敏与隐私保护',
              desc: '工号与密码存入操作系统原生 Keyring / AndroidKeyStore；全校未按班级过滤的超大名册接口在端侧直接拒绝拉取，防止批量个人信息落地。',
            },
          ]}
        />
      </DocSection>

      <DocSection id="login-and-role" title="工号登录与多账号切换">
        <Steps
          items={[
            <>
              <strong>切换教师登录入口</strong>：打开客户端登录页（
              <code>apps/client/src/components/LoginV3.vue</code>
              ），在顶部身份栏切换至<strong>「教师端」</strong>模式。教师模式统一走学校融合门户（CAS）通道，支持<strong>教职工工号 + 融合门户密码</strong>或<strong>融合门户扫码登录</strong>（遇到图形验证码时自动调用 OCR 识别重试）。
            </>,
            <>
              <strong>服务端真实角色裁决</strong>：登录成功后，后端通过教务门户主页与菜单树核验真实教职工角色（
              <code>user_sessions.role = &apos;teacher&apos;</code>
              ），自动装载教师专属首页分类、底部导航路由与权限矩阵（
              <code>apps/client/src/config/role_capabilities.js</code>）。
            </>,
            <>
              <strong>多账号无感切换</strong>：若同时管理兼职辅导员、任课教师或测试账号，可在「我的 → 账号管理」中保存多个账号并通过在线切号能力一键切换，记忆列表按学生/教师角色自动分组隔离。
            </>,
          ]}
        />
      </DocSection>

      <DocSection id="home-and-schedule" title="教师首页与三档应用内课表">
        <p>
          登录教师账号后，首页「今日安排」自动切换为<strong>「今日授课」</strong>语义（不再出现学生端的“去上课”文案），展示当日待授课程、节次、教学楼教室与剩余课时，并同样支持{' '}
          {PRODUCT_FACTS.versionTag} 的<strong>经典 / 液态玻璃</strong>双主题及<strong>简约 / 此刻 / 单手</strong>三种首页布局。
        </p>
        <p>
          底部主导航<strong>「课表」</strong>Tab（<code>apps/client/src/components/ScheduleView.vue</code>）在教师身份下升级为<strong>应用内三档网格视图</strong>，彻底告别跳出外部浏览器的割裂体验：
        </p>

        <DocCardGrid cols={3}>
          <DocCard title="1. 我的课表（个人授课）">
            自动拉取当前学期本人全部授课排班，支持 1–20 教学周滑动切换、连堂课程自动合并、个人日程（Event）叠加与 ICS 日历导出。
          </DocCard>
          <DocCard title="2. 班级课表（按行政班查）">
            支持按入学年份与班级名称（如「25建筑学2」）实时检索全校行政班，选中后直接在应用内复用统一课表网格渲染整周课表。
          </DocCard>
          <DocCard title="3. 教室课表（按场地查）">
            内置教学楼与教室快速检索，直接查看目标教室在指定学期与周次的排课占用网格，自动剥离教务原始 HTML 弹窗脚本标签。
          </DocCard>
        </DocCardGrid>
      </DocSection>

      <DocSection id="teaching-and-academic" title="教学、考务与教务查询模块详解">
        <p>
          教师首页「所有功能」按业务域划分为<strong>教务系统</strong>、<strong>学习通</strong>与<strong>校园资源</strong>三个一级分类（定义于{' '}
          <code>apps/client/src/config/teacher_feature_catalog.ts</code>）。以下为教务与教学管理相关的专属模块说明：
        </p>

        <PairTable
          head={['模块名称（视图 ID）', '核心能力与数据边界说明']}
          codeFirst={false}
          rows={[
            [
              <>
                <strong>我的教学</strong>（<code>teacherteaching</code>）
              </>,
              '聚合展示本学期「教学任务」与「教学班」双维度列表，严格按教学班号 jxbid 精确关联（避免教务接口不同粒度错位），支持查看选课人数、学分、总学时与开课院系。',
            ],
            [
              <>
                <strong>考试与监考</strong>（<code>teacherexams</code>）
              </>,
              '一站式汇总「我的监考安排」与「任课班级期末考试」，自动计算距离开考剩余天数并支持本地考前提醒。',
            ],
            [
              <>
                <strong>考务事务</strong>（<code>teacherexamaffairs</code>）
              </>,
              '集中查阅缓考任务名单、剩余试卷统计与学生评教结果概览（仅读取已生成结果，绝不触发服务端 checkRefresh 重算接口）。',
            ],
            [
              <>
                <strong>学生考勤统计</strong>（<code>teacherattendance</code>）
              </>,
              '按授课教学班查看第 1–20 周学生出勤状态统计汇总，辅助核对课堂出勤率。',
            ],
            [
              <>
                <strong>教学工作量</strong>（<code>teacherworkload</code>）
              </>,
              '对接学校独立 /twork 工作量微服务只读接口，展示当前学年/学期核算的教学工作量明细与汇总指标。',
            ],
            [
              <>
                <strong>成绩录入进度</strong>（<code>teachergradeentry</code>）
              </>,
              '只读查看各任课教学班的平时/期末成绩录入状态与提交进度，不开放移动端改分入口以确保教务合规。',
            ],
            [
              <>
                <strong>调停补课记录</strong>（<code>teacheradjustment</code>）
              </>,
              '对照展示「我的调停补课历史申请」与「当前可申请调停补的排课列表」，方便课前核查调课生效状态。',
            ],
            [
              <>
                <strong>学分统计</strong>（<code>teachercredits</code>）
              </>,
              '查看所带班级或相关专业的学分完成统计及不及格课程分布明细。',
            ],
            [
              <>
                <strong>只读工作流</strong>（<code>teacherworkflow</code>）
              </>,
              '同步教务 Activiti 流程中心的「我的申请」「我的待办」「我的经办」三栏进度，随时掌握审批流转节点。',
            ],
            [
              <>
                <strong>教务通知与办事大厅</strong>（<code>teachernotifications</code> / <code>teacherportal</code>）
              </>,
              '浏览教务收件箱通知（自动清洗富文本并支持本地已读标记）及教师常用办事大厅门户卡片导航；底部「通知」主 Tab 在教师身份下亦直达教师通知页。',
            ],
            [
              <>
                <strong>班级课表 / 教室课表独立页</strong>（<code>teacherclassschedule</code> / <code>teacherroomschedule</code>）
              </>,
              '除课表主 Tab 三档切换外，首页亦保留独立快捷入口，支持搜索班级或教室并在页内直接渲染周课表网格。',
            ],
            [
              <>
                <strong>学生名册与隐私限流查询</strong>（<code>teacherroster</code>）
              </>,
              '支持按所授教学班查看名册或输入学生姓名精确检索（单页上限 20 条）。为防范裸调触发全校 5.6 万余条记录返回，客户端强制要求先选定教学班或非空姓名条件才发起请求，仅裁剪保留 7 项基础教学字段，且全程纯内存态展示、离开页面立即清空（零本地持久化落盘）。',
            ],
          ]}
        />

        <p>
          此外，教师首页还共享开放了已适配教师权限的<strong>全校课表</strong>（<code>qxzkb</code>）、<strong>空教室查询</strong>（<code>classroom</code>，对接教师专属 <code>toZyKjsPage</code> 查询契约）与<strong>校历</strong>（<code>calendar</code>）。
        </p>
      </DocSection>

      <DocSection id="chaoxing-and-onecode" title="学习通学情、教师一码通与校园资源">
        <PairTable
          head={['模块名称（视图 ID）', '核心能力与数据边界说明']}
          codeFirst={false}
          rows={[
            [
              <>
                <strong>学习通学情分析</strong>（<code>teacherchaoxinganalytics</code>）
              </>,
              '归属首页「学习通」独立分类。自动复用超星教师会话展示所授课程章节统计，并提供作业批阅、考试管理官方页面的应用内主题自适应只读承载。',
            ],
            [
              <>
                <strong>教师校园码</strong>（<code>teachercampuscode</code>）
              </>,
              '归属「校园资源」分类。只读展示教职工一码通身份通行二维码与卡片在用状态，严格剥离消费付款码能力。',
            ],
            [
              <>
                <strong>教师一码通</strong>（<code>teacheronecode</code>）
              </>,
              '聚合展示教职工普通钱包与补助钱包余额、本人消费与补贴流水明细、一码通系统通知以及已绑定校园网账号的网费状态。',
            ],
            [
              <>
                <strong>教师个人档案</strong>（<code>teacherprofile</code>）
              </>,
              '从底部「我的」页面进入，展示教职工工号、姓名、所属院系/部门编码及当前激活的教务角色标识。',
            ],
            [
              <>
                <strong>共享校园资源</strong>（<code>library</code> / <code>campus_map</code> / <code>resource_share</code>）
              </>,
              '免重复登录直接使用馆藏检索、高清照片版校园地图与 WebDAV 教学资料共享预览。',
            ],
          ]}
        />
      </DocSection>

      <DocSection id="error-states-and-sources" title="常见状态说明与源码证据索引">
        <p>
          教师端所有接口均经过统一错误分类器（<code>classifyTeacherErrorKind</code>）归一化为多语言可读提示，不会向界面直接抛出原始 HTML 报错栈：
        </p>

        <DefinitionList
          items={[
            {
              term: 'empty（暂无记录）',
              desc: '接口正常响应但当前学期无监考、无调停课或无待办流程，属于正常空态而非故障。',
            },
            {
              term: 'unauthorized（无接口权限）',
              desc: '不同岗位的教职工（专任教师、辅导员、教务秘书）在学校教务系统内的角色授权不同；若某子模块返回无权限，页面会给出清晰的权限边界说明。',
            },
            {
              term: 'expired（门户会话过期）',
              desc: '融合门户 Cookie 失效被重定向至登录页时触发，重新执行一次工号登录即可自动恢复全部模块。',
            },
            {
              term: '离线快照回退',
              desc: '在校园网波动或教务夜间维护时段，已同步过的授课课表、教学任务与监考安排会自动从本地缓存快照秒开并标注上次同步时间。',
            },
          ]}
        />

        <h3>核心源码路径索引</h3>
        <ul>
          <li>
            前端业务边界与 18 个专属视图：<code>apps/client/src/features/teacher/views/</code>、
            <code>apps/client/src/features/teacher/composables/</code>、
            <code>apps/client/src/features/teacher/api/teacherApi.ts</code>
          </li>
          <li>
            教师首页分类与角色门禁配置：<code>apps/client/src/config/teacher_feature_catalog.ts</code>、
            <code>apps/client/src/config/role_capabilities.js</code>、
            <code>apps/client/src/app/viewRegistry.ts</code>
          </li>
          <li>
            Rust 只读白名单与业务解析层：
            <code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/readonly.rs</code>、
            <code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/class_schedule.rs</code>、
            <code>apps/client/src-tauri/crates/mini-hbut-core/src/application/teacher.rs</code>、
            <code>apps/client/src-tauri/src/transport/tauri/teacher.rs</code>
          </li>
        </ul>

        <DocCardGrid cols={2}>
          <DocCard title="快速开始" href="/docs/quick-start">
            查看五平台安装方式、首次工号/学号登录与主界面快速上手流程。
          </DocCard>
          <DocCard title="教务服务指南（学生端）" href="/docs/academic">
            对照查看学生视角下的成绩、给分记录、选课、学评教与学业进度功能。
          </DocCard>
        </DocCardGrid>
      </DocSection>
    </>
  );
}
