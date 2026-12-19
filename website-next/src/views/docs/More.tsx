import Link from 'next/link';
import {
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PRODUCT_FACTS, TOOLCHAIN_FACTS } from '@/content/docsFacts';

const prSteps: string[] = [
  `Fork 并克隆官方仓库（${ENDPOINT_FACTS.githubRepo}），确认本地已安装 ${TOOLCHAIN_FACTS.nodeRequirement} 与 ${TOOLCHAIN_FACTS.rustToolchain}，并在仓库根目录运行 node scripts/install_githooks.mjs 启用 SecretGuard 提交前检查。`,
  '基于最新 main 分支切出语义化工作分支（如 feat/classroom-filter 或 docs/update-guide）；开发官网或文档时请严格在 website-next/ 目录内修改，切勿改动只读的旧 website/ 目录。',
  '遵循代码质量红线：单文件不超过 1000 行（check_god_files.mjs）、新增 Tauri 命令执行 sync_tauri_command_grants.mjs 同步权限、前端文案补齐中/英/日三语 i18n 词条、严禁打印任何敏感凭据或中文调试污染。',
  '在本地跑通单元与契约测试（apps/client 下 npm test、website-next 下 npm run typecheck && npm run test:budget），确认无误后向主仓库发起 Pull Request 并关联对应 Issue。',
];

const commitConvention = `# 遵循 Conventional Commits 规范：<type>(<scope>): <subject>
feat(schedule): 支持时间画布期末考试红卡同轴叠加
fix(auth): 修复研究生 9 位学号会话自愈边界判断
docs(website-next): 补充教师端只读白名单与三档课表说明
refactor(grade): 抽离纯领域 GPA 换算至 hbut-domain
chore(ci): 同步四大官网部署工作流并发锁`;

const licenseSummary: Array<{ term: string; desc: string }> = [
  {
    term: '自由使用、研究与二次修改',
    desc: '任何个人、校园社团或学术组织均可免费下载、使用、审计本仓库全部源代码，并根据自身学校需求进行定制修改。',
  },
  {
    term: '传染性开源义务（Copyleft）',
    desc: `本项目采用 ${PRODUCT_FACTS.license}（GNU General Public License v3.0 or later）授权：任何基于本项目代码修改、衍生或打包分发的软件，必须同样以 GPL-3.0 协议完整公开其源代码并保留原始版权声明。`,
  },
  {
    term: '严禁闭源商用包装',
    desc: '禁止将本开源项目去除署名、闭源打包后用于付费售卖、强制引流变现或冒充学校官方软件误导师生。',
  },
];

const openSourceCredits: readonly string[] = [
  'Tauri v2',
  'Rust & Tokio',
  'Vue 3 & Pinia',
  'Vite 6',
  'Tailwind CSS v4',
  'Reka UI',
  'Next.js 15 & React 19',
  'Three.js & R3F',
  'rusqlite (SQLite)',
  'reqwest & rustls',
  'Casdoor',
  'Cloudflare Workers',
];

export default function More() {
  return (
    <>
      <DocHeader
        section="综合速查与开源社区"
        title="开源贡献、GPL-3.0 协议与致谢"
        lead={`本页说明参与 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）开源社区协作的标准 Pull Request 流程、Commit 规范、${PRODUCT_FACTS.license} 许可证权利义务以及致谢名单。`}
      />

      <DocSection id="contributing-workflow" title="1. 参与开源贡献标准流程">
        <p>
          无论是反馈教务解析边界 Bug、改进无障碍与多语言翻译、开发新的湖工主题小游戏，还是优化 Rust 跨端内核，我们都热烈欢迎你的每一次贡献！具体技术开发细节请配合参阅{' '}
          <Link href="/docs/developer">开发者架构总览</Link> 与 <Link href="/docs/reference/dev-rules">开发规范守则</Link>。
        </p>
        <Steps items={prSteps} />

        <h3 id="commit-convention">Commit Message 提交规范</h3>
        <CodeBlock code={commitConvention} lang="text" />
      </DocSection>

      <DocSection id="gpl-license" title={`2. 开源许可证说明（${PRODUCT_FACTS.license}）`}>
        <DefinitionList items={licenseSummary} />
      </DocSection>

      <DocSection id="official-links" title="3. 官方仓库与核心文档入口">
        <DocCardGrid>
          <DocCard title="GitHub 官方开源仓库" href={ENDPOINT_FACTS.githubRepo}>
            查看完整源代码、提交 Issue 反馈、追踪 Pull Request 与获取历史版本构建产物。
          </DocCard>
          <DocCard title="最新版本下载与更新日志" href="/releases">
            浏览五平台正式版安装包下载源与历次版本演进说明。
          </DocCard>
          <DocCard title="开发规范与合规守则" href="/docs/reference/dev-rules">
            查阅环境配置、新增业务功能标准七步流与商店审核合规要求。
          </DocCard>
          <DocCard title="NoneBot 与本地 Agent 集成" href="/docs/reference/nonebot">
            了解外部机器人如何基于 127.0.0.1:4399/local/* 安全消费只读学业快照。
          </DocCard>
        </DocCardGrid>
      </DocSection>

      <DocSection id="credits" title="4. 开源生态致谢">
        <p>
          {PRODUCT_FACTS.name} 的构建与稳定运行站在众多卓越开源项目的肩膀之上（关于参与协助研发的 AI 伙伴名单，欢迎前往{' '}
          <Link href="/#about">官网首页「关于」板块</Link> 查看）：
        </p>
        <ul className="not-prose my-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
          {openSourceCredits.map((name) => (
            <li
              key={name}
              className="rounded-[12px] border border-black/[0.07] bg-white px-3.5 py-2.5 text-center font-mono text-[13.5px] font-medium text-ink-muted"
            >
              {name}
            </li>
          ))}
        </ul>
      </DocSection>
    </>
  );
}
