import { Fragment, type ReactNode } from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import '@/app/docs/docs.css';

const lastUpdated = '2026-07-17';

const SITE = 'https://hbut.6661111.xyz';
const BACKUP_SITE = 'https://superdaobo.github.io/mini-hbut/';
const GITHUB_REPO = 'https://github.com/superdaobo/mini-hbut';
const GITHUB_ISSUES = 'https://github.com/superdaobo/mini-hbut/issues';

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

type PolicySection = { id: string; title: string; content: ReactNode };

const sections: PolicySection[] = [
  {
    id: 'overview',
    title: '1. 概述',
    content: (
      <>
        <p>
          Mini-HBUT（以下简称「本应用」）是由个人开发者提供的校园信息聚合工具，用于在用户主动登录后查询课表、成绩、考试、通知、校园生活等相关信息。
        </p>
        <p>
          本隐私政策说明我们收集哪些信息、如何使用、是否离开设备，以及你如何控制与删除数据。使用本应用即表示你已阅读并理解本政策；若不同意，请停止使用并卸载。
        </p>
      </>
    ),
  },
  {
    id: 'controller',
    title: '2. 开发者与联系方式',
    content: (
      <>
        <p>
          本应用由个人开发者 superdaobo 维护，开源仓库见 GitHub：
          <Ext href={GITHUB_REPO}>superdaobo/mini-hbut</Ext>。
        </p>
        <p>
          问题反馈请通过 <Ext href={GITHUB_ISSUES}>GitHub Issues</Ext>{' '}
          或应用内公告/文档指引的渠道联系。官网：<Ext href={SITE}>https://hbut.6661111.xyz</Ext>
          ；备用站点：<Ext href={BACKUP_SITE}>https://superdaobo.github.io/mini-hbut/</Ext> 。
        </p>
      </>
    ),
  },
  {
    id: 'data-we-process',
    title: '3. 我们处理的数据',
    content: (
      <>
        <p>以下数据仅在你使用对应功能时处理，且多数保存在你的设备本地：</p>
        <ul>
          <li>账号标识：学号/用户名（用于登录与会话恢复）。</li>
          <li>
            校园认证凭据：密码仅在你选择「记住密码」时可能存入系统密钥环；App Store 构建不会把密码备份到 localStorage。
          </li>
          <li>会话 Cookie：统一身份认证、教务、学习通等相关 Cookie，用于维持已登录状态。</li>
          <li>
            学业与校园数据缓存：课表、成绩、考试、排名、个人信息、电费、通知等接口返回的内容，用于离线查看与加速。
          </li>
          <li>应用设置：主题、布局、字体、更新频道等偏好。</li>
          <li>
            可选云同步标识：若你启用云同步，会生成设备标识并上传你选择同步的设置/学业缓存（不含密码与 Cookie）。
          </li>
          <li>
            可选功能数据：验证码图片（OCR）、论坛资料、模块中心远程模块、AI 对话内容等，仅在你主动使用时产生。
          </li>
          <li>演示账号 reviewer：仅使用本地演示数据，不向校园系统发送真实凭据。</li>
        </ul>
      </>
    ),
  },
  {
    id: 'not-collected',
    title: '4. 我们不主动收集的数据',
    content: (
      <ul>
        <li>不出售你的个人数据。</li>
        <li>不把密码或 Cookie 上传到第三方广告平台。</li>
        <li>App Store / 合规构建下：默认关闭远程云同步开关与用量上送，且不请求不必要的定位权限。</li>
        <li>不把调试日志、校园码、二维码默认发送到开发者服务器；仅在你主动反馈时可能由你自行提供。</li>
      </ul>
    ),
  },
  {
    id: 'purposes',
    title: '5. 使用目的',
    content: (
      <ul>
        <li>完成校园统一身份认证并代你访问已授权的教务/学习通等接口。</li>
        <li>在本地展示课表、成绩、考试、通知与校园生活相关信息。</li>
        <li>在你启用时提供云同步、远程模块、论坛、OCR、AI 等可选能力。</li>
        <li>检查应用更新、加载远程配置（公告、功能开关等）。</li>
        <li>改进稳定性（仅限你主动开启的诊断/调试能力）。</li>
      </ul>
    ),
  },
  {
    id: 'third-parties',
    title: '6. 第三方与数据离开设备的情况',
    content: (
      <>
        <p>本应用会在你操作时连接以下类型的服务（具体端点以远程配置与校园官方域名为准）：</p>
        <ul>
          <li>校园官方系统：统一身份认证、教务、学习通、图书馆、电费等（登录与业务查询所必需）。</li>
          <li>
            更新与静态资源：腾讯云 EdgeOne Pages（主站 hbut.6661111.xyz）以及 GitHub Pages
            备用站（superdaobo.github.io/mini-hbut）。
          </li>
          <li>可选 OCR / 论坛 / 资料分享 / 云同步代理：仅在对应功能启用且你使用时访问。</li>
          <li>字体或脚本 CDN（如 jsDelivr / unpkg）：仅在你选择远程字体等外观能力时。</li>
          <li>开源托管：GitHub（源码、Release 安装包下载）。</li>
        </ul>
        <p>第三方服务各自适用其隐私政策。校园系统由学校或官方平台运营，本应用无法控制其数据处理规则。</p>
      </>
    ),
  },
  {
    id: 'storage',
    title: '7. 存储位置与期限',
    content: (
      <ul>
        <li>本地：应用数据目录、SQLite 会话库、localStorage/缓存、系统密钥环（若可用）。</li>
        <li>会话 Cookie：随登录态存在，退出登录会清理运行态会话；彻底清除仍需删除应用数据。</li>
        <li>缓存数据：用于离线体验，可在设置中清理，或卸载应用删除。</li>
        <li>云端（仅你启用云同步时）：保留期限取决于云同步服务配置；关闭同步不保证远端历史立即删除。</li>
      </ul>
    ),
  },
  {
    id: 'security',
    title: '8. 安全说明（如实披露）',
    content: (
      <>
        <p>我们采取合理技术措施保护本地会话，但请理解：</p>
        <ul>
          <li>本地 SQLite 与部分字段并非军用级加密；历史版本中可能存在 Base64 编码字段，不等于强加密。</li>
          <li>请勿将 Cookie 快照、数据库文件、调试截图、校园码、验证码图片发给不可信对象。</li>
          <li>公共 Wi‑Fi、代理或 HTTP 回退链路会改变传输风险；请优先使用可信网络。</li>
          <li>远程模块与自定义脚本应按不可信内容对待；仅从官方渠道安装应用与模块。</li>
        </ul>
      </>
    ),
  },
  {
    id: 'your-rights',
    title: '9. 你的控制权',
    content: (
      <ul>
        <li>退出登录：清除运行态会话与部分登录状态。</li>
        <li>清除缓存 / 清除本地数据：删除学业缓存、部分设置与同步状态（以设置页实际能力为准）。</li>
        <li>关闭可选功能：云同步、远程模块、OCR、论坛、AI、用量统计等。</li>
        <li>卸载应用：删除应用沙箱内数据（系统级行为）。</li>
        <li>
          查阅技术细节：见文档「<Link href="/docs/security-privacy">安全与隐私</Link>」页（面向开发者的完整数据映射）。
        </li>
      </ul>
    ),
  },
  {
    id: 'children',
    title: '10. 未成年人',
    content: (
      <p>
        本应用面向高校学生与教职工场景。若你是未成年人，请在监护人指导下使用，并确认是否允许使用校园账号相关功能。
      </p>
    ),
  },
  {
    id: 'changes',
    title: '11. 政策更新',
    content: (
      <p>
        我们可能随功能迭代更新本政策，并在本页更新日期处标明。重大变更时会尽量通过官网公告或应用内通知提示。请定期查阅最新版本。
      </p>
    ),
  },
  {
    id: 'related',
    title: '12. 相关链接',
    content: (
      <ul>
        <li>
          用户文档总览：<Link href="/docs">/docs</Link>
        </li>
        <li>
          安全与隐私（技术说明）：<Link href="/docs/security-privacy">/docs/security-privacy</Link>
        </li>
        <li>
          下载与版本：<Link href="/releases">/releases</Link>
        </li>
        <li>
          主站：<Ext href={SITE}>https://hbut.6661111.xyz</Ext>
        </li>
        <li>
          GitHub Pages 备用：<Ext href={BACKUP_SITE}>https://superdaobo.github.io/mini-hbut/</Ext>
        </li>
      </ul>
    ),
  },
];

