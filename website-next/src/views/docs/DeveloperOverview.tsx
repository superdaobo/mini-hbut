import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { CLIENT_SCALE_FACTS, PORT_FACTS, PRODUCT_FACTS, TOOLCHAIN_FACTS } from '@/content/docsFacts';

const repoTree = `mini-hbut/
├── apps/client/                # 核心五端客户端（Vue 3.5 + Vite 6 + Tailwind v4 + Tauri v2）
│   ├── src/                    # 前端分层源码（stores / app/coordinators / features / components）
│   ├── src-tauri/              # Rust 四层内核与 Cargo Workspace（hbut-domain / android-runtime / plugin）
│   ├── scripts/                # 客户端构建、权限同步、原生补丁与单文件 <1000 行门禁脚本
│   └── remote_config.json      # 远程配置权威模板（含 backend.groups 两域容灾契约）
├── website-next/               # 正式线上官网与文档中心（Next.js 15 静态导出 + 3D WebGL + /app-demo 真机嵌入）
├── website/                    # 【只读历史目录】保留 website/modules-src/ 12 款小游戏源码及历史 CI 契约
├── cloudflare/worker/          # 跨设备加密云同步边缘网关（Cloudflare Workers）
├── docs/architecture/          # Casdoor OIDC、生命周期与跨端迁移架构设计档案
└── scripts/                    # 仓库根级发版校验、模块 Ed25519 签名打包与 SecretGuard 敏感扫描脚本`;

const frontendLayers: Array<{ term: string; desc: string }> = [
  {
    term: '启动与外壳层（main.ts / App.vue / AppViewHost.vue）',
    desc: 'apps/client/src/main.ts 在挂载首帧前同步注入主题 CSS 变量杜绝闪烁，首帧渲染后再延迟加载图标子集、Markdown 与后台调度；apps/client/src/app/AppViewHost.vue 与 apps/client/src/shell/ 承载四大主 Tab、返回栈与滚动位置恢复。',
  },
  {
    term: '状态存储层（Pinia 5 大 Store）',
    desc: '位于 apps/client/src/stores/：拆分为 auth.ts（身份与登录态）、grade.ts（成绩与统计）、navigation.ts（视图栈与 Tab）、lifecycle.ts（前后台切换与在线状态）、update.ts（版本升级），消除根组件巨型状态耦合。',
  },
  {
    term: '领域协调器层（Coordinators）',
    desc: '位于 apps/client/src/app/coordinators/：由 AuthCoordinator、SessionCoordinator、NavigationCoordinator、GradeCoordinator、NotificationCoordinator（含常驻监听应用中心学校登录请求）、IdentityCoordinator、RemoteConfigCoordinator、LifecycleCoordinator、UpdateCoordinator 编排跨 Store 副作用。',
  },
  {
    term: `异步视图注册表（viewRegistry.ts · ${CLIENT_SCALE_FACTS.totalRegisteredViews} 条目）`,
    desc: 'apps/client/src/app/viewRegistry.ts 统一通过 defineAsyncComponent 按需分包加载全部 70 个 Vue 业务视图（含 18 个教师只读视图），并在移动端打包期配合 VITE_EXCLUDE_HIDDEN_VIEWS=1 自动裁剪隐藏视图。',
  },
  {
    term: '设计系统与垂直特性层（templates / ui / features）',
    desc: `apps/client/src/components/templates/ 沉淀 TPageHeader、TEmptyState 等业务骨架；apps/client/src/components/ui/ 提供基于 ${TOOLCHAIN_FACTS.uiPrimitives} 与 Tailwind CSS v${TOOLCHAIN_FACTS.tailwindVersion} 的无头原子组件；复杂领域（teacher、campus-guide、appCenter、chaoxing、school_login 等）按垂直切片收拢于 apps/client/src/features/。`,
  },
];

const devQuickCommands = `# 1. 环境基线：${TOOLCHAIN_FACTS.nodeRequirement} + ${TOOLCHAIN_FACTS.rustToolchain}
# 2. 启动客户端桌面联调（Vite 默认端口 ${PORT_FACTS.clientViteDev}，本地 Bridge 端口 ${PORT_FACTS.httpBridgePort}）
cd apps/client
npm ci
npm run tauri dev

# 3. 启动正式官网与文档中心本地预览（默认端口 ${PORT_FACTS.websiteNextDev}）
cd website-next
npm ci
npm run dev       # 纯静态官网开发（配合已生成的 public/app-demo）
npm run dev:live  # 同时拉起客户端 :${PORT_FACTS.liveDemoViteDev} HMR 实现首屏真机实时热更新`;

