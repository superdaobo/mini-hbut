import Link from 'next/link';
import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const catalogSampleJson = `{
  "ok": true,
  "apps": [
    {
      "app_id": "app-campus-wiki",
      "name": "校园知识库",
      "description": "面向在校学生的课程资料与校园共建文档库",
      "icon_url": "https://wiki.hbut.site/favicon.ico",
      "launch_url": "https://wiki.hbut.site",
      "allowed_origins": [
        "https://wiki.hbut.site"
      ],
      "login_mode": "casdoor_oidc",
      "source": "casdoor",
      "casdoor_client_id": "<CASDOOR_APP_CLIENT_ID>",
      "updated_at": 1764835200
    }
  ]
}`;

const catalogFieldSpecs: Array<readonly [field: string, rule: string, desc: string]> = [
  ['app_id', '必填 · [a-z0-9][a-z0-9_-]{1,63}', '全局唯一应用标识（创建后不可变，禁止使用 list / sync-casdoor 等保留字）。'],
  ['name', '必填 · 1~120 字符', '在首页「推荐应用」、应用中心宫格与子窗口标题栏展示的清晰名称。'],
  ['description', '可选 · 客户端展示上限 512 字符', '二级详情弹窗（AppDetailModal）展示的一句话功能简介，自动剔除控制字符。'],
  ['launch_url', '必填 · 生产强制 https://', '应用启动入口 URL（≤2048 字符，严禁包含 userinfo @、反斜杠或危险协议），其 origin 必须命中 allowed_origins。'],
  ['allowed_origins', '必填 · 1~32 项裸 https:// origin', '每项必须为小写裸 https://host[:port]（无路径、无尾斜杠、无通配符 *），是启动与容器准入的核心白名单。'],
  ['icon_url', '可选 · 公网 https:// 图片', '应用正方形图标地址；留空或加载失败时客户端优雅回退渲染首字母徽标。'],
  ['login_mode', '枚举：casdoor_oidc | external', '标识应用是否接入 Casdoor 统一学生认证（决定详情页认证徽章及教师模式自动过滤策略）。'],
  ['source', '枚举：casdoor | manual', '标识目录记录来源于 Casdoor 应用同步还是外部站点人工登记。'],
  ['casdoor_client_id', '可选 · ≤128 字符可见 ASCII', '当 login_mode 为 casdoor_oidc 时对应的公开 OIDC Client ID（绝不包含任何 client_secret）。'],
  ['updated_at', 'Unix 秒级时间戳', '目录条目最近一次审核或元数据修订时间。'],
];

const containerSecurityItems: Array<{ term: string; desc: string }> = [
  {
    term: '零 Tauri 原生 IPC 权限',
    desc: '桌面端第三方应用运行在独立子窗口 app-center-<app_id> 中；客户端 capabilities/main.json 仅向主窗口 "main" 授予原生命令权限，且 Rust 命令层通过 ensure_main_window_caller 二次强校验，网页脚本无法调用任何本地系统命令。',
  },
  {
    term: '按学号哈希隔离持久化容器',
    desc: 'Windows / Linux 使用 SHA-256("mini-hbut-app-center-profile-v1:" + student_id) 派生的独立 WebView 数据目录，macOS 14+ 使用确定性 RFC 4122 v5 data_store_identifier（未登录或低版本系统强制无痕模式）。既与主窗口教务 Cookie / localStorage 物理隔离，又能在同一学生二次打开应用时免重复登录，且磁盘目录零明文学号落盘。',
  },
  {
    term: '代际轮转与退出彻底销毁',
    desc: '当用户在详情弹窗点击「重登 / 清缓存」、切换学号或退出登录时，客户端立即调用 destroy() 强制销毁所有旧子窗口（无视恶意 beforeunload 阻断），原子递增 .generations.json 容器代际号并后台清理旧 WebView 缓存目录。',
  },
  {
    term: `受控容器标识（${PRODUCT_FACTS.appCenterWindowUa}）`,
    desc: `桌面端受控子窗口在标准浏览器 User-Agent 尾部附加 ${PRODUCT_FACTS.appCenterWindowUa}（不含任何学号、设备 ID 或应用 ID），仅用于让授权网关识别受控容器并自动触发一次免手动点击深链；移动端（Android / iOS）则平滑降级使用系统默认浏览器打开 launch_url。`,
  },
  {
    term: '严格 URL 协议导航守卫',
    desc: `子窗口导航钩子仅放行无 userinfo 的合法 https:// 地址及精确匹配格式的 ${PRODUCT_FACTS.schoolLoginDeepLink} 授权深链；任何伪造的 javascript:、file:、tauri:、data: 或明文 http: 跳转一律原地拦截。`,
  },
];

const onboardingSteps: string[] = [
  '准备合规 HTTPS 站点与隐私边界：确保你的校园应用全站启用合法公网 HTTPS 证书，遵循最小化数据收集原则（仅以学号作为用户主键，不索取教务密码）。社团既有生产应用受严格自治保护，未经社团负责人明确授权，平台绝不擅自改动任何社团应用配置。',
  `选择接入模式：若需统一学生身份登录（login_mode = "casdoor_oidc"），在 ${ENDPOINT_FACTS.casdoorIssuer} 创建或配置应用（关闭公开注册 enableSignUp=false，挂载 provider-mini-hbut-oidc 并设置 bindingRule=["Name"]）；若仅为纯浏览工具站，可按 login_mode = "external" 申请登记。`,
  '提交目录元数据审核：向平台维护团队提交应用名称、简介、HTTPS 图标、精确 launch_url 与 allowed_origins 列表。新同步或新提交的应用默认处于 pending 待审态，不会直接暴露在客户端。',
  `审核上架与双端验收：审核通过切换为 status = "approved" 后，${ENDPOINT_FACTS.appCatalogEndpoint} 即时生效；客户端冷启动首帧水合缓存并每 5 分钟静默同步，学生即可在「首页 → 推荐应用」与「我的 → 应用中心」打开并完成免密登录验收。`,
];

