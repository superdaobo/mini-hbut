import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const locateFlow: string[] = [
  '先看影响范围：若仅单个模块空白，优先下拉刷新或核对顶部学期/周次/寝室筛选；若多个教务模块同时展示顶部「离线模式横幅（含上次同步时间 sync_time）」，通常是校园教务夜间例行维护或当前设备处于弱网，本地缓存会自动兜底，无需卸载或清空数据。',
  '再做一键链路测速：进入「我的 → 设置中心 → 调试」，点击并发网络测速，3 秒内即可定位是学校源站（融合门户 / 教务 / 超星 / 一码通）不可达，还是 OCR / 云同步辅助节点超时。',
  '最后携带脱敏日志反馈：进入「我的 → 意见反馈」，点击「复制最近 error」（或从调试日志筛选 Warn / Error），连同系统平台、客户端版本号与复现步骤一并提交，切勿在公开群聊直接粘贴含 Cookie 或 Token 的原始抓包。',
];

const installIssues: Array<{ term: string; desc: string }> = [
  {
    term: 'iOS / iPadOS 功能不全或侧载过期',
    desc: `首选前往 Apple App Store（ID：${PRODUCT_FACTS.appStoreId}）或官方 TestFlight 安装，永久告别个人证书每 7 天过期闪退。注意：商店合规版在未登录或演示账号下会默认隐藏推荐应用、游乐场、学习通与一码通，使用本人真实学号/工号登录后即会自动完整显示。`,
  },
  {
    term: 'Android 无法覆盖安装或收不到推送',
    desc: '升级新版 APK 时请保持同一官方签名渠道直接覆盖安装；若提示签名冲突需先备份云同步后重装。若锁屏后收不到出分或电费提醒，请在系统设置中开启 Mini-HBUT「自启动」并将省电策略设为「无限制」。',
  },
  {
    term: 'Windows SmartScreen 拦截或白屏',
    desc: '首次运行安装器若遇蓝框未知发布者提示，核对来自官网或官方 GitHub Release 后点击「更多信息 → 仍要运行」。若启动后窗口纯白，请检查系统 Microsoft Edge WebView2 Runtime 是否被精简工具误删。',
  },
  {
    term: 'macOS 提示无法验证开发者 / 已损坏',
    desc: '拖入 Applications 后首次打开若被 Gatekeeper 拦截，前往「系统设置 → 隐私与安全性」底部点击「仍要打开」；若提示已损坏可在终端执行 xattr -cr /Applications/Mini-HBUT.app 移除下载隔离标记。',
  },
  {
    term: 'Linux 启动缺少动态库',
    desc: 'Linux 正式版仅发布便携式 .AppImage 包（无 .deb 包）。请先执行 chmod +x Mini-HBUT_*.AppImage 赋予执行权限；Ubuntu / Debian 24.04+ 若报错缺库，请安装 libwebkit2gtk-4.1-0 与 libayatana-appindicator3-1。',
  },
];

const authAndNetworkIssues: Array<{ term: string; desc: string }> = [
  {
    term: '9 位学号或教职工工号登录报错',
    desc: '客户端已全面支持 10 位本科生学号与 9 位研究生学号直接登录；教职工使用工号登录前，请先在登录页顶部将身份开关切换至「教师端」（教师端统一走融合门户认证，不支持超星手机号入口）。',
  },
  {
    term: '图形验证码连续识别失败',
    desc: `验证码 OCR 已接入 backend.groups 主备双域自动故障转移（${ENDPOINT_FACTS.primaryBackend} ↔ ${ENDPOINT_FACTS.fallbackBackend}）。若遇学校教务返回空白图或极端扭曲验证码，点击图片手动刷新并手工输入一次即可通过。`,
  },
  {
    term: '校园网未认证劫持与证书兼容探测',
    desc: '连上宿舍网或 HBUT-WLAN 但尚未完成深澜/锐捷认证时，HTTPS 请求可能被网关重定向而触发 TLS 证书校验异常。客户端内置证书兼容探测模块（cert_probe.rs），检测到网关拦截时会明确提示先前往「我的 → 校园网认证」完成一键上线。',
  },
  {
    term: '会话静默续期失败与扫码临时态',
    desc: '正常密码登录后，Cookie 过期会由 Rust 内核读取系统 Keyring / AndroidKeyStore 自动静默重登；仅当你在学校门户修改了密码、账号被保护性锁定，或使用的是不保存凭据的「扫码临时登录（portal_qr_temp）」时，才需手动重新验证。',
  },
];

