import { Fragment } from 'react';
import Link from 'next/link';
import { Callout, CodeBlock, DocHeader, DocSection } from '@/components/docs/Doc';

const calloutLinkCls =
  'text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600';
const calloutCodeCls = 'font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]';

const techStack: ReadonlyArray<{ title: string; items: readonly string[] }> = [
  {
    title: '前端',
    items: ['Vue 3 + TypeScript + Composition API', 'Vite 构建工具（端口 1420）', 'Vant 4 UI 组件库', 'Pinia 状态管理', '自定义 CSS 变量主题系统'],
  },
  {
    title: '桌面后端（Tauri 2.x）',
    items: ['Rust + Tokio 异步运行时', 'reqwest HTTP 客户端', 'scraper HTML 解析器', 'SQLite 本地数据库', '本地 HTTP Bridge（127.0.0.1:4399）'],
  },
  {
    title: '移动端（Capacitor 6.x）',
    items: ['Android: Gradle + WebView', 'iOS: Xcode + WKWebView', 'Background Fetch 后台任务', 'Local Notifications 本地通知', 'Preferences 持久化存储'],
  },
  {
    title: '云服务',
    items: ['Cloudflare Workers 云同步', 'Cloudflare KV 数据存储', 'GitHub Actions CI/CD', 'jsDelivr / unpkg CDN', 'GitCode 远程配置托管'],
  },
];

const architectureDiagram = `┌─────────────────────────────────────────────────────────────┐
│                        用户界面 (Vue 3)                       │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐       │
│  │ 成绩查询  │ │ 课表管理  │ │ 考试安排  │ │  ...更多  │       │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘       │
│       └────────────┼────────────┼────────────┘              │
│                    ▼                                         │
│          ┌──────────────────┐                                │
│          │  平台桥接层        │                                │
│          │  (src/platform/)  │                                │
│          └───┬──────┬───┬───┘                                │
└──────────────┼──────┼───┼───────────────────────────────────┘
               │      │   │
    ┌──────────▼──┐ ┌─▼───▼──────┐ ┌────────────┐
    │  Tauri 2.x  │ │ Capacitor  │ │  Web 模式   │
    │  (Rust)     │ │ (Native)   │ │ (Browser)  │
    │             │ │            │ │            │
    │ • HTTP客户端 │ │ • Native   │ │ • Fetch    │
    │ • SQLite    │ │   Plugins  │ │ • IndexedDB│
    │ • Bridge    │ │ • BGFetch  │ │            │
    └──────┬──────┘ └─────┬──────┘ └─────┬──────┘
           │              │              │
           ▼              ▼              ▼
    ┌──────────────────────────────────────────┐
    │          教务系统 / 电费系统 / ...          │
    │         (学校内网服务)                      │
    └──────────────────────────────────────────┘
           │
    ┌──────▼──────────────────────────────────┐
    │          云服务层                          │
    │  • Cloudflare Workers (云同步)            │
    │  • OCR 服务 (验证码识别)                   │
    │  • 远程配置 (GitCode/GitHub)              │
    │  • CDN (jsDelivr/unpkg)                  │
    └─────────────────────────────────────────┘`;

const runtimeDetection = `// 检测优先级
1. window.__TAURI__     → 'tauri'     (桌面端)
2. window.Capacitor     → 'capacitor' (移动端)
3. 其他                  → 'web'       (浏览器)`;

const capabilityRows: ReadonlyArray<readonly [string, string, string, string]> = [
  ['打开链接', 'Tauri Shell Plugin', 'Capacitor Browser', 'window.open'],
  ['发送通知', 'Tauri Notification', 'LocalNotifications', 'Notification API'],
  ['HTTP 请求', 'Rust reqwest', 'Capacitor HTTP', 'Fetch API'],
  ['屏幕常亮', '不支持', 'KeepAwake Plugin', '不支持'],
  ['文件操作', 'Tauri FS Plugin', 'Capacitor Filesystem', 'IndexedDB'],
  ['分享', '不支持', 'Capacitor Share', '不支持'],
];

