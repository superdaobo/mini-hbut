import Link from 'next/link';
import { DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';
import { PRODUCT_FACTS } from '@/content/docsFacts';

type DocMapItem = readonly [viewFile: string, route: string, summary: string];
type PathIndexItem = readonly [repoPath: string, role: string];

const startAndUserDocs: readonly DocMapItem[] = [
  ['Overview.tsx', '/docs', '文档中心总览：四大阅读动线、29 张子页卡片导航与最新里程碑摘要。'],
  ['QuickStart.tsx', '/docs/quick-start', '快速开始：五端安装（App Store / TestFlight 首选）、9/10 位学号与教师登录。'],
  ['UserGuide.tsx', '/docs/user-guide', '用户手册：经典/液态玻璃双主题、简约/此刻/单手三布局、时间画布与 AI 导课。'],
  ['AcademicServices.tsx', '/docs/academic', '教务服务：成绩 GPA、双模给分记录、空教室时段规划、选课、评教、学籍与迎新。'],
  ['TeacherGuide.tsx', '/docs/teacher-guide', '教师端指南：工号登录、readonly.rs 只读白名单、课表三档网格与 18 个教师视图。'],
  ['CampusLife.tsx', '/docs/campus-life', '校园生活：双计费电费、双轨图书馆预约、双地图导览、小塔出行与校园网原生认证。'],
  ['CommunityNotifications.tsx', '/docs/community-notifications', '社区与通知：顶部公告中心、WorkManager/BGTask 后台巡检与毛玻璃桌面小组件。'],
  ['Extensions.tsx', '/docs/extensions', '扩展模块：学习通 6 Tab 课程中心、湖工游乐场 12 款签名模块与应用中心。'],
  ['SettingsData.tsx', '/docs/settings-data', '设置与数据：中英日三语、主备后端测速、加密云同步、内存加密备份与授权审计。'],
  ['Troubleshooting.tsx', '/docs/troubleshooting', '故障排查：安装可见性、证书兼容探测、离线横幅、4399 桥接自愈与诊断脚本。'],
];

const developerAndOpenDocs: readonly DocMapItem[] = [
  ['DeveloperOverview.tsx', '/docs/developer', '开发者总览：Monorepo 边界（website-next 正式官网红线）、Pinia+Coordinators 与门禁。'],
  ['ApiDocs.tsx', '/docs/api', '应用中心与开放接口：GET /school/apps/catalog 白名单、桌面零 IPC 按学号隔离容器。'],
  ['IdentityOidc.tsx', '/docs/identity-oidc', 'Casdoor OIDC 接入：sso.hbut.site PKCE、预建号认领、免点深链与 login-v1 签名。'],
  ['LocalAgent.tsx', '/docs/local-agent', '本地 Agent 接入：固定 127.0.0.1:4399/local/*、64 位 LocalToken 与错误码契约。'],
  ['DataSharing.tsx', '/docs/data-sharing', '数据共享说明：四通道数据边界、OIDC 4 项最小化字段与客户端随时撤销机制。'],
  ['ArchitectureDataFlow.tsx', '/docs/architecture', '架构与数据流：OS Keyring / AndroidKeyStore、backend.groups 容灾与 SQLite WAL。'],
  ['PlatformTauri.tsx', '/docs/platform-tauri', '平台与 Tauri：五端编译裁剪矩阵、Rust 四层架构、Workspace 三子库与 339 项 ACL。'],
  ['ModuleSystem.tsx', '/docs/module-system', '模块系统：127.0.0.1:4398 跨源沙箱、Ed25519 验签防回放、无 Cookie 代理与 Game SDK。'],
  ['BuildRelease.tsx', '/docs/build-release', '构建发布：website-next 双渠道四工作流同步、五端打包补丁链与体积预算门禁。'],
  ['SecurityPrivacy.tsx', '/docs/security-privacy', '安全与隐私：凭据五阶段生命周期、ring / ed25519-dalek v3 与 SecretGuard 纵深。'],
];

const referenceAndLegacyDocs: readonly DocMapItem[] = [
  ['ReferenceIndex.tsx', '/docs/reference', '参考资料总索引：全站 30 篇文档映射表与受控仓库源码路径权威字典（本页）。'],
  ['TauriApi.tsx', '/docs/reference/tauri-api', 'Tauri API 手册：全平台 127.0.0.1:4399 Bridge 12 路由模块与 20 类原生命令速查。'],
  ['DevRules.tsx', '/docs/reference/dev-rules', '开发规范：Node.js 22 基线、新功能全链路接入清单、三语 i18n 与商店合规守则。'],
  ['Nonebot.tsx', '/docs/reference/nonebot', '机器人与外部集成：/local/* 只读接入 vs Bridge 调用区分及仓库内置 QQ 群通知链。'],
  ['Implementation.tsx', '/docs/reference/implementation-notes', '工程实现札记：电费合并、隔离窗口免点深链、AI 导课、离线预热与 1:1 真机演示原理。'],
  ['Guide.tsx', '/docs/guide', '安装指南（速查页）：五端安装包选型表与「快速开始」深度跳转。'],
  ['Configuration.tsx', '/docs/configuration', '配置说明（全字典）：remote_config.json 与 backend.groups 完整字段技术规范。'],
  ['FAQ.tsx', '/docs/faq', '常见问题 FAQ：涵盖商店直装、9 位学号、教师模式、离线横幅等七大类高频问答。'],
  ['Technical.tsx', '/docs/technical', '技术原理（速查页）：架构演进脉络摘要与模块化技术专页导览。'],
  ['More.tsx', '/docs/more', '更多资料：开源协作 PR 规范、Commit 约定、GPL-3.0 协议义务与致谢。'],
];

const controlledRepoPaths: readonly PathIndexItem[] = [
  ['website-next/src/content/docsFacts.ts', '官网文档中心单一事实字典（版本号、端口、域名、平台矩阵）。'],
  ['website-next/src/content/docsNav.ts', '全站 30 个文档路由侧栏树、上下篇翻页顺序与推荐阅读图谱。'],
  ['website-next/public/app-resources/dormitory/manifest.json', '线上原生客户端拉取全校宿舍树的静态资源清单权威源。'],
  ['website-next/scripts/check-website-budget.mjs', '官网首屏 Brotli 体积、子集字体大小与 edgeone.json 缓存头硬门禁。'],
  ['edgeone.json', 'EdgeOne Pages CDN 强缓存、HTML 协商缓存与 /releases/* 实时防缓存配置。'],
  ['apps/client/remote_config.json', '客户端远程配置模板（含 backend.groups 主备两域原子故障转移定义）。'],
  ['apps/client/src/app/viewRegistry.ts', '客户端全部 71 个视图加载项（含 70 个 Vue 异步业务视图与移动端裁剪宏）。'],
  ['apps/client/src/config/dashboard_modules.ts', '学生首页 28 个业务模块、四大分类与快捷入口静态元数据。'],
  ['apps/client/src/features/teacher/README.md', '教师门户 V2 严格只读边界与 18 个教师专属视图设计说明。'],
  ['apps/client/src-tauri/Cargo.toml', 'Rust Tauri v2 核心包与三维 Workspace 成员及五端 Cargo features 定义。'],
  ['apps/client/src-tauri/capabilities/main.json', '主窗口独占的 339 项细粒度权限与自定义命令 ACL 白名单。'],
  ['apps/client/src-tauri/crates/hbut-domain/Cargo.toml', '零宿主依赖的 GPA、学分与课表时间纯领域计算库。'],
  ['apps/client/src-tauri/crates/hbut-android-runtime/Cargo.toml', 'Android 原生 AndroidKeyStore 宿主启动前注册运行时桥。'],
  ['apps/client/src-tauri/plugins/tauri-plugin-hbut-background/Cargo.toml', '自研 WorkManager / BGTask 跨平台移动后台巡检插件。'],
  ['apps/client/src-tauri/src/transport/tauri/mod.rs', '20 个领域子模块组织的 210+ 个 #[tauri::command] 薄传输层入口。'],
  ['apps/client/src-tauri/src/http_server/routes/mod.rs', '全平台 127.0.0.1:4399 本地 HTTP Bridge 12 大路由模块汇总。'],
  ['apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/migrations.rs', 'SQLite WAL 连接与 v1~v7 schema_migrations 幂等结构演进。'],
  ['website/modules-src/_sdk/package.json', '湖工游乐场 12 款签名动态模块共享的 Mini-HBUT Game SDK v1。'],
  ['docs/architecture/casdoor-app-integration-guide.md', 'Casdoor 4.20 统一身份与应用中心全链路接入实战规范。'],
  ['scripts/guard_sensitive_uploads.mjs', 'Git 钩子与 CI 共用的敏感凭据与密钥防泄漏扫描守卫（SecretGuard）。'],
];

function RouteTable({ rows }: { rows: readonly DocMapItem[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th>视图组件</th>
          <th>站内路由</th>
          <th>职责范围摘要</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([file, route, summary]) => (
          <tr key={route}>
            <td>
              <code>{file}</code>
            </td>
            <td>
              <Link href={route}>
                <code>{route}</code>
              </Link>
            </td>
            <td>{summary}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ReferenceIndex() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="全站文档与受控源码权威索引"
        lead={`本页汇总 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）官网文档中心全部 30 篇专页的精确映射关系，并列出客户端、官网与基础设施中最核心的 20 个受控源码锚点，供查阅与自动化门禁双向核验。`}
      />

      <DocSection id="reference-subpages" title="1. 参考资料子册速览">
        <DocCardGrid>
          <DocCard title="Tauri API 与 HTTP Bridge 手册" href="/docs/reference/tauri-api">
            查阅 127.0.0.1:4399 全部 12 大路由模块、三层鉴权策略与 20 类原生命令。
          </DocCard>
          <DocCard title="开发规范与合规守则" href="/docs/reference/dev-rules">
            查阅 Node.js 22 环境、新增业务模块标准七步流、三语 i18n 与商店合规边界。
          </DocCard>
          <DocCard title="Nonebot 与自动化集成" href="/docs/reference/nonebot">
            对比 /local/* 只读 Agent 接入与 Bridge 内部接口，了解内置 QQ 群发版通知链。
          </DocCard>
          <DocCard title="核心机制工程实现札记" href="/docs/reference/implementation-notes">
            深潜双计费电费合并、Casdoor 隔离窗口、AI 导课、离线预热与 1:1 真机演示原理。
          </DocCard>
        </DocCardGrid>
      </DocSection>

      <DocSection id="start-and-user-index" title="2. 开始与用户文档路由表（10 篇）">
        <RouteTable rows={startAndUserDocs} />
      </DocSection>

      <DocSection id="developer-index" title="3. 开发者与开放平台文档路由表（10 篇）">
        <RouteTable rows={developerAndOpenDocs} />
      </DocSection>

      <DocSection id="reference-and-legacy-index" title="4. 参考资料与综合历史文档路由表（10 篇）">
        <RouteTable rows={referenceAndLegacyDocs} />
      </DocSection>

      <DocSection id="controlled-source-paths" title="5. 全仓核心受控源码路径字典">
        <table>
          <thead>
            <tr>
              <th>仓库相对路径</th>
              <th>核心工程职责</th>
            </tr>
          </thead>
          <tbody>
            {controlledRepoPaths.map(([repoPath, role]) => (
              <tr key={repoPath}>
                <td>
                  <code>{repoPath}</code>
                </td>
                <td>{role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>
    </>
  );
}