const runtimeAndSyncIssues: Array<{ term: string; desc: string }> = [
  {
    term: `唤醒后本地桥接断连自愈（${PORT_FACTS.httpBridgeOrigin}）`,
    desc: `全平台默认通过本机回环 ${PORT_FACTS.httpBridgeOrigin} 承载高频业务路由。当手机长时间后台挂起或笔记本合盖睡眠唤醒导致本地套接字短暂失效时，前端适配器（axios_adapter.ts / native.ts）会自动调用 ensure_http_bridge 重新拉起监听线程并无感重放请求；若极端端口冲突，可通过环境变量 ${PORT_FACTS.httpBridgePortEnvVar} 调整端口。`,
  },
  {
    term: '离线模式横幅与数据不是最新',
    desc: '页面顶部出现离线横幅或标注「更新于 sync_time」代表当前展示的是 SQLite 本地持久快照（如教务系统每晚例行关机维护时段）。待网络恢复后下拉刷新，或切换一次学期即可强制回源更新。',
  },
  {
    term: '图书馆选座提示需要验证码',
    desc: '静音仓与研讨室可在原生「图书馆预约」模块直接提交；但超星「座位快速预约」强制校验真人点击行为验证码（cxCaptcha），请直接从首页打开姊妹入口「预约（内嵌官方页）」完成点击选座。',
  },
  {
    term: '云同步提示冷却（Cooldown）或 401',
    desc: '为保护边缘网关配额，短时间内连续点击上传/下载会触发冷却倒计时提示，稍等片刻即可；遇到 401 挑战过期时传输层会自动重取 x-cloud-sync-challenge 重试一次。',
  },
];

const diagnosticScripts: ReadonlyArray<readonly [cmd: string, purpose: string]> = [
  [
    'node apps/client/scripts/run_tauri_debug_dev.mjs',
    `启动客户端联调环境：自动探测 Vite 默认开发端口 ${PORT_FACTS.clientViteDev}（可通过 ${PORT_FACTS.clientViteEnvVar} 覆盖）与本地 Bridge ${PORT_FACTS.httpBridgePort} 状态。`,
  ],
  [
    'node scripts/debug_capture_ui.mjs',
    '仓库根级 UI 自动化取证脚本：配合调试令牌驱动客户端导航指定视图并截取页面快照。',
  ],
  [
    'node apps/client/scripts/test_bridge_http_contract.mjs',
    `回归验证全平台 ${PORT_FACTS.httpBridgeOrigin} 本地 HTTP Bridge 鉴权头与路由响应契约。`,
  ],
  [
    'node apps/client/scripts/test_debug_bridge_contract.mjs',
    '启动本地 Mock 服务验证调试桥接接口、Bearer 鉴权拦截与错误码格式。',
  ],
  [
    'node apps/client/scripts/test_more_module_bridge.mjs',
    `联调动态模块 catalog、Ed25519 清单、bundle.zip 解包与 ${PORT_FACTS.moduleContentOrigin} 沙箱预览链路。`,
  ],
  [
    'node apps/client/scripts/sync_tauri_command_grants.mjs',
    '自动扫描 Rust #[tauri::command] 并同步刷新 capabilities/main.json 细粒度命令白名单。',
  ],
  [
    'node apps/client/scripts/check_god_files.mjs',
    '代码体积健康门禁：拦截超过 1000 行上限的超大型前端/后端源码文件。',
  ],
  [
    'node apps/client/scripts/check-frontend-safety.mjs',
    '前端安全静态扫描：拦截裸调未受控外部域、日志打印敏感凭据与 CJK 控制台污染。',
  ],
  [
    'node apps/client/scripts/check_dist_boundary.mjs',
    '构建产物边界门禁：确保大型外部静态目录或未授权文件不会误打入客户端安装包。',
  ],
  [
    'node scripts/guard_sensitive_uploads.mjs',
    'Git 提交与 CI 敏感信息守卫（SecretGuard）：扫描私钥、JWT、API Key 与真实凭据特征。',
  ],
];

