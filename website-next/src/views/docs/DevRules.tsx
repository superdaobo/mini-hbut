import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { CLIENT_SCALE_FACTS, PORT_FACTS, PRODUCT_FACTS, TOOLCHAIN_FACTS } from '@/content/docsFacts';

const envRequirements: Array<{ term: string; desc: string }> = [
  {
    term: 'Node.js 与包管理',
    desc: `${TOOLCHAIN_FACTS.nodeRequirement}，统一使用 npm ci 按锁文件可重现安装依赖（切勿混用 yarn / pnpm 破坏锁文件一致性）。`,
  },
  {
    term: 'Rust 与 Tauri 工具链',
    desc: `${TOOLCHAIN_FACTS.rustToolchain} + Tauri CLI v${TOOLCHAIN_FACTS.tauriVersion}；Cargo.toml 已全局启用 clippy::unwrap_used 与 expect_used 警告门禁。`,
  },
  {
    term: '移动端原生编译环境',
    desc: 'Android 构建需配置 Android SDK 与 NDK；iOS 构建需 macOS + Xcode 16+（支持 Apple App Store / TestFlight 归档与未签名 IPA 导出）。',
  },
  {
    term: '官网与真机联调端口',
    desc: `客户端默认 Vite 端口 ${PORT_FACTS.clientViteDev}（${PORT_FACTS.clientViteEnvVar}），正式官网 website-next 默认端口 ${PORT_FACTS.websiteNextDev}，双端实时联调演示端口 ${PORT_FACTS.liveDemoViteDev}。`,
  },
];

const addFeatureSteps: string[] = [
  '1. 实现 Rust 四层后端模块：在 apps/client/src-tauri/src/ 下按 http_client/（解析）→ modules/（领域逻辑）→ application/（离线缓存回退编排）→ transport/tauri/ & http_server/routes/（薄入口）分层编写，严禁使用裸 unwrap()，统一返回结构化可读错误。若涉及教师端能力，必须通过 http_client/academic/teacher/readonly.rs 只读白名单放行。',
  '2. 自动同步 Tauri 权限白名单：在仓库根目录运行 node apps/client/scripts/sync_tauri_command_grants.mjs，将新增 #[tauri::command] 自动登记进 apps/client/src-tauri/capabilities/main.json。',
  '3. 编写解耦前端视图并严守体积红线：在 apps/client/src/features/ 或 src/components/ 下开发组件，复用 src/components/templates/（TPageHeader / TEmptyState），同时适配深色模式与「液态玻璃（Liquid Glass）」主题材质；单文件严禁超过 1000 行（由 check_god_files.mjs 强校验）。',
  '4. 注册异步路由与角色目录：在 apps/client/src/app/viewRegistry.ts 添加异步分包导入，按角色在 src/config/dashboard_modules.ts（学生首页）或 src/config/teacher_feature_catalog.ts（教师只读工作台）挂载入口。',
  `5. 补齐三语响应式国际化：在 apps/client/src/utils/i18n/messages/ 同步补齐「${CLIENT_SCALE_FACTS.supportedLanguages.join(' / ')}」词条，组件内一律经 useLocale() 解构响应式 t() 取词，禁止硬编码中文文案。`,
  '6. 维护演示账号离线夹具与零 CJK 日志：在 apps/client/src/utils/test_account_fixtures.js（严格限定于 isTestAccountSession() 分支内）补充离线演示数据，保障官网首屏 /app-demo 无外部网络依赖即可交互；确保 console.* 不打印中文或任何敏感凭据。',
  '7. 通过全套单元与门禁测试：补充 Vitest / Cargo 测试用例，确保类型检查、权限同步、前端安全扫描与 SecretGuard 全部零警告通过。',
];

const verifyCommands = `# 在仓库根目录下运行核心开发门禁组合：
node apps/client/scripts/check_god_files.mjs
node apps/client/scripts/check_tauri_command_grants.mjs
node apps/client/scripts/check-frontend-safety.mjs
node scripts/guard_sensitive_uploads.mjs

# 若修改了正式官网 website-next/，额外运行：
npm --prefix website-next run typecheck
npm --prefix website-next run test:budget`;