const casFlow = `客户端                    教务系统                  OCR 服务
  │                         │                         │
  │  1. GET 登录页面         │                         │
  │ ─────────────────────▶  │                         │
  │  2. 返回HTML+验证码图片  │                         │
  │ ◀─────────────────────  │                         │
  │                         │                         │
  │  3. 发送验证码图片(base64)│                         │
  │ ──────────────────────────────────────────────▶   │
  │  4. 返回识别结果         │                         │
  │ ◀──────────────────────────────────────────────   │
  │                         │                         │
  │  5. POST 登录请求        │                         │
  │    (账号+密码+验证码)     │                         │
  │ ─────────────────────▶  │                         │
  │  6. 返回Cookie/重定向    │                         │
  │ ◀─────────────────────  │                         │
  │                         │                         │
  │  7. 保存Cookie到本地     │                         │
  │  8. 获取最新成绩/课表    │                         │
  │ ─────────────────────▶  │                         │`;

const qrFlow = `1. qr_init_login()     → 获取二维码  → 显示在页面上
2. qr_check_status()   → 轮询状态    → 等待用户扫码确认
3. qr_confirm_login()  → 确认登录    → 获取 Cookie → 进入首页`;

const threeLayerFlow = `用户请求
    │
    ▼
┌──────────────┐  命中    ┌────────────┐
│  检查前端缓存  │────────▶│  返回缓存数据 │
│  (localStorage)│        │  (标注来源)   │
└──────┬───────┘  未命中   └────────────┘
       │
       ▼
┌──────────────┐  成功    ┌─────────────┐
│  网络请求      │────────▶│  更新缓存     │
│  (API/Bridge)  │        │  返回新数据    │
└──────┬───────┘  失败    └─────────────┘
       │
       ▼
┌──────────────┐  有数据   ┌─────────────┐
│  检查后端缓存  │────────▶│  返回离线数据  │
│  (SQLite)     │         │  标注"离线"    │
└──────┬───────┘  无数据   └─────────────┘
       │
       ▼
┌──────────────┐
│  显示错误提示  │
└──────────────┘`;

const ttlRows: ReadonlyArray<readonly [string, string, string, string]> = [
  ['SHORT_TTL', '30 秒', '排名、实时余额', 'ranking:'],
  ['DEFAULT_TTL', '5 分钟', '常规查询', '默认'],
  ['LONG_TTL', '3 天', '成绩、课表、考试', 'grades: / schedule: / exams:'],
  ['EXTRA_LONG_TTL', '7 天', '校历、培养方案', 'calendar: / academic:'],
];

const bridgeDiagram = `┌──────────┐    /api/v2/*     ┌──────────┐    /bridge/*    ┌──────────────┐
│ Vue 前端  │ ──────────────▶ │ Vite Dev │ ────────────▶ │ Rust HTTP    │
│ (组件)    │                 │ Server   │               │ Bridge       │
│           │ ◀────────────── │ :1420    │ ◀──────────── │ :4399        │
└──────────┘    JSON 响应      └──────────┘    JSON 响应   └──────┬───────┘
                                                                  │
                                              ┌───────────────────┘
                                              │
                               ┌──────────────▼──────────────┐
                               │     Rust HTTP Client          │
                               │  • 教务系统请求                │
                               │  • 电费系统 SSO               │
                               │  • 一卡通/图书馆 API          │
                               │  • SQLite 读写               │
                               └──────────────────────────────┘`;

const apiResponseType = `interface ApiResponse<T> {
  success: boolean;       // 请求是否成功
  data: T | null;         // 返回数据（成功时）
  error: {                // 错误信息（失败时）
    kind: string;         // 错误类型
    message: string;      // 错误描述
  } | null;
  time: string;           // 服务端时间戳
}`;

