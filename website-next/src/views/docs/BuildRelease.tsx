import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const websiteNextCommands = `cd website-next
npm ci

# 本地开发预览（http://localhost:${PORT_FACTS.websiteNextDev}，自动检查 public/app-demo 占位）
npm run dev

# 双端实时热更新联调（同时拉起客户端 :${PORT_FACTS.liveDemoViteDev} HMR，首屏 3D 真机实时响应 Vue 改动）
npm run dev:live

# 文档契约校验、预算单测与完整生产静态构建（文档门禁 → 重编 /app-demo → 资源瘦身 → Next 静态导出 → 预算门禁）
npm run verify:docs
npm run test:docs
npm run test:budget
npm run build

# GitHub Pages 子路径（/mini-hbut）静态导出验证
GITHUB_PAGES=true npm run build:only`;

const fourWorkflows: Array<{ term: string; desc: string }> = [
  {
    term: '.github/workflows/sync-website.yml',
    desc: '日常合并 main 分支且触及 website-next/、apps/client/ 演示相关代码或静态资源时自动触发，重编 /app-demo 并双推 EdgeOne 与 GitHub Pages。',
  },
  {
    term: '.github/workflows/release.yml（deploy-website）',
    desc: '正式 Tag 发版流水线：五端客户端构建归档完成后，生成最新 releases/ 清单并同步刷新线上官网下载区与版本号。',
  },
  {
    term: '.github/workflows/dev-build.yml（deploy-dev-release）',
    desc: '开发预览通道构建：更新 dev-latest 清单而不篡改主站默认 stable active 指向（注：保留精确 job 名 deploy-dev-release 供工作流契约测试校验）。',
  },
  {
    term: '.github/workflows/website-modules.yml',
    desc: '动态模块与小游戏专项流水线：编译签名 website/modules-src/ 下已启用模块产物，合并保留线上已有官网壳层与客户端静态资源后原子发布。',
  },
];

const clientBuildPipelines: Array<{ term: string; desc: string }> = [
  {
    term: '桌面三端打包（Windows / macOS / Linux）',
    desc: '执行 tauri build（前置触发 prepare_dist.mjs 清理与 check_dist_boundary.mjs 产物白名单门禁），产出 Windows NSIS .exe + WiX .msi、macOS Universal .dmg 及 Linux 便携式 .AppImage。',
  },
  {
    term: 'Android 原生构建与补丁链',
    desc: '基于 Tauri v2 Mobile（tauri android build，启用 mobile-slim, bridge 与 VITE_EXCLUDE_HIDDEN_VIEWS=1），配合 apps/client/scripts/patch_android_native.py、apps/client/scripts/patch_android_background.py 与 apps/client/scripts/patch_android_widget.py 自动注入自适应图标、全面屏安全区、WorkManager 后台任务与原生毛玻璃桌面小组件。',
  },
  {
    term: 'iOS App Store 正式版 / TestFlight 与 IPA 流水线',
    desc: '由 release.yml 并行联动 .github/workflows/ios-testflight.yml 与 .github/workflows/ios-appstore-release.yml 驱动：商店与公测构建自动注入 VITE_APP_STORE_BUILD=1 合规宏并经 patch_ios_*.mjs 校准深链、本地回环网络权限与无 Alpha 通道图标，自动上传 TestFlight 并格式化更新说明提交 App Store Connect 正式版审核。',
  },
  {
    term: '四处版本号强一致门禁与 QQ 群通知',
    desc: '发版前由 node scripts/verify_release_config.mjs 强制断言 package.json、Cargo.toml、tauri.conf.json 与发布标签版本四处完全一致；发布就绪后可通过 QQ 群机器人工作流自动推送发包摘要。',
  },
];

const websiteBudgetRules: string[] = [
  '双渠道并发锁与防覆盖红线：全部 4 条官网部署工作流共享同一 concurrency 锁（website-pages-deploy），且向 EdgeOne（website-pages 分支）推送时必须完整保留 app-resources/（线上原生客户端拉取宿舍清单）、releases/ 与 modules/。',
  'EdgeOne 25 MB 单文件上限与多源回退：部署至 website-pages 时自动剔除超过 25 MB 的巨型安装包，官网下载组件与客户端自动更新器会自动回退至 GitHub Release 及多个国内高速加速镜像。',
  '自动化首屏预算硬门禁（check-website-budget.mjs）：强制校验首屏总传输体积 <= 750 KB（Brotli）、单子集字体 <= 60 KB、首屏禁止打入重型非首屏依赖，并验证 edgeone.json 强缓存与 /releases/* 协商缓存规则顺序。',
];

