import { DefinitionList, DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';
import {
  CLIENT_SCALE_FACTS,
  PORT_FACTS,
  PRODUCT_FACTS,
  TOOLCHAIN_FACTS,
} from '@/content/docsFacts';

type OverviewCard = { title: string; path: string; desc: string };

/** 用户阅读路径（与侧栏「开始 / 用户文档」全部 9 个子路由严格对齐） */
const userDocs: OverviewCard[] = [
  {
    title: '快速开始',
    desc: '五端下载安装（含 App Store / TestFlight）、9/10 位学号与教师工号登录、四大主 Tab 快速上手。',
    path: '/docs/quick-start',
  },
  {
    title: '用户手册',
    desc: '液态玻璃双主题、简约/此刻/单手三套首页布局、本地课表直答搜索、时间画布与 AI 课表导入。',
    path: '/docs/user-guide',
  },
  {
    title: '教务服务',
    desc: '成绩与 GPA、教师/科目双模给分记录、选课、空教室时段规划、考试、排名、评教、学籍与校邮。',
    path: '/docs/academic',
  },
  {
    title: '教师端指南',
    desc: '教职工工号登录、100% 只读白名单边界、课表主 Tab 三档内嵌网格与 18 项教师专属工作台。',
    path: '/docs/teacher-guide',
  },
  {
    title: '校园生活',
    desc: '照明/空调双计费电费、双轨图书馆预约、照片地图与腾讯校园导览、小塔出行、校园网认证与 AI 助手。',
    path: '/docs/campus-life',
  },
  {
    title: '社区与通知',
    desc: '顶部公告中心、后台静默检查（成绩/课表/考试/电费）、通知去重与 Android/iOS 毛玻璃桌面小组件。',
    path: '/docs/community-notifications',
  },
  {
    title: '扩展模块',
    desc: '学习通课程中心与签到助手、湖工游乐场 V2（12 款签名游戏与五子棋联机）及第三方应用中心。',
    path: '/docs/extensions',
  },
  {
    title: '设置与数据',
    desc: '中/英/日三语切换、主备后端容灾测速、端到端加密云同步、导出中心、隐私备份与授权记录管理。',
    path: '/docs/settings-data',
  },
  {
    title: '故障排查',
    desc: '安装拦截、验证码与会话恢复、全链路离线横幅、后台保活、本地桥接自愈与开发者诊断脚本。',
    path: '/docs/troubleshooting',
  },
];

/** 开发者阅读路径（与侧栏「开发者文档」全部 10 个子路由严格对齐） */
const developerDocs: OverviewCard[] = [
  {
    title: '开发者总览',
    desc: '多工程仓库边界（apps/client、website-next）、前端 Pinia + Coordinators 分层与 God-file 门禁。',
    path: '/docs/developer',
  },
  {
    title: '应用中心与开放接口',
    desc: '公开应用目录契约、桌面零 IPC 按学号隔离受控子窗口、应用审核上架生命周期（原 V1 接口已退役）。',
    path: '/docs/api',
  },
  {
    title: 'Casdoor OIDC 接入',
    desc: '基于 sso.hbut.site 的标准 PKCE 统一学生认证、受控 UA 免点深链与端内 Ed25519 签名批准闭环。',
    path: '/docs/identity-oidc',
  },
  {
    title: '本地 Agent 接入指南',
    desc: `通过固定回环地址 ${PORT_FACTS.httpBridgeOrigin}/local/* 与 LocalToken 安全读取本机只读学业快照。`,
    path: '/docs/local-agent',
  },
  {
    title: '数据共享说明',
    desc: '教务密码本机 Keyring 隔离、OIDC 最小化属性映射、云端加密快照边界与随时撤销授权机制。',
    path: '/docs/data-sharing',
  },
  {
    title: '架构与数据流',
    desc: '请求编排、OS Keyring / AndroidKeyStore 凭据流、主备两域原子容灾、SQLite 迁移与离线预热链路。',
    path: '/docs/architecture',
  },
  {
    title: '平台与 Tauri',
    desc: 'Tauri v2 全五端原生底座、Rust 四层架构与 Workspace 三成员、编译裁剪与 210+ 命令级 ACL。',
    path: '/docs/platform-tauri',
  },
  {
    title: '模块系统',
    desc: `独立端口 ${PORT_FACTS.moduleContentOrigin} 跨源沙箱、Ed25519 清单验签、防回放与 Mini-HBUT Game SDK v1。`,
    path: '/docs/module-system',
  },
  {
    title: '构建发布',
    desc: '五端自动化发版、TestFlight 合规构建、website-next 四工作流并发双部署与首屏体积预算门禁。',
    path: '/docs/build-release',
  },
  {
    title: '安全与隐私',
    desc: '系统级密钥环保护、双端口跨源隔离、受控子窗口清理、.githooks 与 CI SecretGuard 防泄漏纵深。',
    path: '/docs/security-privacy',
  },
];

/** 参考资料（与侧栏「参考资料」全部 5 个子路由严格对齐） */
const referenceDocs: OverviewCard[] = [
  {
    title: '参考资料',
    desc: '全站 30 篇文档双向导航矩阵与受控仓库源码路径权威索引。',
    path: '/docs/reference',
  },
  {
    title: 'Tauri API',
    desc: `全平台 ${PORT_FACTS.httpBridgeOrigin} 本地 HTTP Bridge 12 大路由模块与 210+ Tauri 命令速查。`,
    path: '/docs/reference/tauri-api',
  },
  {
    title: '开发规范',
    desc: `Node.js ${TOOLCHAIN_FACTS.nodeMajor} 环境基线、新增功能全链路规范、权限自动同步与 i18n 三语门禁。`,
    path: '/docs/reference/dev-rules',
  },
  {
    title: 'Nonebot 集成',
    desc: '外部机器人接入本地只读 Agent 接口规范与仓库内置 QQ 群发版通知自动化说明。',
    path: '/docs/reference/nonebot',
  },
  {
    title: '实现札记',
    desc: '双计费电费合并、Casdoor 隔离窗口、时间画布 AI 导课、离线预热与官网 1:1 真机演示工程细节。',
    path: '/docs/reference/implementation-notes',
  },
];

/** 历史与综合速查文档（与侧栏「历史文档」全部 5 个子路由严格对齐） */
const legacyDocs: OverviewCard[] = [
  {
    title: '安装指南',
    desc: '五平台下载渠道与系统权限速查摘要（完整首次上手路径请见「快速开始」）。',
    path: '/docs/guide',
  },
  {
    title: '配置说明',
    desc: '应用内设置项、remote_config.json（含 backend.groups 容灾）完整字段字典与缓存策略参考。',
    path: '/docs/configuration',
  },
  {
    title: '常见问题 FAQ',
    desc: '涵盖 App Store 安装、9 位学号、教师登录、离线模式、电费与权限等七大类高频问答。',
    path: '/docs/faq',
  },
  {
    title: '技术原理',
    desc: '客户端架构演进脉络速览与新版模块化技术专页导引。',
    path: '/docs/technical',
  },
  {
    title: '更多资料',
    desc: '二次开发贡献流程、Commit 规范、GPL-3.0 开源许可证义务与致谢清单。',
    path: '/docs/more',
  },
];

const coreFeatures: string[] = [
  '师生双角色支持：本科生（10 位学号）、研究生（9 位学号）与教职工（工号只读工作台）一套客户端全覆盖',
  '时间画布课表：融合教务排课、个人日程（Event）、期末考试红卡叠加、AI 截图导课及教师三档网格切换',
  '教务与学业全景：成绩与 GPA、教师/科目双模给分记录、选课中心、空教室时段规划、绩点排名、评教与培养方案',
  '智慧校园生活：照明/空调双计费电费、双轨图书馆预约、照片地图与腾讯校园导览、小塔出行、ePortal/Srun 校园网认证',
  '开放生态与游乐场：Casdoor 统一身份认证、第三方应用中心受控窗口、AI 校园助手与 12 款签名湖工小游戏',
  '本地优先与静默守护：系统级 Keyring/Keystore 凭据隔离、全链路离线秒开、跨端加密云同步与毛玻璃桌面小组件',
];

const highlights: Array<{ term: string; desc: string }> = [
  {
    term: '五端统一 Tauri v2',
    desc: '桌面（Windows / macOS / Linux）与移动端（Android / iOS App Store & TestFlight）全面统一为 Tauri v2 + Rust 原生内核。',
  },
  {
    term: '本地直连零中转',
    desc: '教务、一码通与图书馆请求均由你的设备直接发往学校服务器，密码存入系统原生 Keyring / AndroidKeyStore，永不上云。',
  },
  {
    term: '全链路离线可用',
    desc: 'SQLite 多表按账号/学期隔离缓存，校园网波动或教务夜间维护时快速回退本地快照并标注同步时间。',
  },
  {
    term: '液态玻璃与三布局',
    desc: '支持可逆「经典 / 液态玻璃」双主题与「简约 / 此刻 / 单手」三种首页布局，兼顾美学质感与单手效率。',
  },
  {
    term: '统一身份与应用中心',
    desc: '对接 Casdoor OIDC 标准 PKCE 协议，桌面端提供零 IPC 权限且按学号哈希隔离存储的受控子窗口与免点深链授权。',
  },
  {
    term: 'GPL-3.0 完全开源',
    desc: '客户端、云同步 Worker、模块 SDK 与官网代码全部公开透明可审计，配备自动化体积预算与敏感信息门禁。',
  },
];

const latestCapabilities: Array<{ term: string; desc: string }> = [
  {
    term: '液态玻璃主题与三态首页',
    desc: '新增可逆 Liquid Glass 界面材质，首页提供「简约」「此刻（Glance）」「单手（Pocket）」三种独立布局，主题与布局互不干扰。',
  },
  {
    term: '本地课表直答与全局搜索',
    desc: '首页可直接本地回答「明早有课吗」等简单课表问题；全局搜索覆盖服务、课程、别名与拼音，桌面端支持 Ctrl/Cmd + K。',
  },
  {
    term: '空教室与学习时段规划',
    desc: '结合本周课程、个人日程与考试自动识别可用空档，按日期、教学周、连续节次与教学楼精准检索空教室。',
  },
  {
    term: '教师门户 V2 与三档课表',
    desc: '补齐授课、监考、考勤、工作量、工作流、教师一码通等 18 个严格只读视图，课表主 Tab 支持「我的 / 班级 / 教室」三档内嵌网格。',
  },
  {
    term: '应用中心与 Casdoor 统一登录',
    desc: '上线首页「推荐应用」与独立应用中心，桌面受控子窗口支持免手动点深链、B1 学号核验及「记住此应用」后台无感静默放行。',
  },
  {
    term: '湖工游乐场 V2 与模块页面权限',
    desc: '接通生产 Ed25519 模块验签链，汇聚 12 款湖工主题小游戏（含五子棋在线联机）、积分/湖工币与漂流瓶，支持页面级权限选择与撤销。',
  },
  {
    term: '课表时间画布与 AI 导课',
    desc: '支持任意起止分钟个人日程、期末考试红卡叠加时间轴、撞课「合并/并排」切换，以及多模态大模型截图 JSON 一键导入课表。',
  },
  {
    term: '双轨图书馆预约与学习通提速',
    desc: '提供原生静音仓/研讨室/座位预约与超星官方验证码页双入口；学习通课程中心升级为 6 Tab / 16 维图表，加载耗时缩短至约 2 秒。',
  },
  {
    term: '双地图导览与小塔出行',
    desc: '拆分为高清照片版「校园地图」与腾讯地图版「校园导览（含 POI 语音、校车与打卡明信片）」，并集成小塔共享电动车实时地图。',
  },
  {
    term: 'Android Keystore 与端侧加固',
    desc: 'Android 凭据升级为 Keystore 脱离 UI 线程持久化与原子会话恢复；抽出无宿主依赖的纯领域计算库 hbut-domain，数据库备份内存加密发布。',
  },
];

const versionInfo: Array<{ term: string; desc: string }> = [
  { term: '当前正式版本', desc: `${PRODUCT_FACTS.versionTag}（发布日期：${PRODUCT_FACTS.releaseDate}）` },
  {
    term: '核心技术栈',
    desc: `Vue ${TOOLCHAIN_FACTS.vueVersion} + Rust + Tauri v${TOOLCHAIN_FACTS.tauriVersion}（五端统一原生底座）+ Tailwind CSS v${TOOLCHAIN_FACTS.tailwindVersion} + SQLite`,
  },
  {
    term: '支持平台',
    desc: 'Windows (x64) / macOS (Universal) / Linux (AppImage) / Android (arm64) / iOS (App Store & TestFlight)',
  },
  {
    term: '多语言与规模',
    desc: `${CLIENT_SCALE_FACTS.supportedLanguages.join(' / ')} · 共注册 ${CLIENT_SCALE_FACTS.totalRegisteredViews} 个业务视图`,
  },
  {
    term: '本地服务端口',
    desc: `业务 HTTP Bridge 全平台默认监听 ${PORT_FACTS.httpBridgeOrigin}；动态模块跨源沙箱监听 ${PORT_FACTS.moduleContentOrigin}`,
  },
  { term: '开源协议', desc: PRODUCT_FACTS.license },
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
        lead={`欢迎来到 ${PRODUCT_FACTS.name} 官方文档中心（当前对齐正式版 ${PRODUCT_FACTS.versionTag}）。这里收录了从师生日常使用、第三方 Casdoor 应用接入到 Tauri v2 跨端内核实现的全部技术与产品说明。`}
      />

      <p>
        全站文档按读者视角划分为四条清晰动线：<strong>学生与教职工</strong>请从「快速开始」「用户手册」或「教师端指南」进入；<strong>校园应用接入方与二次开发者</strong>请查阅「开发者文档」；需要速查<strong>接口命令、工程规范或源码路径</strong>时可进入「参考资料」；综合配置字典与高频问答保留在「历史文档」板块。
      </p>

      <DocSection id="user-docs" title="用户文档">
        <p>面向本科生、研究生与教职工：覆盖五平台安装、登录、全部校园服务模块操作说明及异常自查指引。</p>
        <CardGroup items={userDocs} />
      </DocSection>

      <DocSection id="developer-docs" title="开发者与开放平台文档">
        <p>面向第三方校园应用接入方与仓库贡献者：涵盖应用中心目录、Casdoor OIDC 统一登录、本机 Agent 接口、前后端分层架构、模块沙箱与双渠道发布流水线。</p>
        <CardGroup items={developerDocs} />
      </DocSection>

      <DocSection id="reference-docs" title="参考资料">
        <p>用于快速检索全仓源码受控路径、本地 HTTP Bridge 路由全表、开发门禁规范、外部机器人集成与核心特性工程札记。</p>
        <CardGroup items={referenceDocs} />
      </DocSection>

      <DocSection id="legacy-docs" title="综合速查与历史文档">
        <p>保留早期固定路由兼容，提供全量配置文件字段字典（remote_config.json）、高频问答汇总（FAQ）、开源协议说明与模块化专页跳转入口。</p>
        <CardGroup items={legacyDocs} />
      </DocSection>

      <DocSection id="what-is-mini-hbut" title="Mini-HBUT 是什么">
        <p>
          {PRODUCT_FACTS.name} 是一款专为<strong>湖北工业大学全体师生</strong>打造的开源、免费、本地优先跨平台客户端，一套代码原生运行于 Windows、macOS、Linux、Android 与 iOS 五大平台。
        </p>
        <p>核心能力矩阵包括：</p>
        <ul>
          {coreFeatures.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </DocSection>

      <DocSection id="highlights" title="架构与体验亮点">
        <DefinitionList items={highlights} />
      </DocSection>

      <DocSection id="latest-capabilities" title={`最新能力里程碑（${PRODUCT_FACTS.versionTag}）`}>
        <DefinitionList items={latestCapabilities} />
      </DocSection>

      <DocSection id="version-info" title="当前版本与环境基线">
        <table>
          <tbody>
            {versionInfo.map((row) => (
              <tr key={row.term}>
                <th scope="row">{row.term}</th>
                <td>
                  {row.term === '当前正式版本' ? (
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
