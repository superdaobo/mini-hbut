import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Callout, DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

interface FaqItem {
  q: string;
  a: ReactNode;
}

interface FaqCategory {
  id: string;
  title: string;
  items: readonly FaqItem[];
}

const platformCapabilityRows: Array<readonly [cap: string, desktop: string, mobile: string]> = [
  ['统一底层运行时', 'Tauri v2 Desktop (Win / macOS / Linux)', 'Tauri v2 Mobile (Android / iOS)'],
  [`本地业务 HTTP Bridge (${PORT_FACTS.httpBridgePort})`, '默认启用（仅绑定 127.0.0.1）', '默认启用（仅绑定 127.0.0.1）'],
  ['系统级密码安全存储', 'Credential Manager / Keychain / Secret Service', 'AndroidKeyStore / iOS Keychain'],
  ['后台静默通知巡检', '应用运行期定时轮询 + 开机自启可选', 'WorkManager (Android) / BGTask (iOS)'],
  ['原生毛玻璃桌面小组件', '使用应用内首页「此刻」视图', '支持（今日课表 / 电费 / 考试倒计时）'],
  ['应用中心第三方校园应用', '零 IPC 按学号哈希隔离受控子窗口', '平滑唤起系统浏览器 + 深链确认'],
];

const faqCategories: readonly FaqCategory[] = [
  {
    id: 'install-and-store',
    title: '1. 安装、升级与 App Store 可见性',
    items: [
      {
        q: 'iPhone / iPad 怎么安装最稳？还需要每 7 天用电脑自签吗？',
        a: (
          <p>
            <strong>完全不需要自签了！</strong>Mini-HBUT 已正式上架 <strong>Apple App Store（App ID：{PRODUCT_FACTS.appStoreId}）</strong>，直接在国区/全球 App Store 搜索「Mini-HBUT」即可免费下载并享受系统自动更新，也可加入官方 TestFlight 体验先行版。GitHub Releases 中的未签名 <code>.ipa</code> 仅作为进阶侧载用户的备选保留。
          </p>
        ),
      },
      {
        q: '为什么刚从 App Store 下载打开时，看不到「游乐场」「推荐应用」「学习通」或「一码通」？',
        a: (
          <p>
            这是商店审核合规门禁（<code>VITE_APP_STORE_BUILD=1</code>）的正常保护行为：在<strong>未登录访客态与商店审核演示号下</strong>会默认隐藏上述扩展入口；只要你点击「我的」页使用<strong>本人真实湖工大学号或工号</strong>完成融合门户登录，所有对应角色的功能模块就会立即自动完整显示。
          </p>
        ),
      },
      {
        q: 'Linux 有 .deb 或 .rpm 安装包吗？启动没反应怎么处理？',
        a: (
          <p>
            当前正式版 Linux 仅构建便携式 <code>Mini-HBUT_&lt;版本&gt;_amd64.AppImage</code>（不发布 <code>.deb</code>）。下载后执行{' '}
            <code>chmod +x Mini-HBUT_*.AppImage</code> 即可运行；若 Ubuntu / Debian 提示缺少动态库，请先安装{' '}
            <code>libwebkit2gtk-4.1-0</code> 与 <code>libayatana-appindicator3-1</code>。
          </p>
        ),
      },
    ],
  },
  {
    id: 'login-and-roles',
    title: '2. 9/10 位学号、教职工登录与验证码',
    items: [
      {
        q: '我是研究生（9 位学号）或教职工（工号），能正常登录使用吗？',
        a: (
          <p>
            完全支持！客户端全面兼容 <strong>10 位本科生学号</strong>与 <strong>9 位研究生学号</strong>；教职工只需在登录页顶部将模式切换为<strong>「教师端」</strong>后输入融合门户工号与密码，即可进入 100% 严格只读白名单保护的教师工作台（详见{' '}
            <Link href="/docs/teacher-guide">教师端全量指南</Link>）。
          </p>
        ),
      },
      {
        q: '每次打开 App 都需要重新输密码和识别验证码吗？',
        a: (
          <p>
            不需要。首次登录成功后，多域 Cookie 会保存在本地 SQLite <code>auth_cookie_v2</code> 中实现冷启动秒开；即使学校服务器端会话过期，Rust 内核也会自动从系统原生 Keyring / AndroidKeyStore 读取凭据在后台静默续期重登（仅当你在学校门户改了密码或使用不存凭据的扫码临时登录时才需重输）。
          </p>
        ),
      },
      {
        q: '连接校园网 Wi-Fi（HBUT-WLAN）后提示证书错误或一直超时怎么办？',
        a: (
          <p>
            这通常是因为连上了校园网但尚未通过深澜/锐捷网关认证，HTTPS 流量被网关 Captive Portal 劫持所致。直接前往客户端<strong>「我的 → 校园网认证」</strong>，一键完成原生 ePortal / Srun 认证上线即可恢复正常。
          </p>
        ),
      },
    ],
  },
  {
    id: 'academic-and-schedule',
    title: '3. 课表时间画布、AI 导课与给分查询',
    items: [
      {
        q: '怎么把跨专业辅修课、考研自习计划或截图课表导入客户端？',
        a: (
          <p>
            在底部「课表」Tab 点击任意空白时间格即可添加精确到分钟的<strong>「个人日程（Event）」</strong>；若有整张外部课表图片，打开课表右上角抽屉选择<strong>「AI 导入」</strong>，复制内置 Schema 提示词发给任意支持识图的大模型（如 DeepSeek、千问、Kimi），将返回的 JSON 粘贴回客户端即可在预览网格确认后一键批量入库。
          </p>
        ),
      },
      {
        q: '课表上的红色「考」字卡片是什么？给分记录怎么按老师查？',
        a: (
          <p>
            当你在「考试安排」同步过期末考表后，时间画布会自动在考试所在教学周叠加醒目的红色「考」字卡片方便同屏防冲突核对。查询给分分布可直接进入首页「教务服务 → 给分记录」，在顶部自由切换<strong>「按教师查询」</strong>与<strong>「按科目查询」</strong>双模式，或在课表/成绩详情弹窗直接点击教师姓名跳转。
          </p>
        ),
      },
    ],
  },
  {
    id: 'campus-life-and-reserve',
    title: '4. 电费双表、双轨图书馆预约与场馆说明',
    items: [
      {
        q: '首页里「图书馆预约」和「预约」两个入口有什么区别？',
        a: (
          <p>
            两者优势互补：<strong>「图书馆预约」</strong>是清爽极速的原生界面，完整支持静音仓预约、研讨室预约、座位余量速查及「我的预约」统一查看与取消；而超星系统的<strong>「座位快速预约提交」强制要求真人点击图形行为验证码（cxCaptcha）</strong>，因此需要直接抢订座位时请点开旁边的<strong>「预约（内嵌官方页）」</strong>完成验证提交。
          </p>
        ),
      },
      {
        q: '为什么寝室电费会同时显示两张卡？体育场馆预约入口去哪了？',
        a: (
          <p>
            双计费宿舍楼会自动配对合并同一楼层的「照明电表」与「空调电表」免去来回切换；而学校体育场馆系统强依赖校内内网专有网段（<code>172.16.54.20</code>）且外网完全不可达，为避免同学在移动流量下点进死胡同，首页默认隐藏了该入口。
          </p>
        ),
      },
    ],
  },
  {
    id: 'notifications-and-widgets',
    title: '5. 后台推送与手机毛玻璃桌面小组件',
    items: [
      {
        q: 'Android 锁屏后收不到出分或低电量通知怎么办？iOS 为什么有时延迟？',
        a: (
          <p>
            Android 请在系统应用设置中为 Mini-HBUT 开启<strong>「允许自启动」</strong>并将省电策略设为<strong>「无限制」</strong>，确保 WorkManager 周期巡检不被国产 ROM 强杀；iOS 采用系统级 <code>BGTaskScheduler</code>，唤醒频率由 iOS 根据日常使用习惯智能调度（课前提醒则由本地预排程通知准点触发）。
          </p>
        ),
      },
      {
        q: '手机桌面小组件显示空白或未更新怎么解决？',
        a: (
          <p>
            长按系统桌面添加小组件后，请打开一次 Mini-HBUT 刷新课表并在「电费查询」选定一次寝室房间，客户端即会生成通过 32 KB Schema 校验的快照推送至桌面小组件。
          </p>
        ),
      },
    ],
  },
  {
    id: 'privacy-and-security',
    title: '6. 密码存储安全、离线横幅与云同步',
    items: [
      {
        q: '我的教务密码存在哪里？使用「应用中心」登录第三方网站会泄露密码吗？',
        a: (
          <p>
            你的密码<strong>加密存储在设备操作系统原生密钥环（Windows 凭据管理器 / Apple 钥匙串 / Linux Secret Service / AndroidKeyStore）中</strong>，SQLite 数据库仅保存 <code>&quot;__keyring__&quot;</code> 哨兵占位符，<strong>密码永不上传任何云端</strong>。通过应用中心（<code>{ENDPOINT_FACTS.casdoorIssuer}</code>）登录第三方校园应用采用标准 OIDC 协议，对方只能拿到经核验的学号标识，完全接触不到你的密码或教务 Cookie。
          </p>
        ),
      },
      {
        q: '页面顶部提示「当前显示离线数据（更新于 sync_time）」是软件坏了吗？',
        a: (
          <p>
            不是故障，而是「全链路离线优先」保护机制生效了！学校教务系统常在夜间例行关机维护，或你在地下室信号不佳时，客户端会秒速回退展示本地 SQLite 上次成功同步的持久快照，待网络恢复后下拉刷新即可。
          </p>
        ),
      },
    ],
  },
  {
    id: 'developer-and-ecosystem',
    title: '7. 开放平台、本机 Agent 与开源二次开发',
    items: [
      {
        q: '我想写一个本地 Python 脚本或 QQ 机器人读取自己的课表和成绩，端口是多少？',
        a: (
          <p>
            桌面端默认固定监听本机回环 <code>{PORT_FACTS.httpBridgeOrigin}</code>（无需再翻日志找随机端口）。直接读取 <code>%APPDATA%/mini-hbut/local-agent-token</code> 中的 64 位令牌，携带请求头 <code>Authorization: LocalToken &lt;hex&gt;</code> 请求 <code>/local/profile</code>、<code>/local/grades</code> 或 <code>/local/timetable</code> 即可，详见{' '}
            <Link href="/docs/local-agent">本地 Agent 接入指南</Link>。
          </p>
        ),
      },
      {
        q: '我们社团开发了一个校园应用，如何接入统一学生登录并上架应用中心？',
        a: (
          <p>
            现网统一基于 <code>{ENDPOINT_FACTS.casdoorIssuer}</code>（Casdoor OIDC + PKCE）与 <code>{ENDPOINT_FACTS.appCatalogEndpoint}</code> 审核准入（早期自建 V1 应用写接口已 <code>410 Gone</code> 退役），完整对接步骤请参阅{' '}
            <Link href="/docs/api">应用中心与开放接口</Link> 与 <Link href="/docs/identity-oidc">Casdoor OIDC 接入指南</Link>。
          </p>
        ),
      },
    ],
  },
];

