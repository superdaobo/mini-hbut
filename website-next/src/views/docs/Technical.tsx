import Link from 'next/link';
import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import {
  ENDPOINT_FACTS,
  PORT_FACTS,
  PRODUCT_FACTS,
  TOOLCHAIN_FACTS,
} from '@/content/docsFacts';

const modernTechStack: Array<{ term: string; desc: string }> = [
  {
    term: '跨端统一原生宿主',
    desc: `Tauri v${TOOLCHAIN_FACTS.tauriVersion}（Desktop + Mobile），一套 Rust 内核原生支撑 Windows、macOS、Linux、Android 与 iOS 五大平台（已全面告别旧式混合容器方案）。`,
  },
  {
    term: '客户端现代前端层',
    desc: `Vue ${TOOLCHAIN_FACTS.vueVersion} + Pinia ${TOOLCHAIN_FACTS.piniaVersion} + Coordinators 领域编排 + Vite ${TOOLCHAIN_FACTS.viteVersion}（默认端口 ${PORT_FACTS.clientViteDev}）+ Tailwind CSS v${TOOLCHAIN_FACTS.tailwindVersion} + ${TOOLCHAIN_FACTS.uiPrimitives}。`,
  },
  {
    term: 'Rust 四层内核与子库',
    desc: `transport/ & http_server/（${PORT_FACTS.httpBridgeOrigin}）→ application/ → modules/ & grade/ & school_verify/ → http_client/ & infrastructure/db/（${TOOLCHAIN_FACTS.sqliteCrate}），配属 hbut-domain、hbut-android-runtime 与 tauri-plugin-hbut-background。`,
  },
  {
    term: '安全隔离与开放生态',
    desc: `操作系统原生 Keyring / AndroidKeyStore 凭据持久化、${PORT_FACTS.moduleContentOrigin} 跨源模块沙箱（Ed25519 验签 + release_seq 防回放）、Casdoor 4.20（${ENDPOINT_FACTS.casdoorIssuer}）统一身份与桌面零 IPC 按学号隔离窗口。`,
  },
  {
    term: '正式官网与云端容灾',
    desc: `website-next/（Next.js ${TOOLCHAIN_FACTS.nextVersion} + React ${TOOLCHAIN_FACTS.reactVersion} + React Three Fiber + 1:1 真实 /app-demo 嵌入），双推 EdgeOne 与 GitHub Pages；后端采用 backend.groups 主备两域 300s 原子故障转移。`,
  },
];

const archDeepLinks: Array<{ title: string; href: string; desc: string }> = [
  {
    title: '开发者架构总览',
    href: '/docs/developer',
    desc: 'Monorepo 目录拓扑、website-next 正式官网红线、前端五层解耦与四大自动化门禁。',
  },
  {
    title: '架构与数据流',
    href: '/docs/architecture',
    desc: '双端口传输拓扑、OS Keyring 凭据流、backend.groups 容灾与 SQLite v1~v7 迁移。',
  },
  {
    title: '平台与 Tauri v2 内核',
    href: '/docs/platform-tauri',
    desc: '五端 Cargo features 裁剪矩阵、Rust 四层架构、Workspace 三子库与 339 项权限 ACL。',
  },
  {
    title: '动态模块与跨源沙箱',
    href: '/docs/module-system',
    desc: '127.0.0.1:4398 跨源隔离、Ed25519 规范化字节验签、无 Cookie 代理与 Game SDK v1。',
  },
  {
    title: '应用中心与 Casdoor OIDC',
    href: '/docs/identity-oidc',
    desc: 'sso.hbut.site 标准 PKCE、预建号认领闭环、免点深链与 Ed25519 login-v1 签名批准。',
  },
  {
    title: '核心机制工程实现札记',
    href: '/docs/reference/implementation-notes',
    desc: '双计费电费合并、时间画布 AI 导课、离线快速失败预热与首屏 1:1 真机演示原理。',
  },
];

export default function Technical() {
  return (
    <>
      <DocHeader
        section="综合速查与历史兼容路由"
        title="技术原理与架构速览"
        lead={`本页保留固定路由 /docs/technical，集中浓缩 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）当前正式版的真实五端技术栈基线，并为你串联全部深度开发者专题文档。`}
      />

      <Callout tone="info" title="架构文档模块化导航">
        随着客户端完成 Tauri v2 全五端原生化、Pinia + Coordinators 架构解耦与 Casdoor 统一身份升级，技术实现细节已按子域拆分为独立深度专页，建议通过下方卡片按专题深入查阅。
      </Callout>

      <DocSection id="tech-stack-summary" title={`1. 当前正式版（${PRODUCT_FACTS.versionTag}）技术栈全景`}>
        <DefinitionList items={modernTechStack} />
      </DocSection>

      <DocSection id="deep-dive-portals" title="2. 深度工程架构专页导览">
        <DocCardGrid>
          {archDeepLinks.map((card) => (
            <DocCard key={card.href} title={card.title} href={card.href}>
              {card.desc}
            </DocCard>
          ))}
        </DocCardGrid>
        <p>
          需要查阅全仓 20 个核心受控源码路径或 12 大 HTTP Bridge 路由清单？请前往{' '}
          <Link href="/docs/reference">参考资料总索引</Link> 与 <Link href="/docs/reference/tauri-api">Tauri API 手册</Link>。
        </p>
      </DocSection>
    </>
  );
}
