import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Callout, DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';

interface FaqItem {
  q: string;
  a: ReactNode;
}

interface FaqCategory {
  id: string;
  title: string;
  questions: readonly FaqItem[];
}

const calloutLinkCls =
  'text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600';

const platformComparisonRows: ReadonlyArray<readonly [feature: string, desktop: string, mobile: string]> = [
  ['核心查询模块', '支持', '支持'],
  ['HTTP Bridge API', '支持', '不支持'],
  ['后台通知', '运行时', '后台常驻'],
  ['开机自启', '不支持', '支持 (Android)'],
  ['文件导出', '选择目录', '缓存/分享'],
  ['屏幕常亮', '不支持', '支持'],
];

const faqSections: readonly FaqCategory[] = [
  {
    id: 'login',
    title: '登录问题',
    questions: [
      {
        q: '验证码识别失败，一直登录不上怎么办？',
        a: (
          <>
            <p>验证码识别依赖 OCR 服务，识别率一般在 90% 以上。如果连续失败：</p>
            <ol>
              <li>点击刷新验证码重新识别</li>
              <li>检查设置 → 后端中的 OCR 服务地址是否正常（可用功能测速功能检测）</li>
              <li>如果所有 OCR 端点都不可用，可以尝试手动输入验证码</li>
              <li>如果学校教务系统处于维护状态，OCR 服务返回的验证码图片可能不正确</li>
            </ol>
          </>
        ),
      },
      {
        q: '提示「登录失效」或「会话过期」？',
        a: (
          <>
            <p>教务系统的登录会话有有效期限制。Mini-HBUT 会在会话过期时自动尝试使用保存的密码重新登录。如果重登也失败：</p>
            <ol>
              <li>检查网络连接是否正常</li>
              <li>检查校园网/VPN 是否可用</li>
              <li>手动点击「重新登录」按钮</li>
              <li>如果学校修改了密码或账号状态变化，需要重新输入密码</li>
            </ol>
          </>
        ),
      },
      {
        q: '学习通登录后无法关联教务系统？',
        a: (
          <>
            <p>学习通登录会自动解析学号并尝试关联教务系统。如果失败：</p>
            <ol>
              <li>确认学习通账号已绑定学校</li>
              <li>确认学号是否正确（10 位数字）</li>
              <li>尝试使用融合门户登录方式代替</li>
            </ol>
          </>
        ),
      },
      {
        q: '扫码登录的二维码扫不了？',
        a: (
          <>
            <p>扫码登录需要用对应的客户端扫码：</p>
            <ul>
              <li>门户扫码：用学校融合门户 App 扫码</li>
              <li>学习通扫码：用超星学习通 App 扫码</li>
            </ul>
            <p>扫码后在手机端确认授权，Mini-HBUT 会自动检测登录状态。</p>
          </>
        ),
      },
      {
        q: '临时登录有什么限制？',
        a: (
          <>
            <p>
              通过门户扫码的临时登录（<code>portal_qr_temp</code>）：
            </p>
            <ul>
              <li>不保存密码，仅保持当前会话</li>
              <li>会话过期后需要重新扫码</li>
              <li>部分功能可能受限（如考试查询可能需要完整会话）</li>
              <li>适合在公共电脑上临时使用</li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: 'features',
    title: '功能使用问题',
    questions: [
      {
        q: '成绩/课表数据不是最新的？',
        a: (
          <>
            <p>Mini-HBUT 使用缓存机制减少重复请求：</p>
            <ul>
              <li>成绩/课表缓存 3 天，在缓存有效期内会使用缓存数据</li>
              <li>如需强制刷新，下拉页面或点击刷新按钮即可重新从教务系统获取</li>
              <li>后台静默检查会在后台自动比较最新数据与缓存</li>
              <li>如果教务系统正在维护，会显示离线缓存数据并标注&quot;离线&quot;</li>
            </ul>
          </>
        ),
      },
      {
        q: '电费查询显示查询失败？',
        a: (
          <>
            <p>电费查询涉及 SSO 单点登录和电费系统，故障原因可能是：</p>
            <ol>
              <li>未正确选择宿舍房间：首次使用需要通过「校区→楼栋→楼层→房间」级联选择器选择你的宿舍</li>
              <li>电费服务器临时不可用：应用会自动重试（默认 2 次），也可稍后手动重试</li>
              <li>SSO Token 过期：应用会自动尝试刷新 Token</li>
              <li>选择了错误的宿舍：修改宿舍选择后重新查询</li>
            </ol>
          </>
        ),
      },
      {
        q: '课表上的课程信息有误？',
        a: (
          <>
            <p>课表数据来自教务系统：</p>
            <ul>
              <li>如果教务系统更新了课表但应用显示旧数据，请手动刷新课表</li>
              <li>如果需要添加教务系统没有的课程（如辅修、社团活动），可使用「自定义课程」功能手动添加</li>
              <li>自定义课程按学期存储，与教务课程区分显示</li>
            </ul>
          </>
        ),
      },
      {
        q: '资料分享显示「连接失败」？',
        a: (
          <>
            <p>资料分享功能依赖 WebDAV 服务器：</p>
            <ul>
              <li>检查网络连接，WebDAV 服务可能需要校园网环境</li>
              <li>远程配置中的 WebDAV 地址可能已变更，等待管理员更新</li>
              <li>如果是自部署的 WebDAV，检查服务器是否正常运行</li>
            </ul>
          </>
        ),
      },
      {
        q: '全校课表查询没有结果？',
        a: (
          <>
            <p>全校课表查询需要正确的筛选条件：</p>
            <ul>
              <li>确认选择了正确的学年学期</li>
              <li>确认院系/专业/年级的选择组合有对应课程</li>
              <li>如果条件过于精确，尝试减少筛选条件</li>
              <li>数据来源于教务系统，在教务系统维护期间可能无法查询</li>
            </ul>
          </>
        ),
      },
      {
        q: 'AI 助手没有响应或出错？',
        a: (
          <>
            <p>AI 助手依赖远程 AI 服务：</p>
            <ul>
              <li>检查网络连接是否正常</li>
              <li>尝试切换其他 AI 模型（设置 → AI 模型列表中可选择）</li>
              <li>如果所有模型都无法使用，可能是 AI 服务暂时不可用</li>
              <li>AI 功能通过远程配置管理，模型列表可能随时更新</li>
            </ul>
          </>
        ),
      },
      {
        q: '导出课表 ICS 后日历应用无法识别？',
        a: (
          <>
            <p>ICS 文件导出注意事项：</p>
            <ul>
              <li>确保日历应用支持 .ics 格式（Google Calendar、Outlook、Apple Calendar 均支持）</li>
              <li>导出的 ICS 文件保存在应用缓存目录中</li>
              <li>在桌面端，文件会保存到指定的导出路径</li>
              <li>在移动端，可通过分享功能发送到其他应用</li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: 'install-update',
    title: '安装与更新问题',
    questions: [
      {
        q: 'Windows 安装时 SmartScreen 拦截？',
        a: (
          <>
            <p>这是因为安装包使用开源签名，Windows SmartScreen 对不常见的签名会发出警告：</p>
            <ol>
              <li>点击「更多信息」</li>
              <li>点击「仍要运行」</li>
              <li>应用本身不含恶意代码，可放心安装</li>
              <li>
                源代码完全开源，可自行审计：
                <a href="https://github.com/superdaobo/mini-hbut" target="_blank" rel="noopener noreferrer">
                  github.com/superdaobo/mini-hbut
                </a>
              </li>
            </ol>
          </>
        ),
      },
      {
        q: 'macOS 提示「无法验证开发者」？',
        a: (
          <>
            <p>解决方法：</p>
            <ol>
              <li>打开「系统设置」→「隐私与安全性」</li>
              <li>找到 Mini-HBUT 的提示，点击「仍要打开」</li>
              <li>
                或者在终端执行：<code>xattr -cr /Applications/Mini-HBUT.app</code>
              </li>
              <li>之后即可正常打开应用</li>
            </ol>
          </>
        ),
      },
      {
        q: 'Linux 启动报错？',
        a: (
          <>
            <p>常见原因和解决方法：</p>
            <ul>
              <li>
                缺少 WebKit2GTK：<code>sudo apt install libwebkit2gtk-4.1-0</code>
              </li>
              <li>
                AppImage 没有执行权限：<code>chmod +x Mini-HBUT_*.AppImage</code>
              </li>
              <li>
                DEB 包依赖缺失：<code>sudo apt-get install -f</code>
              </li>
            </ul>
          </>
        ),
      },
      {
        q: 'iOS 安装后打不开或闪退？',
        a: (
          <>
            <p>常见原因：</p>
            <ol>
              <li>证书未信任：设置 → 通用 → VPN 与设备管理 → 信任开发者证书</li>
              <li>证书过期：个人 Apple ID 签名有效期 7 天，需要续签</li>
              <li>使用了开发模式的 IPA：请下载最新 Release 版本</li>
              <li>LiveContainer 容器异常：尝试在 iLoader 中重新导入应用</li>
            </ol>
          </>
        ),
      },
      {
        q: 'Android 更新后数据会丢失吗？',
        a: (
          <>
            <p>不会。直接安装新版 APK 即可覆盖更新，所有本地数据（登录信息、缓存、设置）均会保留。</p>
            <p>如果云同步已启用，数据还会备份到云端，即使卸载重装也能恢复。</p>
          </>
        ),
      },
      {
        q: '提示「版本过低，请更新」？',
        a: (
          <>
            <p>这是服务端的强制更新策略，表示当前版本存在重要问题或不再兼容：</p>
            <ol>
              <li>按提示下载并安装最新版本</li>
              <li>桌面端点击更新提示可跳转下载页面</li>
              <li>移动端需要手动下载新版安装包</li>
            </ol>
          </>
        ),
      },
    ],
  },
  {
    id: 'network',
    title: '网络与连接问题',
    questions: [
      {
        q: '校内网络/VPN 下无法使用？',
        a: (
          <>
            <p>Mini-HBUT 需要访问学校教务系统，通常需要校园网环境：</p>
            <ul>
              <li>如果在校外，需要连接学校 VPN</li>
              <li>部分功能（如电费查询、一码通）可能需要额外的 SSO 认证</li>
              <li>检查 VPN 是否正确分流（教务系统域名需要走 VPN）</li>
            </ul>
          </>
        ),
      },
      {
        q: '「教务系统维护中」提示？',
        a: (
          <>
            <p>学校教务系统有维护时间（通常是深夜或考试周前后）：</p>
            <ul>
              <li>维护期间所有功能会自动切换到离线缓存模式</li>
              <li>显示上次缓存的数据，并标注「离线」</li>
              <li>具体维护时间以学校教务处通知为准</li>
              <li>维护结束后首次打开时会自动刷新数据</li>
            </ul>
          </>
        ),
      },
      {
        q: '数据加载很慢？',
        a: (
          <>
            <p>可能的原因和优化方法：</p>
            <ol>
              <li>网络状况差：检查网络连接质量</li>
              <li>服务器响应慢：使用「设置 → 功能测速」检查各服务延迟</li>
              <li>调大超时时间：设置 → 后端 → 请求超时（ms），适当增加超时</li>
              <li>启用缓存：确保没有频繁强制刷新</li>
              <li>CDN 节点问题：尝试切换字体/资源 CDN 线路</li>
            </ol>
          </>
        ),
      },
    ],
  },
  {
    id: 'notifications',
    title: '后台通知问题',
    questions: [
      {
        q: '设置了通知但收不到？',
        a: (
          <>
            <p>后台通知依赖系统权限和策略：</p>
            <ol>
              <li>确认已在通知设置中启用对应的通知类型（成绩/考试/电费）</li>
              <li>确认系统已授权 Mini-HBUT 发送通知</li>
              <li>Android 用户：检查省电策略，将 Mini-HBUT 设为「不受限制」</li>
              <li>华为/小米/OPPO/vivo 用户：在厂商的自启管理/后台管理中允许 Mini-HBUT</li>
              <li>检查通知间隔设置（最小 15 分钟）</li>
            </ol>
          </>
        ),
      },
      {
        q: '通知重复推送？',
        a: (
          <>
            <p>Mini-HBUT 使用签名去重机制防止重复推送。如果仍出现重复：</p>
            <ul>
              <li>可能是应用重启导致去重缓存清空</li>
              <li>确认只安装了一个 Mini-HBUT 版本</li>
              <li>检查是否同时在多台设备登录了相同账号</li>
            </ul>
          </>
        ),
      },
      {
        q: 'iOS 后台通知不准时？',
        a: (
          <>
            <p>iOS 对后台任务有严格限制：</p>
            <ul>
              <li>Background Fetch 的触发时间由系统智能调度，不保证准时</li>
              <li>系统会根据用户使用习惯和电量状态调整唤醒频率</li>
              <li>使用频率越高的 App，后台唤醒越频繁</li>
              <li>这是 iOS 系统限制，无法绕过</li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: 'data-privacy',
    title: '数据与隐私',
    questions: [
      {
        q: '我的密码安全吗？',
        a: (
          <>
            <p>Mini-HBUT 采取多重保护措施：</p>
            <ul>
              <li>密码仅保存在设备本地（localStorage/SQLite），不上传到任何服务器</li>
              <li>学习通登录密码使用 AES-128-CBC 加密传输</li>
              <li>云同步不包含密码数据</li>
              <li>所有网络请求走 HTTPS 加密</li>
              <li>源代码完全开源，密码处理逻辑可审计</li>
            </ul>
          </>
        ),
      },
      {
        q: '云同步会泄露我的数据吗？',
        a: (
          <>
            <p>云同步的安全设计：</p>
            <ul>
              <li>数据存储在 Cloudflare KV 中，通过学号标识</li>
              <li>上传/下载需要通过 challenge 认证</li>
              <li>同步的数据仅包含：课表、设置、自定义课程、成绩缓存</li>
              <li>不同步密码、身份敏感信息（身份证号等）</li>
              <li>你可以在设置中关闭云同步功能</li>
              <li>可以自行部署私有云同步服务</li>
            </ul>
          </>
        ),
      },
      {
        q: '如何清除所有本地数据？',
        a: (
          <>
            <p>清除方式：</p>
            <ul>
              <li>桌面端：卸载应用或删除应用数据目录</li>
              <li>Android：设置 → 应用 → Mini-HBUT → 清除数据</li>
              <li>iOS：删除应用（侧载应用的数据随应用删除）</li>
              <li>清除后需要重新登录，且本地缓存数据将丢失</li>
              <li>如果启用了云同步，重新登录后可恢复部分数据</li>
            </ul>
          </>
        ),
      },
      {
        q: 'HTTP Bridge 是否安全？',
        a: (
          <>
            <p>HTTP Bridge 的安全策略：</p>
            <ul>
              <li>仅监听 127.0.0.1（本机回环地址），不对外暴露</li>
              <li>只有本机运行的程序才能访问</li>
              <li>不建议将 Bridge 端口转发到公网</li>
              <li>如需外部集成，建议通过 NoneBot 等中间层添加鉴权</li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    id: 'platform',
    title: '平台相关问题',
    questions: [
      {
        q: '桌面端和移动端功能有什么区别？',
        a: (
          <>
            <p>功能差异：</p>
            <table>
              <thead>
                <tr>
                  <th>功能</th>
                  <th>桌面端 (Tauri)</th>
                  <th>移动端 (Capacitor)</th>
                </tr>
              </thead>
              <tbody>
                {platformComparisonRows.map(([feature, desktop, mobile]) => (
                  <tr key={feature}>
                    <td>{feature}</td>
                    <td>{desktop}</td>
                    <td>{mobile}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>HTTP Bridge 仅在桌面端可用，移动端所有功能通过原生 API 调用。</p>
          </>
        ),
      },
      {
        q: 'Android 和 iOS 功能有区别吗？',
        a: (
          <>
            <p>主要区别：</p>
            <ul>
              <li>iOS 后台任务受系统严格限制，不如 Android 灵活</li>
              <li>Android 支持开机自启后台任务</li>
              <li>iOS 需要侧载安装（SideStore/nb助手）</li>
              <li>Android 直接安装 APK 即可</li>
              <li>iOS 证书有有效期限制（7天或1年）</li>
              <li>核心学业查询功能两个平台完全一致</li>
            </ul>
          </>
        ),
      },
    ],
  },
];

export default function FAQ() {
  return (
    <>
      <DocHeader
        section="历史文档"
        title="常见问题"
        lead="使用 Mini-HBUT 过程中遇到问题？这里收集了用户最常遇到的问题和解决方案。"
      />

      <Callout tone="info" title="历史文档">
        本页为旧版常见问题，仅保留作参考，部分细节可能已与当前版本不一致。新版排错流程与最新故障说明请优先阅读{' '}
        <Link href="/docs/troubleshooting" className={calloutLinkCls}>
          故障排查
        </Link>
        。
      </Callout>

      {/* 快速导航 */}
      <nav aria-label="问题分类" className="not-prose my-6 flex flex-wrap gap-2">
        {faqSections.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            className="rounded-full border border-black/[0.08] bg-white px-3.5 py-1.5 text-[13.5px] text-ink-muted transition-colors hover:border-blue-600/30 hover:text-blue-600"
          >
            {section.title}
          </a>
        ))}
      </nav>

      {/* FAQ 内容 */}
      {faqSections.map((section) => (
        <DocSection key={section.id} id={section.id} title={section.title}>
          <div className="mt-5 space-y-2.5">
            {section.questions.map((item) => (
              <details
                key={item.q}
                className="group overflow-hidden rounded-md border border-black/[0.08] bg-white transition-colors open:border-black/15"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 text-[15.5px] font-medium leading-6 text-ink transition-colors hover:bg-black/[0.03] [&::-webkit-details-marker]:hidden">
                  <span>{item.q}</span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 group-open:rotate-180 group-open:text-blue-600"
                    strokeWidth={1.5}
                    aria-hidden
                  />
                </summary>
                <div className="space-y-2.5 border-t border-black/[0.08] px-4 py-4 text-[15px] leading-7">
                  {item.a}
                </div>
              </details>
            ))}
          </div>
        </DocSection>
      ))}

      {/* 反馈入口 */}
      <DocSection id="feedback" title="没找到你的问题？">
        <p>如果以上内容无法解决你的问题，你可以通过以下方式反馈：</p>
        <DocCardGrid cols={3}>
          <DocCard title="问题反馈表" href="https://docs.qq.com/sheet/DQkdvWHJxQ3RwWlB4?tab=BB08J2">
            通过在线表格提交问题
          </DocCard>
          <DocCard title="GitHub Issues" href="https://github.com/superdaobo/mini-hbut/issues">
            在 GitHub 上提交 Bug 或建议
          </DocCard>
          <DocCard title="应用内反馈">在应用「我的 → 反馈」中提交</DocCard>
        </DocCardGrid>
        <Callout tone="tip" title="反馈建议">
          提交问题时，请一并提供：你的系统平台、应用版本号、问题的详细描述和复现步骤。可以在设置 → 调试中复制日志一起提交，有助于快速定位问题。
        </Callout>
      </DocSection>
    </>
  );
}