export default function ApiDocs() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="应用中心与开放接口规范"
        lead={`本页定义第三方校园 Web / 原生应用接入 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）「应用中心」的现网公开契约，涵盖已审核应用目录 API、桌面端零 IPC 按学号隔离受控容器安全模型，以及应用上架审核生命周期。`}
      />

      <Callout tone="warn" title="架构演进重要通知：原 Identity V1 自助应用写接口已退役（410 Gone）">
        早期实验阶段的 Identity V1 开发者自助写接口（<code>POST / PATCH / DELETE /api/v1/account/apps</code> 及旧版独立开发者门户）已在现网正式返回{' '}
        <code>HTTP 410 Gone</code> 下线退役。当前所有第三方校园应用统一通过<strong>认证与目录网关（{ENDPOINT_FACTS.primaryBackend}）</strong>与{' '}
        <strong>Casdoor 4.20 统一身份中心（{ENDPOINT_FACTS.casdoorIssuer}）</strong>进行受审核准入与标准 OIDC 集成。
      </Callout>

      <DocSection id="catalog-contract" title="1. 公开应用目录契约（GET /school/apps/catalog）">
        <p>
          Mini-HBUT 客户端通过共享目录状态层（<code>useAppCenterCatalog</code>）从权威端点{' '}
          <code>{ENDPOINT_FACTS.appCatalogEndpoint}</code> 拉取已审核上架的应用列表。Rust 传输层（<code>app_center_fetch_catalog</code>）强制钉死生产 HTTPS 地址并禁用任何 HTTP 30x 重定向（<code>Policy::none()</code>），前端（<code>appCatalog.ts</code>）再执行二次白名单清洗，确保任何非公开字段或畸形 URL 绝不进入渲染层。
        </p>

        <CodeBlock code={catalogSampleJson} lang="json" />

        <table>
          <thead>
            <tr>
              <th>JSON 字段</th>
              <th>格式与准入约束</th>
              <th>客户端消费语义</th>
            </tr>
          </thead>
          <tbody>
            {catalogFieldSpecs.map(([field, rule, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{rule}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="login-modes" title="2. 登录模式区分与师生角色可见性">
        <p>应用中心支持两类接入形态，客户端会根据当前登录身份与商店合规策略自动过滤展示：</p>
        <ul>
          <li>
            <strong>Casdoor 统一学生认证应用（<code>login_mode: &quot;casdoor_oidc&quot;</code>）</strong>：二级详情弹窗展示「Casdoor 统一认证」徽章，支持受控容器内免手动点击深链与勾选「记住此应用」后台无感静默登录。由于底层绑定学生 B1 教务学号核验，当客户端处于<strong>教职工工号登录态</strong>时会自动隐藏此类应用，避免教师误触仅面向学生的核验流程。
          </li>
          <li>
            <strong>外部独立 HTTPS 应用（<code>login_mode: &quot;external&quot;</code>）</strong>：二级详情弹窗展示「外部应用」徽章，适合无需接入学生 SSO 的校园公共查询工具或自有认证站点，学生与教师模式下均可正常打开并同样享受桌面隔离容器保护。
          </li>
        </ul>
      </DocSection>

      <DocSection id="controlled-container" title="3. 桌面受控隔离子窗口与移动端运行模型">
        <DefinitionList items={containerSecurityItems} />
      </DocSection>

      <DocSection id="onboarding-lifecycle" title="4. 校园应用申请上架四步流程">
        <Steps items={onboardingSteps} />
        <p>
          如需配置应用侧的 OIDC 登录回调、PKCE 参数与用户属性映射，请继续阅读下一篇{' '}
          <Link href="/docs/identity-oidc">Casdoor OIDC 接入指南</Link>；若你的工具仅在用户个人电脑本机运行（如本地学业分析脚本或桌面机器人），无需申请上架应用中心，请直接参阅{' '}
          <Link href="/docs/local-agent">本地 Agent 接入指南</Link>。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="5. 受控源码与架构文档索引">
        <ul>
          <li>
            <strong>前端目录清洗与双入口视图</strong>：<code>apps/client/src/features/appCenter/appCatalog.ts</code>、<code>apps/client/src/features/appCenter/useAppCenterCatalog.ts</code>、<code>apps/client/src/features/appCenter/AppCenterView.vue</code>。
          </li>
          <li>
            <strong>Rust 目录拉取与桌面受控容器</strong>：<code>apps/client/src-tauri/src/school_verify/app_catalog.rs</code>、<code>apps/client/src-tauri/src/modules/app_center_window.rs</code>、<code>apps/client/src-tauri/src/modules/app_center_window/mobile_browser.rs</code>。
          </li>
          <li>
            <strong>仓库架构规范档案</strong>：<code>docs/architecture/casdoor-app-integration-guide.md</code>、<code>docs/architecture/t12-app-registry-lifecycle.md</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="下一步：Casdoor OIDC 接入指南" href="/docs/identity-oidc">
          查看 sso.hbut.site 标准 PKCE 协议配置、bindingRule 黄金组合与端内 Ed25519 签名批准细节。
        </DocCard>
        <DocCard title="数据共享与隐私边界说明" href="/docs/data-sharing">
          了解统一登录共享的 4 项最小化字段、密码本机隔离与用户授权审计机制。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