const commandGroups: ReadonlyArray<{ group: string; commands: readonly string[] }> = [
  {
    group: '认证',
    commands: [
      'get_login_page - 获取登录页面HTML',
      'portal_qr_init_login - 门户扫码初始化',
      'portal_qr_check_status - 门户扫码状态检查',
      'portal_qr_confirm_login - 门户扫码确认',
      'chaoxing_qr_init_login - 学习通扫码初始化',
      'chaoxing_qr_check_status - 学习通扫码状态',
      'chaoxing_qr_confirm_login - 学习通扫码确认',
      'chaoxing_password_login - 学习通密码登录',
    ],
  },
  {
    group: '学业数据',
    commands: [
      'sync_grades - 从教务系统同步成绩',
      'get_grades_local - 获取本地缓存成绩',
      'sync_schedule - 从教务系统同步课表',
      'get_schedule_local - 获取本地缓存课表',
      'fetch_exams - 查询考试安排',
      'fetch_ranking - 查询绩点排名',
      'fetch_student_info - 获取学生信息',
      'fetch_qxzkb_list - 查询全校课表',
    ],
  },
  {
    group: '校园生活',
    commands: [
      'electricity_query_location - 查询电费房间',
      'electricity_query_account - 查询电费余额',
      'fetch_transaction_history - 查询交易记录',
      'fetch_classrooms - 查询空教室',
      'search_library_books - 搜索图书馆藏',
    ],
  },
  {
    group: '文件与导出',
    commands: [
      'export_schedule_calendar - 导出课表为ICS',
      'cache_remote_image - 缓存远程图片',
      'save_export_file - 保存导出文件',
      'resource_share_fetch_file_payload_native - 获取共享文件',
    ],
  },
  {
    group: '其他',
    commands: ['hbut_ai_chat - AI 对话', 'campus_code_qrcode - 生成校园码', 'campus_code_order_status - 查询订单状态'],
  },
];

const backgroundFetchRows: ReadonlyArray<readonly [string, string, string]> = [
  ['minimumFetchInterval', '15 分钟', '系统允许的最小检查间隔'],
  ['stopOnTerminate', 'false', '应用被杀后继续运行后台任务'],
  ['startOnBoot', 'true', '开机后自动启动后台任务'],
  ['enableHeadless', 'true', '支持无界面后台执行'],
];

const backgroundChecks = `后台唤醒
    │
    ├─▶ 检查新成绩  → 比较本地缓存 → 有新成绩 → 推送通知
    │
    ├─▶ 检查考试    → 解析日期    → 明天有考试 → 推送提醒
    │
    ├─▶ 检查电费    → 查询余额    → 低于10度  → 推送告警
    │
    └─▶ 刷新课表    → 同步数据    → 更新缓存`;

const cloudSyncDiagram = `客户端                     中转服务                  Cloudflare
(Mini-HBUT)               (OCR Service)             Workers + KV
    │                          │                         │
    │  POST /api/cloud-sync    │                         │
    │  {action, student_id,    │                         │
    │   secret_ref, payload}   │                         │
    │ ────────────────────▶    │                         │
    │                          │  POST /sync/upload      │
    │                          │  Authorization: Bearer  │
    │                          │ ──────────────────────▶ │
    │                          │                         │ KV.put(sync:{id})
    │                          │  ◀────────────────────  │
    │  ◀────────────────────   │                         │
    │                          │                         │`;

const syncPayload = `{
  "student_id": "2023123456",
  "updated_at": "2026-03-10T12:00:00.000Z",
  "reason": "auto_login",          // 同步原因
  "device_id": "xxxxx-xxxxx",      // 设备标识
  "client_time": 1741622400000,     // 客户端时间戳
  "payload": {
    "settings": { ... },           // 应用/UI/字体/登录设置
    "custom_courses": { ... },     // 自定义课程（按学期）
    "academic": { ... }            // 成绩/排名/课表缓存
  }
}`;

const cdnRows: ReadonlyArray<readonly [string, string, string, string]> = [
  ['pdf.js', 'PDF 文件在线预览', '首次打开 PDF 文件', 'IndexedDB'],
  ['xgplayer', '视频播放', '首次播放视频文件', 'IndexedDB'],
  ['KaTeX', '数学公式渲染', '首次使用 AI 对话', 'IndexedDB'],
  ['marked-katex', 'Markdown + LaTeX', '首次使用 AI 对话', 'IndexedDB'],
  ['得意黑字体', '中文装饰字体', '用户选择并下载', 'IndexedDB'],
];