export default function DevRules() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="开发规范与商店合规守则"
        lead={`本页沉淀 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）日常研发协作的硬性工程准则：从 Node.js ${TOOLCHAIN_FACTS.nodeMajor} 环境基线、新增业务模块标准七步流、三语 i18n 与液态玻璃适配，到 Apple App Store 审核合规门禁。`}
      />

      <DocSection id="environment-baseline" title="1. 开发环境与端口基线">
        <DefinitionList items={envRequirements} />
      </DocSection>

      <DocSection id="new-feature-workflow" title="2. 新增业务功能全链路标准七步流">
        <Steps items={addFeatureSteps} />
      </DocSection>

      <DocSection id="app-store-compliance" title="3. iOS App Store 正式上架与合规门禁准则">
        <p>
          Mini-HBUT 已正式上架 <strong>Apple App Store（App ID：{PRODUCT_FACTS.appStoreId}）</strong> 与官方{' '}
          <strong>TestFlight</strong>（GitHub Release 仅同步保留未签名 <code>.ipa</code> 供有特殊自签需求的用户备选）。在编写涉及外链、动态模块或第三方平台集成的功能时，必须遵守{' '}
          <code>apps/client/src/config/app_store_policy.ts</code> 的商店合规机制：
        </p>
        <ul>
          <li>
            <strong>编译期合规开关（<code>VITE_APP_STORE_BUILD=1</code>）</strong>：App Store 与 TestFlight 打包流水线自动注入该环境变量。在未登录访客态与商店审核演示账号（<code>{PRODUCT_FACTS.demoReviewerAccount}</code>）下，客户端前置隐藏「推荐应用 / 应用中心」「湖工游乐场」「学习通」「一码通」及写操作入口，杜绝出现需特定内网或外部账号的审核死胡同。
          </li>
          <li>
            <strong>真实师生登录后无感恢复</strong>：一旦用户通过融合门户完成本人真实湖工大学号或工号验证登录，权限守卫即按学生/教师角色自动恢复对应全量业务模块。
          </li>
          <li>
            <strong>官方声明边界</strong>：所有涉及隐私与关于的说明页均须清晰保留「开源非官方师生工具」免责声明，不得冒用学校官方行政名义。
          </li>
        </ul>
      </DocSection>

      <DocSection id="pre-pr-checklist" title="4. 提交 PR 前本地门禁速查命令">
        <CodeBlock code={verifyCommands} lang="bash" />
        <Callout tone="warn" title="严禁触碰只读遗产目录">
          再次提醒：开发官网或更新文档必须且只能在 <code>website-next/</code> 中进行，严禁修改旧 <code>website/</code> 目录（除非你正在专门开发{' '}
          <code>website/modules-src/</code> 下的签名小游戏模块）。
        </Callout>
      </DocSection>

      <DocSection id="source-evidence" title="5. 规范与门禁脚本索引">
        <ul>
          <li>
            <strong>商店合规与演示夹具</strong>：<code>apps/client/src/config/app_store_policy.ts</code>、<code>apps/client/src/utils/test_account_fixtures.js</code>。
          </li>
          <li>
            <strong>国际化与外观配置</strong>：<code>apps/client/src/utils/app_i18n.ts</code>、<code>apps/client/src/utils/i18n/messages/</code>、<code>apps/client/src/config/ui_settings.ts</code>。
          </li>
          <li>
            <strong>自动化门禁脚本</strong>：<code>apps/client/scripts/check_god_files.mjs</code>、<code>apps/client/scripts/sync_tauri_command_grants.mjs</code>、<code>apps/client/scripts/check-frontend-safety.mjs</code>、<code>scripts/guard_sensitive_uploads.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="开发者架构总览" href="/docs/developer">
          回顾全仓 Monorepo 目录拓扑与前端 Pinia + Coordinators 分层。
        </DocCard>
        <DocCard title="更多资料与开源协作协议" href="/docs/more">
          查看 Issue / PR 提交规范、Commit Message 约定与 GPL-3.0 开源义务。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