export default function Troubleshooting() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="故障排查与诊断手册"
        lead={`本页汇总 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）从五平台安装、学号/工号登录、校园网证书探测、全链路离线横幅、睡眠唤醒桥接自愈到开发者自动化诊断脚本的完整排障路径。`}
      />

      <DocSection id="quick-locate" title="三步快速定位法">
        <Steps items={locateFlow} />
      </DocSection>

      <DocSection id="install-startup" title="安装、商店可见性与启动问题">
        <DefinitionList items={installIssues} />
      </DocSection>

      <DocSection id="auth-and-network" title="登录、验证码与校园网证书排查">
        <DefinitionList items={authAndNetworkIssues} />
      </DocSection>

      <DocSection id="runtime-bridge-and-sync" title="离线横幅、本地桥接自愈与功能常见问题">
        <DefinitionList items={runtimeAndSyncIssues} />
        <Callout tone="warn" title="反馈问题前的数据脱敏提醒">
          复制调试日志或录制屏幕提交 GitHub Issue / 反馈表前，请务必确认内容中未暴露个人明文密码、<code>Authorization</code> 请求头、会话 <code>Cookie</code> 或一卡通付款二维码。
        </Callout>
      </DocSection>

      <DocSection id="dev-diagnostic-scripts" title="开发者诊断与质量门禁脚本速查">
        <p>
          进行本地二次开发或复现底层问题时，请在仓库根目录下运行以下脚本（注意区分根级 <code>scripts/</code> 与客户端子工程 <code>apps/client/scripts/</code> 前缀）：
        </p>
        <table>
          <thead>
            <tr>
              <th>标准执行命令（仓库根目录下）</th>
              <th>诊断与门禁职责</th>
            </tr>
          </thead>
          <tbody>
            {diagnosticScripts.map(([cmd, purpose]) => (
              <tr key={cmd}>
                <td>
                  <code>{cmd}</code>
                </td>
                <td>{purpose}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="source-evidence" title="核心排障机制源码索引">
        <ul>
          <li>
            <strong>离线降级与教务维护识别</strong>：<code>apps/client/src/utils/api.ts</code>、<code>apps/client/src/utils/axios_adapter.ts</code>、<code>apps/client/src/platform/native.ts</code>。
          </li>
          <li>
            <strong>本地 HTTP Bridge 监听自愈与校内证书探测</strong>：<code>apps/client/src-tauri/src/http_server/mod.rs</code>、<code>apps/client/src-tauri/src/http_server/listener.rs</code>、<code>apps/client/src-tauri/src/modules/cert_probe.rs</code>。
          </li>
          <li>
            <strong>调试日志采集与最近错误提取</strong>：<code>apps/client/src/utils/debug_logger.ts</code>、<code>apps/client/src/components/SettingsView.vue</code>、<code>apps/client/src/components/FeedbackView.vue</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="常见问题 FAQ 汇总" href="/docs/faq">
          按七大场景快速浏览简明一问一答速查列表。
        </DocCard>
        <DocCard title="设置与数据管理" href="/docs/settings-data">
          了解网络测速面板、加密云同步与内存加密数据库备份操作。
        </DocCard>
        <DocCard title="安全与隐私白皮书" href="/docs/security-privacy">
          深入了解系统密钥环隔离、双端口沙箱与 SecretGuard 防护体系。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
