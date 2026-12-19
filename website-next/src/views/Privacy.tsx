import { Fragment, type ReactNode } from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { ENDPOINT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';
import '@/app/docs/docs.css';

const lastUpdated = '2026-12-19';

const SITE = ENDPOINT_FACTS.officialSite;
const BACKUP_SITE = `${ENDPOINT_FACTS.githubPagesSite}/`;
const GITHUB_REPO = ENDPOINT_FACTS.githubRepo;
const GITHUB_ISSUES = `${ENDPOINT_FACTS.githubRepo}/issues`;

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
    title: '1. 概述与非官方声明',
    content: (
      <>
        <p>
          {PRODUCT_FACTS.name}（以下简称「本应用」，当前正式版 {PRODUCT_FACTS.versionTag}）是由个人开源开发者维护的非官方跨平台校园工具，面向湖北工业大学本科生、研究生与教职工（教师端严格运行于 100% 只读白名单模式），用于在用户本人主动授权登录后查询课表、成绩、考试、一码通与校园生活信息。
        </p>
        <p>
          本隐私政策如实说明本应用处理哪些数据、数据如何存储在设备本地、哪些可选功能会产生外部网络交互，以及你如何随时查看、导出、撤销或删除自己的数据。
        </p>
      </>
    ),
  },
  {
    id: 'controller',
    title: '2. 开发者与公开反馈渠道',
    content: (
      <>
        <p>
          本应用全部客户端与官网代码以 {PRODUCT_FACTS.license} 协议公开托管于 GitHub：
          <Ext href={GITHUB_REPO}>superdaobo/mini-hbut</Ext>。
        </p>
        <p>
          隐私与安全相关疑问请通过 <Ext href={GITHUB_ISSUES}>GitHub Issues</Ext> 或客户端内「我的 → 意见反馈」联系。正式官网：
          <Ext href={SITE}>{SITE}</Ext>；备用镜像站：<Ext href={BACKUP_SITE}>{BACKUP_SITE}</Ext>。
        </p>
      </>
    ),
  },
  {
    id: 'data-we-process',
    title: '3. 本应用在设备本地处理的数据',
    content: (
      <>
        <p>本应用坚持「本地优先（Local-First）」原则，绝大多数业务数据仅保存在你的终端设备本地：</p>
        <ul>
          <li>
            <strong>账号标识</strong>：10 位本科生学号、9 位研究生学号或教职工工号，用于区分多账号本地缓存空间与恢复会话。
          </li>
          <li>
            <strong>系统级密钥环保护凭据</strong>：当你选择记住登录态时，融合门户/学习通/校园网密码直接写入操作系统原生安全密钥环（Windows Credential Manager、macOS / iOS Keychain、Linux Secret Service D-Bus、Android 原生 AndroidKeyStore），本地 SQLite 数据库仅写入 <code>&quot;__keyring__&quot;</code> 哨兵占位符，<strong>密码永不上传任何云端服务器</strong>。
          </li>
          <li>
            <strong>多域会话 Cookie 与离线快照</strong>：学校统一认证、教务、学习通、一码通与图书馆返回的会话票据与学业/电费 JSON 缓存在本地 SQLite 数据库中，仅用于支撑冷启动秒开、教务夜间维护离线查看及手机毛玻璃桌面小组件展示。
          </li>
          <li>
            <strong>界面偏好与可控本地统计</strong>：经典/液态玻璃主题、首页布局、中英日语言及个人日程（Event）保存在本地；「分时段服务快捷方式学习」默认关闭，开启后仅在本机统计近 14 天模块打开频次，随时可暂停或清空。
          </li>
          <li>
            <strong>审核与官网演示账号（{PRODUCT_FACTS.demoReviewerAccount}）</strong>：100% 读取内置离线演示夹具，不连接真实校园网系统。
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'not-collected',
    title: '4. 我们绝不收集或出售的数据',
    content: (
      <ul>
        <li>绝不出售、出租或向任何广告商、数据经纪商共享你的个人身份或学业数据。</li>
        <li>绝不将你的教务原始密码或学校会话 Cookie 发送给任何第三方校园应用或云同步网关。</li>
        <li>在 Apple App Store / TestFlight 合规构建下，未登录访客态默认关闭远程同步与扩展入口，不无故索取系统定位或相册权限。</li>
        <li>调试日志仅保存在本机环形缓冲区中，不会自动静默上报；仅在你在反馈页面主动点击复制粘贴时由你本人决定提供。</li>
      </ul>
    ),
  },
  {
    id: 'third-parties',
    title: '5. 网络连接与第三方服务交互边界',
    content: (
      <>
        <p>仅在你主动触发对应功能时，客户端会通过全链路 HTTPS 与以下服务端点通信：</p>
        <ul>
          <li>
            <strong>湖北工业大学官方业务系统</strong>：由你的设备本机直接连接融合门户、教务系统、超星学习通、一码通电控与图书馆 OPAC 完成认证和数据拉取。
          </li>
          <li>
            <strong>主备双域辅助网关（{ENDPOINT_FACTS.primaryBackend} / {ENDPOINT_FACTS.fallbackBackend}）</strong>：用于登录图形验证码自动 OCR 识别、匿名统计的课程给分分布检索、经审核应用中心公开目录（<code>/school/apps/catalog</code>）及可选加密云同步代理。
          </li>
          <li>
            <strong>自托管统一学生身份网关（Casdoor · {ENDPOINT_FACTS.casdoorIssuer}）</strong>：仅当你主动点击使用 Mini-HBUT 登录经审核的第三方校园应用时，经你在客户端确认后共享已核验学号、核验时间、授权时间与设备公钥指纹共 4 项最小化元数据（故意不采集且不下发真实姓名）。
          </li>
          <li>
            <strong>地图与出行服务（腾讯地图 SDK）</strong>：当你打开「校园导览」或「小塔出行」浏览矢量地图时加载地图瓦片；地理位置权限仅在你主动点击「定位到我的位置」时按需请求，拒绝授权不影响浏览默认校园地图。
          </li>
          <li>
            <strong>静态资源与版本分发 CDN</strong>：腾讯云 EdgeOne Pages 与 GitHub Pages / GitHub Releases，用于检查版本更新、拉取远程宿舍楼栋字典（<code>app-resources</code>）及经 Ed25519 签名验证的游乐场小游戏包。
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'security',
    title: '6. 技术安全保障措施',
    content: (
      <ul>
        <li>
          <strong>原生密钥环与内存加密备份</strong>：敏感密码与 Ed25519 设备身份私钥受系统 Keyring / AndroidKeyStore 隔离保护；导出本地 SQLite 备份包时直接在内存中完成序列化与加密封装，磁盘零明文临时副本。
        </li>
        <li>
          <strong>双端口与多窗口跨源隔离</strong>：本地业务桥接仅绑定本机回环 <code>127.0.0.1:4399</code> 并强制校验动态令牌；动态模块运行于独立端口 <code>127.0.0.1:4398</code> 受限沙箱且前置校验 Ed25519 发布签名；桌面端第三方应用运行于零 Tauri IPC 权限且按学号 SHA-256 哈希隔离存储的独立子窗口。
        </li>
        <li>
          <strong>用户自查提醒</strong>：请勿向他人发送包含个人一卡通付款二维码、会话 Cookie 或未脱敏调试日志的截图。
        </li>
      </ul>
    ),
  },
  {
    id: 'your-rights',
    title: '7. 你的数据知情权、导出权与随时撤销权',
    content: (
      <ul>
        <li>
          <strong>查看与撤销第三方授权</strong>：前往「我的 → 身份授权记录」可实时核查本设备批准过的应用列表；在应用中心详情弹窗可随时关闭「记住此应用」或点击「重登 / 清缓存」销毁隔离容器会话；在动态模块顶栏可随时撤销页面级权限。
        </li>
        <li>
          <strong>导出与清理本地数据</strong>：可在「我的 → 导出中心」导出个人学业数据归档，在「我的 → 隐私与数据」一键清空本地缓存，或通过退出登录及卸载应用彻底移除本地沙箱数据。
        </li>
        <li>
          <strong>查阅源码级白皮书</strong>：完整技术实现详见{' '}
          <Link href="/docs/security-privacy">安全与隐私纵深防御架构</Link> 与{' '}
          <Link href="/docs/data-sharing">数据共享与隐私最小化说明</Link>。
        </li>
      </ul>
    ),
  },
  {
    id: 'children-and-changes',
    title: '8. 未成年人保护与政策修订',
    content: (
      <>
        <p>
          本应用面向高等院校在校学生与教职工。若你是未满 18 周岁的大学新生，建议在监护人知情指导下阅读本政策并合理管理校园账号。
        </p>
        <p>
          本政策随客户端版本演进同步修订并在页首更新生效日期，重大隐私机制变更将通过官网公告栏与版本发布说明显著告知。
        </p>
      </>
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
          <p className="eyebrow">Legal &amp; Privacy</p>
          <h1 className="display-lg mt-4 text-ink">隐私政策</h1>
          <p className="mt-4 text-[14px] text-ink-subtle">
            {PRODUCT_FACTS.name} Privacy Policy（对齐 {PRODUCT_FACTS.versionTag}）· 最近更新：
            <time dateTime={lastUpdated} className="tabular-nums">
              {lastUpdated}
            </time>
          </p>
          <p className="lead mt-5">
            本页面向全体师生终端用户清晰说明数据边界。若需审阅底层代码级加密与沙箱实现，请阅读{' '}
            <Link
              href="/docs/security-privacy"
              className="text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600"
            >
              安全与隐私架构文档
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
              章节目录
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
              开源协议 {PRODUCT_FACTS.license} · © {year} {PRODUCT_FACTS.name} · <Link href="/">返回官网首页</Link> ·{' '}
              <Link href="/docs">进入文档中心</Link>
            </p>
          </article>
        </div>
      </main>
      <Footer />
    </div>
  );
}