export default function Privacy() {
  const year = new Date().getFullYear();

  return (
    <div className="min-h-svh bg-off-white text-ink">
      <Navbar solid />
      <main className="container-page pb-24 pt-[120px]">
        <header className="max-w-[760px] border-b border-black/[0.08] pb-10">
          <p className="eyebrow">Legal</p>
          <h1 className="display-lg mt-4 text-ink">隐私政策</h1>
          <p className="mt-4 text-[14px] text-ink-subtle">
            Mini-HBUT Privacy Policy · 最近更新：
            <time dateTime={lastUpdated} className="tabular-nums">
              {lastUpdated}
            </time>
          </p>
          <p className="lead mt-5">
            本页面向终端用户。若你需要更细的源码级数据映射与安全边界说明，请阅读{' '}
            <Link
              href="/docs/security-privacy"
              className="text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600"
            >
              安全与隐私文档
            </Link>
            。
          </p>
        </header>

        <div className="mt-10 lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-14">
          <nav
            aria-labelledby="privacy-toc-title"
            className="mb-10 rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] lg:sticky lg:top-[104px] lg:mb-0 lg:self-start lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
          >
            <h2 id="privacy-toc-title" className="text-[13px] font-semibold text-ink">
              目录
            </h2>
            <ol className="mt-3 grid gap-x-6 gap-y-1.5 text-[14px] sm:grid-cols-2 lg:grid-cols-1 lg:border-l lg:border-black/[0.08]">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="block py-0.5 leading-6 text-ink-muted transition-colors hover:text-blue-600 lg:-ml-px lg:border-l lg:border-transparent lg:pl-4 lg:hover:border-blue-600"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="doc-prose max-w-[72ch] [&>h2:first-child]:mt-0 [&>h2:first-child]:border-t-0 [&>h2:first-child]:pt-0">
            {sections.map((section) => (
              <Fragment key={section.id}>
                <h2 id={section.id}>{section.title}</h2>
                {section.content}
              </Fragment>
            ))}

            <hr />
            <p className="text-[14px] text-ink-subtle">
              开源协议 GPL-3.0 · © {year} Mini-HBUT · <Link href="/">返回首页</Link>
            </p>
          </article>
        </div>
      </main>
      <Footer />
    </div>
  );
}
