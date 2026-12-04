import Link from 'next/link';
import { Callout, CodeBlock, DefinitionList, DocCard, DocCardGrid, DocHeader, DocSection, Steps } from '@/components/docs/Doc';

const quickStart = `# 1. 克隆仓库
git clone https://github.com/RollRoll520/Mini-HBUT.git
cd Mini-HBUT

# 2. 安装客户端依赖（客户端位于 apps/client/）
cd apps/client
npm install

# 3. 启动开发模式（前端 + Tauri 桌面端）
npm run tauri dev

# 4. 仅启动前端开发（用于 Web 模式调试）
npm run dev

# 5. 构建桌面端
npm run tauri build

# 6. 构建 Android 端
npm run tauri android build

# 7. 构建 iOS 端（macOS only）
npm run tauri ios build`;

const directoryTree = `Mini-HBUT/（仓库根）
├── apps/client/                  # 客户端（Vue 前端 + Tauri/Capacitor）
│   ├── src/                      #   Vue 前端
│   │   ├── components/           #     业务组件（30+）
│   │   ├── utils/                #     工具函数
│   │   │   └── axios_adapter.js  #     HTTP 适配层
│   │   ├── platform/             #     平台桥接
│   │   └── config/               #     UI 配置
│   ├── src-tauri/
│   │   └── src/
│   │       ├── lib.rs            #     Tauri Commands 入口
│   │       ├── http_client/      #     网络请求模块
│   │       ├── http_server.rs    #     HTTP Bridge
│   │       └── db.rs             #     SQLite
│   ├── android/                  #   Capacitor Android
│   └── ios/                      #   Capacitor iOS
└── cloudflare/worker/            #   云同步 Worker`;

const commonEndpoints = `GET  /health          — 检查 Bridge 是否在线
POST /login           — 触发登录
POST /sync_grades     — 获取最新成绩
POST /sync_schedule   — 获取课表
POST /fetch_exams     — 获取考试安排
POST /fetch_ranking   — 获取绩点排名`;

const nonebotExample = `import os
import httpx
from nonebot import on_command

cmd = on_command("成绩")
token = os.environ["HBUT_BRIDGE_TOKEN"]

@cmd.handle()
async def handle():
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "http://127.0.0.1:4399/sync_grades",
            headers=headers,
        )
        resp.raise_for_status()
        data = resp.json()
        await cmd.finish(f"课程数: {len(data.get('data', {}).get('grades', []))}")`;

const curlExample = `# 检查服务状态
curl http://127.0.0.1:4399/health

# 受保护接口：应用启动前需配置同值 HBUT_BRIDGE_TOKEN
curl -X POST http://127.0.0.1:4399/sync_grades \\
  -H "Authorization: Bearer $HBUT_BRIDGE_TOKEN"

curl -X POST http://127.0.0.1:4399/sync_schedule \\
  -H "Authorization: Bearer $HBUT_BRIDGE_TOKEN"`;

const commitConvention = `# Commit Message 格式
<type>(<scope>): <subject>

# 示例
feat(grade): 添加成绩趋势图表
fix(login): 修复验证码识别失败重试
docs(readme): 更新安装说明
style(schedule): 优化课表卡片布局
refactor(api): 重构缓存管理模块`;

const relatedLinks: ReadonlyArray<{ label: string; url?: string; desc: string }> = [
  { label: 'GitHub 仓库', url: 'https://github.com/RollRoll520/Mini-HBUT', desc: '源代码、Issue 跟踪、Release 下载' },
  { label: 'QQ 交流群', desc: '加入社区，与其他用户交流（群号见 README）' },
  { label: '官方网站', url: '/', desc: '你正在浏览的这个网站' },
  {
    label: 'Cloudflare Worker 模板',
    url: 'https://github.com/RollRoll520/Mini-HBUT/tree/main/cloudflare/worker',
    desc: '云同步服务端代码',
  },
];