const projectTree = `Mini-HBUT/（仓库根）
├── apps/client/                  # 客户端（Vue 前端 + Tauri/Capacitor）
│   ├── src/                      #   Vue 前端源码
│   │   ├── App.vue               #   主应用组件（路由 + 导航）
│   │   ├── main.ts               #   应用入口
│   │   ├── components/           #   30+ 业务组件
│   │   │   ├── Dashboard.vue     #     首页仪表盘
│   │   │   ├── GradeView.vue     #     成绩查询
│   │   │   ├── ScheduleView.vue  #     课表管理
│   │   │   ├── LoginV3.vue       #     登录页面
│   │   │   ├── SettingsView.vue  #     设置中心
│   │   │   └── ...
│   │   ├── utils/                #   工具函数库
│   │   │   ├── api.js            #     API 封装 + 缓存
│   │   │   ├── app_settings.ts   #     应用设置管理
│   │   │   ├── remote_config.js  #     远程配置
│   │   │   ├── cloud_sync.js     #     云同步
│   │   │   ├── background_fetch.js #   后台任务
│   │   │   ├── font_settings.ts  #     字体系统
│   │   │   ├── updater.js        #     版本更新
│   │   │   └── ...
│   │   ├── platform/             #   平台桥接层
│   │   │   ├── types.ts          #     能力接口定义
│   │   │   ├── native.ts         #     原生能力封装
│   │   │   ├── runtime.ts        #     运行时检测
│   │   │   └── adapters/         #     平台适配器
│   │   ├── config/               #   UI 配置
│   │   └── styles/               #   样式文件
│   │
│   ├── src-tauri/                #   Rust 后端
│   │   ├── src/
│   │   │   ├── lib.rs            #     命令入口 + 启动逻辑
│   │   │   ├── http_client/      #     网络请求模块
│   │   │   ├── http_server.rs    #     HTTP Bridge 服务
│   │   │   └── db.rs             #     SQLite 数据库
│   │   ├── tauri.conf.json       #   Tauri 配置
│   │   └── Cargo.toml            #   Rust 依赖
│   │
│   ├── android/                  #   Capacitor Android 工程
│   ├── ios/                      #   Capacitor iOS 工程
│   ├── public/                   #   静态资源
│   │   └── dormitory_data.json   #     宿舍楼层数据
│   └── remote_config.json        #   远程配置示例
└── cloudflare/worker/            #   云同步 Worker`;