const guardChecklist: Array<readonly [guard: string, script: string, rule: string]> = [
  [
    'God-file 单文件行数门禁',
    'node apps/client/scripts/check_god_files.mjs',
    '强制约束前后端源码单文件不超过 1000 行上限，新功能必须按 features / coordinators / 子模块正交拆分。',
  ],
  [
    'Tauri 命令权限自动同步',
    'node apps/client/scripts/sync_tauri_command_grants.mjs',
    '新增或重命名 #[tauri::command] 后必须同步更新 capabilities/main.json，CI 由 check_tauri_command_grants.mjs 阻断漏配。',
  ],
  [
    '前端安全与零 CJK 控制台',
    'node apps/client/scripts/check-frontend-safety.mjs',
    '拦截未受控外部请求、敏感字段日志输出及受保护文件中的 console.* 中文字符污染。',
  ],
  [
    '全仓敏感信息防泄漏',
    'node scripts/guard_sensitive_uploads.mjs',
    'Git pre-commit 钩子与 CI 双重扫描私钥、JWT、API Token 及真实凭据特征。',
  ],
];

export default function DeveloperOverview() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="开发者架构总览"
        lead={`欢迎参与 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）开源共建。本页为你建立全仓多工程目录全景、目录读写红线、前端 Pinia + Coordinators 分层架构以及核心工程质量门禁的第一性认知。`}
      />

      <DocSection id="monorepo-structure" title="1. 仓库多工程拓扑与目录边界红线">
        <CodeBlock code={repoTree} lang="text" />
        <Callout tone="warn" title="重要目录红线：正式官网位于 website-next/，严禁修改旧 website/ 目录">
          线上正式官网（EdgeOne 与 GitHub Pages）100% 构建并部署自 <code>website-next/</code>。仓库根下的旧{' '}
          <code>website/</code> 目录仅作为<strong>只读遗产与小游戏构建源（website/modules-src/）</strong>保留，历史发版契约测试仍直接断言其状态——开发官网页面或修订文档时切勿修改旧{' '}
          <code>website/</code> 目录。
        </Callout>
      </DocSection>

      <DocSection id="frontend-architecture" title="2. 客户端前端五层解耦架构">
        <p>
          客户端前端基于 <strong>Vue {TOOLCHAIN_FACTS.vueVersion} + Pinia {TOOLCHAIN_FACTS.piniaVersion} + Vite {TOOLCHAIN_FACTS.viteVersion} + Tailwind CSS v{TOOLCHAIN_FACTS.tailwindVersion}</strong> 构建（注：项目从未使用过 Vant 组件库），通过五层职责边界彻底告别早期巨型单组件模式：
        </p>
        <DefinitionList items={frontendLayers} />
      </DocSection>

      <DocSection id="local-dev-quickstart" title="3. 本地双工程开发启动速查">
        <CodeBlock code={devQuickCommands} lang="bash" />
        <p>
          提示：客户端 Vite 开发服务器默认固定使用端口 <code>{PORT_FACTS.clientViteDev}</code>（避开 Windows Hyper-V 动态保留端口段 1408–1507 冲突），如需自定义可通过环境变量{' '}
          <code>{PORT_FACTS.clientViteEnvVar}</code> 覆盖。
        </p>
      </DocSection>

      <DocSection id="quality-gates" title="4. 提交前必过的四大自动化门禁">
        <table>
          <thead>
            <tr>
              <th>门禁名称</th>
              <th>本地自检命令</th>
              <th>约束规则说明</th>
            </tr>
          </thead>
          <tbody>
            {guardChecklist.map(([guard, script, rule]) => (
              <tr key={guard}>
                <td>
                  <strong>{guard}</strong>
                </td>
                <td>
                  <code>{script}</code>
                </td>
                <td>{rule}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="source-evidence" title="5. 核心入口源码索引">
        <ul>
          <li>
            <strong>前端启动与视图宿主</strong>：<code>apps/client/src/main.ts</code>、<code>apps/client/src/App.vue</code>、<code>apps/client/src/app/AppViewHost.vue</code>、<code>apps/client/src/app/viewRegistry.ts</code>。
          </li>
          <li>
            <strong>状态与协调器目录</strong>：<code>apps/client/src/stores/</code>、<code>apps/client/src/app/coordinators/</code>。
          </li>
          <li>
            <strong>正式官网与预算脚本</strong>：<code>website-next/package.json</code>、<code>website-next/scripts/check-website-budget.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="架构与数据流" href="/docs/architecture">
          深入请求编排、OS Keyring 凭据流、backend.groups 容灾与 SQLite 离线表。
        </DocCard>
        <DocCard title="平台与 Tauri v2 内核" href="/docs/platform-tauri">
          查看 Rust 四层架构、Workspace 三大子库、五端编译裁剪与 330+ 权限白名单。
        </DocCard>
        <DocCard title="开发规范参考" href="/docs/reference/dev-rules">
          查阅新增业务模块全链路接入清单、三语 i18n 规范与 App Store 合规要求。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