export default function FAQ() {
  return (
    <>
      <DocHeader
        section="综合速查与高频问答"
        title="常见问题 FAQ"
        lead={`围绕 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）师生日常使用与社团开发者接入最关心的七大类真实高频问题，提供一针见血的解答与专页跳转。`}
      />

      <DocSection id="platform-matrix" title="桌面端与移动端核心能力一览">
        <table>
          <thead>
            <tr>
              <th>能力维度</th>
              <th>桌面端（Windows / macOS / Linux）</th>
              <th>移动端（Android / iOS）</th>
            </tr>
          </thead>
          <tbody>
            {platformCapabilityRows.map(([cap, desktop, mobile]) => (
              <tr key={cap}>
                <td>
                  <strong>{cap}</strong>
                </td>
                <td>{desktop}</td>
                <td>{mobile}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      {faqCategories.map((cat) => (
        <DocSection key={cat.id} id={cat.id} title={cat.title}>
          <div className="not-prose my-4 space-y-3">
            {cat.items.map((item) => (
              <details
                key={item.q}
                className="group rounded-[15px] border border-black/[0.07] bg-white px-5 py-4 shadow-[0_2px_6px_rgba(0,0,0,0.02)]"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15.5px] font-semibold text-ink">
                  <span>{item.q}</span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 group-open:rotate-180"
                    strokeWidth={1.8}
                    aria-hidden
                  />
                </summary>
                <div className="mt-3 border-t border-black/[0.06] pt-3 text-[14.5px] leading-7 text-ink-muted [&_a]:font-medium [&_a]:text-blue-600 [&_a]:underline [&_code]:rounded [&_code]:bg-black/[0.05] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px] [&_code]:text-ink">
                  {item.a}
                </div>
              </details>
            ))}
          </div>
        </DocSection>
      ))}

      <Callout tone="tip" title="仍未解决你的问题？">
        请前往 <Link href="/docs/troubleshooting">故障排查与诊断手册</Link> 按「测速 → 看离线横幅 → 复制脱敏最近 error」三步法定位，或在客户端「我的 → 意见反馈」提交详情。
      </Callout>

      <DocCardGrid>
        <DocCard title="快速开始（3 分钟上手）" href="/docs/quick-start">
          查看五平台安装包获取渠道、首次登录与核心提醒设置。
        </DocCard>
        <DocCard title="故障排查与诊断手册" href="/docs/troubleshooting">
          查阅系统安装拦截、网络证书探测与开发者自动化诊断脚本。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