export default function Technical() {
  return (
    <>
      <DocHeader
        section="历史文档"
        title="技术原理"
        lead="深入了解 Mini-HBUT 的架构设计、数据流、跨平台实现机制和核心技术方案。"
      />

      <Callout tone="info" title="历史文档">
        本页为旧版技术原理，保留历史架构解释仅供参考，部分细节可能已与当前源码不一致。新版实现路径请优先阅读{' '}
        <Link href="/docs/architecture" className={calloutLinkCls}>
          架构与数据流
        </Link>{' '}
        与{' '}
        <Link href="/docs/platform-tauri" className={calloutLinkCls}>
          平台与 Tauri
        </Link>
        。
      </Callout>

      <DocSection id="architecture" title="整体架构">
        <h3>技术栈总览</h3>
        {techStack.map((group) => (
          <Fragment key={group.title}>
            <h4>{group.title}</h4>
            <ul>
              {group.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Fragment>
        ))}
        <h3>架构图</h3>
        <CodeBlock code={architectureDiagram} />
      </DocSection>

      <DocSection id="platform-bridge" title="跨平台桥接机制">
        <p>
          Mini-HBUT 的核心设计原则是<strong>「一套前端代码，多平台运行」</strong>。通过平台桥接层（
          <code>src/platform/</code>），前端组件无需关心底层运行环境，所有平台差异在桥接层统一抽象。
        </p>
        <h3>运行时检测</h3>
        <p>
          <code>src/platform/runtime.ts</code> 负责在启动时自动检测当前运行平台：
        </p>
        <CodeBlock code={runtimeDetection} />
        <h3>能力抽象</h3>
        <p>
          <code>src/platform/types.ts</code> 定义了统一的能力接口，每个平台有对应的适配器实现：
        </p>
        <table>
          <thead>
            <tr>
              <th>能力</th>
              <th>Tauri 实现</th>
              <th>Capacitor 实现</th>
              <th>Web 实现</th>
            </tr>
          </thead>
          <tbody>
            {capabilityRows.map(([capability, tauriImpl, capacitorImpl, webImpl]) => (
              <tr key={capability}>
                <td className="whitespace-nowrap">
                  <strong>{capability}</strong>
                </td>
                <td>{tauriImpl}</td>
                <td>{capacitorImpl}</td>
                <td>{webImpl}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Callout tone="info" title="设计规范">
          页面层组件不直接调用 <code className={calloutCodeCls}>@tauri-apps/api</code> 或{' '}
          <code className={calloutCodeCls}>@capacitor/*</code>，而是统一通过{' '}
          <code className={calloutCodeCls}>src/platform/</code> 暴露的接口调用。新增原生能力必须先在{' '}
          <code className={calloutCodeCls}>types.ts</code> 中定义接口，再在各适配器中实现。
        </Callout>
      </DocSection>

      <DocSection id="auth-session" title="登录与会话管理">
        <h3>CAS 登录流程</h3>
        <p>新融合门户使用 CAS 单点登录协议，完整流程如下：</p>
        <CodeBlock code={casFlow} />
        <h3>会话恢复策略</h3>
        <p>应用启动时会按以下优先级恢复登录状态：</p>
        <ol>
          <li>
            <strong>本地 Cookie 恢复：</strong>尝试使用本地存储的 Cookie 直接访问教务系统，如果 Cookie 仍有效则直接进入。
          </li>
          <li>
            <strong>最新会话恢复：</strong>如果 Cookie 失效，尝试读取最近一次会话的凭据重新建立连接。
          </li>
          <li>
            <strong>自动重登：</strong>如果保存了密码（非加密临时登录），使用保存的密码自动完成登录流程。
          </li>
          <li>
            <strong>引导登录：</strong>如果以上都失败，展示登录页面让用户手动登录。
          </li>
        </ol>
        <h3>学习通登录</h3>
        <p>学习通登录使用超星教育平台 API：</p>
        <ul>
          <li>
            密码使用 <strong>AES-128-CBC</strong> 加密后传输。
          </li>
          <li>登录成功后通过 SSO 关联到学校教务系统。</li>
          <li>学号解析策略：payload 解析 → 缓存读取 → API 查询 → 降级处理。</li>
        </ul>
        <h3>扫码登录</h3>
        <p>扫码登录流程（门户/学习通通用）：</p>
        <CodeBlock code={qrFlow} />
      </DocSection>

      <DocSection id="data-flow" title="数据流与缓存">
        <h3>请求-缓存-降级 三层策略</h3>
        <p>Mini-HBUT 所有数据请求遵循统一的三层策略：</p>
        <CodeBlock code={threeLayerFlow} />
        <h3>缓存 TTL 策略</h3>
        <table>
          <thead>
            <tr>
              <th>缓存级别</th>
              <th>TTL</th>
              <th>适用场景</th>
              <th>缓存键前缀</th>
            </tr>
          </thead>
          <tbody>
            {ttlRows.map((row) => (
              <tr key={row[0]}>
                <td>
                  <code>{row[0]}</code>
                </td>
                <td>{row[1]}</td>
                <td>{row[2]}</td>
                <td>{row[3]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>缓存容量限制</h3>
        <ul>
          <li>
            前端 localStorage 缓存：最多 <strong>220</strong> 个条目。
          </li>
          <li>
            单个缓存值大小限制：<strong>180KB</strong>（超过则不缓存）。
          </li>
          <li>超出容量时自动淘汰最早过期的缓存条目。</li>
          <li>后端 SQLite 缓存无条目限制，但会定期清理过期数据。</li>
        </ul>
        <h3>JWXT 维护模式检测</h3>
        <p>当教务系统（JWXT）返回维护页面或特定状态码时，前端自动进入维护模式：</p>
        <ul>
          <li>所有查询自动回退到离线缓存。</li>
          <li>页面顶部显示维护提示横幅。</li>
          <li>维护结束后首次请求成功会自动退出维护模式。</li>
        </ul>
      </DocSection>

      <DocSection id="http-bridge" title="HTTP Bridge 原理">
        <p>
          Tauri 桌面端在启动时会在本地开启一个 HTTP 服务器（<code>127.0.0.1:4399</code>），称为 HTTP Bridge。前端通过 Vite
          反向代理将 <code>/bridge</code> 路径转发到此服务。
        </p>
        <h3>工作原理</h3>
        <CodeBlock code={bridgeDiagram} />
        <h3>统一响应格式</h3>
        <CodeBlock code={apiResponseType} lang="ts" />
        <h3>安全边界</h3>
        <ul>
          <li>
            仅监听 <code>127.0.0.1</code>，不接受外部连接。
          </li>
          <li>
            不开放 <code>0.0.0.0</code> 绑定。
          </li>
          <li>Cookie 和凭据仅保存在本地，不通过 Bridge 暴露。</li>
          <li>外部程序（如 NoneBot）通过 Bridge 调用时，应自行添加鉴权层。</li>
        </ul>
      </DocSection>

      <DocSection id="tauri-commands" title="Tauri Commands（Rust 指令）">
        <p>
          所有 Tauri Commands 定义在 <code>apps/client/src-tauri/src/lib.rs</code> 中，前端通过{' '}
          <code>@tauri-apps/api</code> 的 <code>invoke()</code> 方法直接调用。
        </p>
        <h3>指令分组</h3>
        {commandGroups.map((group) => (
          <Fragment key={group.group}>
            <h4>{group.group}</h4>
            <ul>
              {group.commands.map((cmd) => {
                const sep = cmd.indexOf(' - ');
                const name = sep >= 0 ? cmd.slice(0, sep) : cmd;
                const desc = sep >= 0 ? cmd.slice(sep) : '';
                return (
                  <li key={cmd}>
                    <code>{name}</code>
                    {desc}
                  </li>
                );
              })}
            </ul>
          </Fragment>
        ))}
      </DocSection>

      <DocSection id="background-tasks" title="后台任务机制">
        <h3>桌面端（Tauri）</h3>
        <p>
          桌面端在应用启动时执行一次全量检查，此后按照用户设置的间隔定期轮询。检查逻辑运行在 Rust 后端的 Tokio 异步任务中。
        </p>
        <h3>移动端（Capacitor）</h3>
        <p>
          移动端使用 <code>@transistorsoft/capacitor-background-fetch</code> 插件实现后台任务。
        </p>
        <table>
          <thead>
            <tr>
              <th>配置项</th>
              <th>值</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {backgroundFetchRows.map((row) => (
              <tr key={row[0]}>
                <td>
                  <code>{row[0]}</code>
                </td>
                <td>{row[1]}</td>
                <td>{row[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>后台检查项</h3>
        <CodeBlock code={backgroundChecks} />
        <h3>通知去重</h3>
        <p>
          每条通知根据内容生成签名（hash），已推送的签名记录在本地。同一签名的通知在一个周期内不会重复推送，避免用户被反复打扰。
        </p>
      </DocSection>

      <DocSection id="cloud-sync-tech" title="云同步原理">
        <h3>架构</h3>
        <CodeBlock code={cloudSyncDiagram} />
        <h3>为什么需要中转？</h3>
        <ul>
          <li>
            <strong>安全：</strong>Cloudflare Worker 的 API Token 保存在中转服务的 Secrets 中，不下发到客户端，防止泄露。
          </li>
          <li>
            <strong>灵活：</strong>中转服务可以做额外的校验（如 challenge 认证）、日志记录和限流。
          </li>
          <li>
            <strong>兼容：</strong>客户端只需对接中转服务的统一接口，无需关心后端存储的变化。
          </li>
        </ul>
        <h3>同步数据结构</h3>
        <CodeBlock code={syncPayload} lang="json" />
        <h3>速率限制</h3>
        <p>
          Cloudflare Worker 内置基于 KV 的速率限制，通过 <code>{'rate:{action}:{student_id}:{ip}'}</code>{' '}
          键记录上次请求时间，未超过冷却时间的请求会返回 429（Too Many Requests）。
        </p>
      </DocSection>

      <DocSection id="cdn-cache" title="CDN 缓存与按需加载">
        <p>为减小安装包体积，Mini-HBUT 将部分大型库改为首次使用时按需下载并缓存：</p>
        <table>
          <thead>
            <tr>
              <th>库</th>
              <th>用途</th>
              <th>加载时机</th>
              <th>缓存位置</th>
            </tr>
          </thead>
          <tbody>
            {cdnRows.map(([lib, purpose, timing, location]) => (
              <tr key={lib}>
                <td className="whitespace-nowrap">
                  <strong>{lib}</strong>
                </td>
                <td>{purpose}</td>
                <td>{timing}</td>
                <td>{location}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          加载器（<code>cdn_loader.js</code>）会按照配置的 CDN 线路（jsDelivr → unpkg）依次尝试下载，成功后写入 IndexedDB
          持久化。后续使用直接从本地读取，实现「首次联网，后续离线」的体验。
        </p>
      </DocSection>

      <DocSection id="project-structure" title="项目结构">
        <CodeBlock code={projectTree} />
      </DocSection>
    </>
  );
}