export default function BuildRelease() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="构建发布与双渠道部署流水线"
        lead={`本页完整记录 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）五平台客户端打包、iOS TestFlight / App Store 合规发版，以及正式官网（website-next/）四工作流并发双部署至 EdgeOne 与 GitHub Pages 的自动化工程体系。`}
      />

      <DocSection id="website-next-pipeline" title="1. 正式官网（website-next）本地联调与静态导出">
        <p>
          线上正式官网（<code>{ENDPOINT_FACTS.officialSite}</code> 与备份镜像 <code>{ENDPOINT_FACTS.githubPagesSite}</code>）由{' '}
          <code>website-next/</code>（Next.js 15 静态导出 <code>distDir: &apos;dist&apos;</code>）驱动，首屏真机 1:1 嵌入真实{' '}
          <code>apps/client</code> Vue 3 编译产物（<code>/app-demo/index.html</code>）：
        </p>
        <CodeBlock code={websiteNextCommands} lang="bash" />
      </DocSection>

      <DocSection id="four-workflows" title="2. 四大官网部署工作流同步契约">
        <Callout tone="warn" title="四流同步维护红线">
          凡修改官网构建参数、静态资源目录结构或部署步骤，<strong>必须同步更新以下全部 4 个 GitHub Actions 工作流</strong>，防止不同触发源在后续运行中互相覆盖回退线上产物。
        </Callout>
        <DefinitionList items={fourWorkflows} />
        <h3 id="edgeone-and-budget">CDN 资产保留、大文件分流与体积预算门禁</h3>
        <ul>
          {websiteBudgetRules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </DocSection>

      <DocSection id="client-five-platform-release" title="3. 五端客户端编译、原生补丁链与商店发版">
        <DefinitionList items={clientBuildPipelines} />
      </DocSection>

      <DocSection id="pre-release-gates" title="4. 发版前全链路验证命令清单">
        <ul>
          <li>
            <strong>版本号与发版配置一致性核验</strong>：<code>node scripts/verify_release_config.mjs</code>、<code>node scripts/check_dependency_alignment.mjs</code>。
          </li>
          <li>
            <strong>客户端测试、类型与安全边界检查</strong>：在 <code>apps/client</code> 执行 <code>npm test</code>，在仓库根执行{' '}
            <code>node apps/client/scripts/check_tauri_command_grants.mjs</code>、<code>node apps/client/scripts/check_dist_boundary.mjs</code>、<code>node apps/client/scripts/check_god_files.mjs</code>。
          </li>
          <li>
            <strong>官网文档契约、静态预算与缓存单测</strong>：在 <code>website-next</code> 执行 <code>npm run typecheck</code>、<code>npm run verify:docs</code>、<code>npm run test:docs</code>、<code>npm run test:budget</code> 与 <code>npm run build</code>。
          </li>
          <li>
            <strong>敏感信息与 Rust 安全漏洞审计</strong>：<code>node scripts/guard_sensitive_uploads.mjs</code>、<code>node scripts/verify_rustsec_acceptances.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocSection id="source-evidence" title="5. 受控工作流与构建脚本索引">
        <ul>
          <li>
            <strong>四大官网与模块部署工作流</strong>：<code>.github/workflows/sync-website.yml</code>、<code>.github/workflows/release.yml</code>、<code>.github/workflows/dev-build.yml</code>、<code>.github/workflows/website-modules.yml</code>。
          </li>
          <li>
            <strong>iOS 正式提审、公测、发版就绪与群通知工作流</strong>：<code>.github/workflows/ios-appstore-release.yml</code>、<code>.github/workflows/ios-testflight.yml</code>、<code>.github/workflows/release-readiness.yml</code>、<code>.github/workflows/qq-dev-installer.yml</code>。
          </li>
          <li>
            <strong>官网文档契约、同步压缩与预算门禁脚本</strong>：<code>website-next/scripts/check-docs-contracts.mjs</code>、<code>website-next/scripts/check-docs-contracts.test.mjs</code>、<code>website-next/scripts/sync-app-demo.mjs</code>、<code>website-next/scripts/optimize-static-assets.mjs</code>、<code>website-next/scripts/check-website-budget.mjs</code>、<code>website-next/scripts/check-website-budget.test.mjs</code>。
          </li>
          <li>
            <strong>客户端移动端原生补丁与发版清单脚本</strong>：<code>apps/client/scripts/patch_android_widget.py</code>、<code>apps/client/scripts/patch_ios_deep_link_scheme.mjs</code>、<code>scripts/build_release_manifests.mjs</code>、<code>scripts/verify_release_config.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="平台与 Tauri v2 内核" href="/docs/platform-tauri">
          对照查看五端 Cargo features 裁剪组合与系统依赖细节。
        </DocCard>
        <DocCard title="开发规范参考" href="/docs/reference/dev-rules">
          查阅日常提交、分支协作、i18n 三语覆盖与代码审查标准。
        </DocCard>
        <DocCard title="安全与隐私架构" href="/docs/security-privacy">
          了解 SecretGuard、CSP 强收敛与生产构建防泄漏机制。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