const credits: readonly string[] = [
  'Vue 3',
  'Tauri 2',
  'Capacitor',
  'Vant 4',
  'Rust',
  'Tokio',
  'reqwest',
  'scraper',
  'Vite',
  'Pinia',
  'Cloudflare Workers',
  'jsDelivr',
];

const codeCls = 'font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]';
const calloutLinkCls =
  'text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600';

export default function More() {
  return (
    <>
      <DocHeader
        section="历史文档"
        title="更多"
        lead="开发指南、NoneBot 集成、参与贡献、开源协议和相关链接。"
      />

      <Callout tone="info" title="历史文档">
        本页为旧版「更多」资料入口，保留外部链接、贡献入口和相关资料仅供参考，部分细节可能已与当前源码不一致。新版文档请优先阅读{' '}
        <Link href="/docs/developer" className={calloutLinkCls}>
          开发者总览
        </Link>{' '}
        与{' '}
        <Link href="/docs/reference" className={calloutLinkCls}>
          参考资料
        </Link>
        。
      </Callout>

      <DocSection id="dev-guide" title="开发指南">
        <h3>环境准备</h3>
        <ul>
          <li>
            <strong>Node.js 20+ 与 npm</strong> — 前端构建和开发服务器。
          </li>
          <li>
            <strong>Rust stable（建议 1.78+）</strong> — Tauri 2.x 桌面后端需要 Rust 编译环境。
          </li>
          <li>
            <strong>Android SDK / NDK</strong> — 构建 Android 版本时需要（通过 Android Studio 安装最便捷）。
          </li>
          <li>
            <strong>macOS + Xcode 15+</strong> — 构建 iOS 版本时需要。
          </li>
          <li>
            <strong>Git</strong> — 版本管理。
          </li>
        </ul>

        <h3>快速开始</h3>
        <CodeBlock code={quickStart} lang="bash" />

        <h3>目录结构速览</h3>
        <CodeBlock code={directoryTree} />

        <h3>新增功能流程</h3>
        <Steps
          items={[
            <>
              在 <code className={codeCls}>apps/client/src-tauri/src/</code>（如 modules、http_client）新增 Rust 业务逻辑。
            </>,
            <>
              在 <code className={codeCls}>apps/client/src-tauri/src/lib.rs</code> 中注册 Tauri Command。
            </>,
            <>
              前端通过 <code className={codeCls}>axios_adapter.js</code> 新增 /v2 API 映射。
            </>,
            <>
              在 <code className={codeCls}>apps/client/src/components/</code> 中添加或修改 Vue 组件。
            </>,
            '补充缓存策略、降级逻辑和错误处理路径。',
          ]}
        />

        <h3>质量与安全规范</h3>
        <h4>代码安全</h4>
        <ul>
          <li>禁止在日志中输出密码、token、cookie。</li>
          <li>Rust 端避免 unwrap / expect，统一返回 Result。</li>
          <li>请求失败必须给出可读错误信息。</li>
        </ul>
        <h4>接口规范</h4>
        <ul>
          <li>Bridge 默认仅监听本地回环（127.0.0.1）。</li>
          <li>高频接口需要限频与缓存。</li>
          <li>新增接口必须给出输入输出示例。</li>
        </ul>
      </DocSection>

      <DocSection id="nonebot" title="NoneBot 集成与自动化">
        <p>
          Mini-HBUT 的 HTTP Bridge（<code>127.0.0.1:4399</code>）可以被 NoneBot、脚本或其他程序调用，实现自动通知、定时查询等自动化能力。
        </p>

        <h3>接入方式</h3>
        <DefinitionList
          items={[
            { term: 'Bridge 地址', desc: <code className={codeCls}>http://127.0.0.1:4399</code> },
            { term: '响应格式', desc: <code className={codeCls}>ApiResponse (success / data / error / time)</code> },
          ]}
        />
        <p>Bridge 固定监听本机；除健康检查外，外部程序必须配置并发送 HBUT_BRIDGE_TOKEN。</p>

        <h3>常用接口</h3>
        <CodeBlock code={commonEndpoints} lang="http" />

        <h3>NoneBot 调用示例</h3>
        <CodeBlock code={nonebotExample} lang="python" />

        <h3>cURL 调用示例</h3>
        <CodeBlock code={curlExample} lang="bash" />

        <h3>安全与限频</h3>
        <ul>
          <li>Bridge 固定监听 127.0.0.1，不接受局域网或公网绑定。</li>
          <li>除 /health 和只读嵌入资源外，脚本必须携带 HBUT_BRIDGE_TOKEN。</li>
          <li>缓存 API 还会按接口要求校验 JWT scope。</li>
          <li>高频任务建议加本地缓存，避免触发登录频率限制。</li>
        </ul>
      </DocSection>

      <DocSection id="contributing" title="参与贡献">
        <p>Mini-HBUT 是开源项目，欢迎任何形式的贡献！无论是提交 Bug 报告、功能建议，还是代码贡献。</p>

        <h3>如何贡献</h3>
        <Steps
          items={[
            <>
              <strong className="text-ink">Fork 仓库：</strong>在 GitHub 上 Fork Mini-HBUT 仓库到你的账号。
            </>,
            <>
              <strong className="text-ink">创建分支：</strong>基于 <code className={codeCls}>main</code> 分支创建你的功能分支（
              <code className={codeCls}>feature/你的功能名</code>）。
            </>,
            <>
              <strong className="text-ink">开发测试：</strong>完成开发后确保功能正常运行，并通过基本测试。
            </>,
            <>
              <strong className="text-ink">提交 PR：</strong>向主仓库的 <code className={codeCls}>main</code> 分支发起 Pull Request。
            </>,
            <>
              <strong className="text-ink">代码审查：</strong>等待维护者审查，可能需要根据反馈修改。
            </>,
          ]}
        />

        <h3>贡献方式</h3>
        <DefinitionList
          items={[
            { term: '报告 Bug', desc: '在 GitHub Issues 中提交详细的问题描述和复现步骤' },
            { term: '功能建议', desc: '在 Issues 中提出功能请求，描述需求场景' },
            { term: '完善文档', desc: '帮助改进文档、翻译或修正错误' },
          ]}
        />

        <h3>提交规范</h3>
        <CodeBlock code={commitConvention} />
      </DocSection>

      <DocSection id="license" title="开源协议">
        <p>
          <strong>GPL v3</strong> — GNU General Public License v3.0
        </p>
        <p>简单来说：</p>
        <ul>
          <li>
            <strong>可以：</strong>自由使用、修改、分发本软件。
          </li>
          <li>
            <strong>要求：</strong>修改后的衍生作品也需要使用 GPL v3 协议发布源代码。
          </li>
          <li>
            <strong>禁止：</strong>将本软件闭源后用于商业分发。
          </li>
        </ul>
        <p>
          这意味着你可以自由使用 Mini-HBUT 的代码来学习和开发，但如果你基于它创建了新项目并分发，你需要以相同的开源协议发布你的源代码。
        </p>
      </DocSection>

      <DocSection id="links" title="相关链接">
        <DocCardGrid>
          {relatedLinks.map((link) => (
            <DocCard key={link.label} title={link.label} href={link.url}>
              {link.desc}
            </DocCard>
          ))}
        </DocCardGrid>
      </DocSection>

      <DocSection id="credits" title="致谢">
        <p>Mini-HBUT 的开发离不开以下开源项目和服务：</p>
        <ul className="not-prose my-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {credits.map((name) => (
            <li
              key={name}
              className="rounded-sm border border-black/[0.08] bg-white px-3 py-2 text-center text-[14px] text-ink-muted"
            >
              {name}
            </li>
          ))}
        </ul>
        <p>感谢所有为 Mini-HBUT 提交过代码、报告过问题、提出过建议的贡献者们。</p>
      </DocSection>
    </>
  );
}
