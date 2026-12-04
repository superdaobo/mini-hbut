import { DefinitionList, DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';
import { CURRENT_VERSION } from '@/content/home';

type OverviewCard = { title: string; path: string; desc?: string };

/** 用户阅读路径（与侧栏「开始 / 用户文档」一致） */
const userDocs: OverviewCard[] = [
  {
    title: '快速开始',
    desc: '下载与安装、首次登录、首页仪表盘、搜索、底部主 Tab 和常用入口。',
    path: '/docs/quick-start',
  },
  {
    title: '用户手册',
    desc: '普通用户阅读路径、全局导航、功能分类地图和通用状态说明。',
    path: '/docs/user-guide',
  },
  {
    title: '教务服务',
    desc: '成绩、课表、考试、排名、选课、空教室、校历、学业进度和培养方案。',
    path: '/docs/academic',
  },
  {
    title: '校园生活',
    desc: '校园码、电费、交易流水、图书馆、校园地图、资料分享和天气。',
    path: '/docs/campus-life',
  },
  {
    title: '社区与通知',
    desc: '论坛、通知中心、课程提醒、电费提醒、后台任务和 Widget 差异。',
    path: '/docs/community-notifications',
  },
  {
    title: '扩展模块',
    desc: '更多模块、模块宿主、超星签到、在线学习入口状态和小游戏模块。',
    path: '/docs/extensions',
  },
  {
    title: '设置与数据',
    desc: '设置中心、主题字体、缓存、云同步、导出和远程配置对用户体验的影响。',
    path: '/docs/settings-data',
  },
  {
    title: '故障排查',
    desc: '登录、安装、网络、后台通知、数据隐私、平台差异和反馈入口。',
    path: '/docs/troubleshooting',
  },
];

/** 开发者阅读路径（与侧栏「开发者文档」一致） */
const developerDocs: OverviewCard[] = [
  {
    title: '开发者总览',
    desc: '仓库结构、开发环境、阅读顺序和贡献入口。',
    path: '/docs/developer',
  },
  {
    title: 'API 文档',
    desc: '使用 mhbat_ API Key 管理开发者账户与 OIDC 接入应用的 HTTP 接口。',
    path: '/docs/api',
  },
  {
    title: 'OIDC 接入指南',
    desc: '第三方开发者统一接入：Discovery、PKCE、App Approval 授权流、Scope 与安全检查。',
    path: '/docs/identity-oidc',
  },
  {
    title: '本地 Agent 接入指南',
    desc: '同一台电脑上直连 App 的只读数据通道。',
    path: '/docs/local-agent',
  },
  {
    title: '数据共享说明',
    desc: '云端快照共享与本机直连两种数据通道的边界。',
    path: '/docs/data-sharing',
  },
  {
    title: '架构与数据流',
    desc: 'Vue 入口、视图分发、状态恢复、API/缓存/降级和数据库关系。',
    path: '/docs/architecture',
  },
  {
    title: '平台与 Tauri',
    desc: '平台桥接、Tauri commands、Rust modules、HTTP client 和能力矩阵。',
    path: '/docs/platform-tauri',
  },
  {
    title: '模块系统',
    desc: '模块中心、远程 catalog、manifest、iframe 宿主和模块构建链。',
    path: '/docs/module-system',
  },
  {
    title: '构建发布',
    desc: 'npm scripts、Tauri build、Capacitor sync、release manifest 和热更新。',
    path: '/docs/build-release',
  },
  {
    title: '安全与隐私',
    desc: 'Cookie、密码、token、SQLite、云同步、自定义 JS、调试桥和热更新边界。',
    path: '/docs/security-privacy',
  },
];

/** 参考资料（与侧栏「参考资料」一致） */
const referenceDocs: OverviewCard[] = [
  {
    title: '参考资料',
    desc: 'API、Tauri / HTTP Bridge、配置字段、文件索引、脚本索引和工程规范入口。',
    path: '/docs/reference',
  },
  {
    title: 'Tauri API',
    desc: '命令、桥接和 HTTP 调试入口。',
    path: '/docs/reference/tauri-api',
  },
  {
    title: '开发规范',
    desc: '工程约束、质量门禁和维护要求。',
    path: '/docs/reference/dev-rules',
  },
  {
    title: 'Nonebot 集成',
    desc: '外部集成参考。',
    path: '/docs/reference/nonebot',
  },
  {
    title: '实现札记',
    desc: '客户端核心架构、会话生命周期、后台任务与主要业务链路。',
    path: '/docs/reference/implementation-notes',
  },
];

/** 历史文档（与侧栏「历史文档」一致） */
const legacyDocs: OverviewCard[] = [
  {
    title: '安装指南',
    desc: '旧版安装说明。新版安装和首次使用路径见「快速开始」。',
    path: '/docs/guide',
  },
  {
    title: '配置说明',
    desc: '旧版配置说明。新版设置、缓存、导出和云同步见「设置与数据」。',
    path: '/docs/configuration',
  },
  {
    title: '旧版 FAQ',
    desc: '旧版问答中的历史说明。新版排错专题见「故障排查」。',
    path: '/docs/faq',
  },
  {
    title: '技术原理',
    desc: '历史技术原理。新版开发者阅读顺序见「开发者总览」。',
    path: '/docs/technical',
  },
  {
    title: '更多资料',
    desc: '历史外部链接和集成入口。',
    path: '/docs/more',
  },
];

const coreFeatures: string[] = [
  '成绩查询与 GPA 分析、绩点排名对比',
  '课表管理、考试安排自动提醒',
  '电费余额查询与低电量告警',
  '空教室查询、校园地图、图书馆搜索',
  'AI 学习助手、校园码生成、云同步',
  '后台静默检查、成绩/考试/电费推送通知',
];

const highlights: Array<{ term: string; desc: string }> = [
  { term: '跨平台', desc: '一套代码覆盖 Windows、macOS、Linux、Android、iOS 五大平台。' },
  { term: '离线可用', desc: '三层缓存策略保证断网也能查看已加载的数据。' },
  { term: '后台通知', desc: '成绩更新、考试提醒、电费告警自动推送到系统通知栏。' },
  { term: '云同步', desc: '一键同步设置和数据到云端，换设备后可快速恢复。' },
  { term: '隐私优先', desc: '所有数据本地存储，不收集任何个人信息。' },
  { term: '完全开源', desc: 'GPL v3 协议，代码公开透明。' },
];

const latestCapabilities: Array<{ term: string; desc: string }> = [
  {
    term: '智慧迎新',
    desc: '首页新增「智慧迎新」入口，只读展示迎新信息，无需登录也可浏览。',
  },
  {
    term: '界面动效焕新',
    desc: '统一 iOS 风格动效体系：视图切换、弹窗出入场全链路升级，并尊重系统「减弱动态效果」设置。',
  },
  {
    term: '成绩数据可靠性',
    desc: '双通道共用同一成绩服务，数据库原子写入与自动备份，失败时保留离线快照。',
  },
  {
    term: '安全加固',
    desc: '启用内容安全策略（CSP）、CodeQL 60 条告警全部收口，敏感数据存储与日志处理全面加固。',
  },
  {
    term: 'AI 学习助手',
    desc: '接入多家大模型（DeepSeek / Qwen / Gemini / GLM），支持流式回复与 LaTeX 公式渲染。',
  },
  {
    term: '后台静默检查',
    desc: '课表静默刷新 + 新成绩检测 + 考试提醒 + 电费监控，启动即执行一次全量检查。',
  },
  {
    term: '移动端后台任务',
    desc: 'Capacitor Background Fetch 支持进程被杀后周期联网检查，含开机自动拉起。',
  },
  {
    term: '云同步',
    desc: '基于 Cloudflare Workers + KV 的端到端加密云数据同步，支持设置与学业数据。',
  },
  {
    term: '资源共享',
    desc: '基于 WebDAV 的校园学习资源共享网络，支持文件上传/下载与在线预览。',
  },
  {
    term: '按需加载 CDN',
    desc: 'pdf.js / xgplayer / KaTeX 等大型库首次使用时自动下载并持久化缓存到 IndexedDB。',
  },
];

const versionInfo: Array<{ term: string; desc: string }> = [
  { term: '当前版本', desc: CURRENT_VERSION },
  { term: '技术栈', desc: 'Vue 3 + Tauri 2.x（桌面端）+ Capacitor 6.x（移动端）' },
  { term: '支持平台', desc: 'Windows / macOS / Linux / Android / iOS' },
  { term: '开源协议', desc: 'GPL v3' },
];

function CardGroup({ items }: { items: OverviewCard[] }) {
  return (
    <DocCardGrid>
      {items.map((card) => (
        <DocCard key={card.path} title={card.title} href={card.path}>
          {card.desc}
        </DocCard>
      ))}
    </DocCardGrid>
  );
}

export default function Overview() {
  return (
    <>
      <DocHeader
        section="开始"
        title="文档中心"
        lead="欢迎来到 Mini-HBUT 文档中心。这里包含从入门使用到技术深入的全部内容，帮助你快速上手并充分利用 Mini-HBUT 的所有功能。"
      />

      <p>
        文档按读者分为三条阅读路径：普通用户从「快速开始」和「用户手册」进入；需要源码实现时进入开发者文档；需要定位文件、脚本或 API
        时使用参考资料。旧版文档保留在「历史文档」中。
      </p>

      <DocSection id="user-docs" title="用户文档">
        <p>面向普通用户：安装、登录、各功能模块的使用方式，以及遇到问题时的排查入口。</p>
        <CardGroup items={userDocs} />
      </DocSection>

      <DocSection id="developer-docs" title="开发者文档">
        <p>面向开发者与第三方接入方：仓库结构、架构与数据流、跨端平台、模块系统、构建发布与安全边界。</p>
        <CardGroup items={developerDocs} />
      </DocSection>

      <DocSection id="reference-docs" title="参考资料">
        <p>需要定位源码、脚本、API 或历史说明时从这里跳转。</p>
        <CardGroup items={referenceDocs} />
      </DocSection>

      <DocSection id="legacy-docs" title="历史文档">
        <p>旧版文档的历史说明，新版对应内容见各条目中的指引。</p>
        <CardGroup items={legacyDocs} />
      </DocSection>

      <DocSection id="what-is-mini-hbut" title="Mini-HBUT 是什么">
        <p>
          Mini-HBUT 是一款专为湖北工业大学学生设计的<strong>跨平台校园助手</strong>，支持 Windows、macOS、Linux、Android 和
          iOS 全平台。
        </p>
        <p>核心功能包括：</p>
        <ul>
          {coreFeatures.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </DocSection>

      <DocSection id="highlights" title="亮点特性">
        <DefinitionList items={highlights} />
      </DocSection>

      <DocSection id="latest-capabilities" title={`最新能力（${CURRENT_VERSION}）`}>
        <DefinitionList items={latestCapabilities} />
      </DocSection>

      <DocSection id="version-info" title="版本信息">
        <table>
          <tbody>
            {versionInfo.map((row) => (
              <tr key={row.term}>
                <th scope="row">{row.term}</th>
                <td>
                  {row.term === '当前版本' ? (
                    <strong className="font-mono text-blue-600">{row.desc}</strong>
                  ) : (
                    row.desc
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>
    </>
  );
}
