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

const oidcEndpoints: Array<readonly [item: string, value: string, note: string]> = [
  ['Canonical Issuer', ENDPOINT_FACTS.casdoorIssuer, '现网唯一权威 OIDC 签发者（Casdoor 4.20），严禁再引用已退役的早期自建域名。'],
  ['OIDC Discovery', ENDPOINT_FACTS.casdoorDiscovery, '标准自动发现端点，业务后端 SDK 直接配置此地址即可自动获取授权、换票与 JWKS 公钥集。'],
  ['学生所属组织 / 默认组', 'fdl-users / fdl-users/hbut-students', '所有通过 B1 教务学号核验的学生账号均幂等落于该组织与学生组下。'],
  ['上游统一身份 Provider', 'admin/provider-mini-hbut-oidc', '平台预置的全局 OAuth2 + PKCE (S256) 提供方，获授权应用直接挂载复用，无需重复新建。'],
  ['推荐授权流', 'Authorization Code + PKCE (S256)', 'Web 服务端应用与原生客户端均推荐启用 S256 代码挑战，杜绝授权码截获风险。'],
  ['稳定用户主键（Claims）', 'name / properties.hbut_student_id / sub', '隐私最小化设计：平台故意不采集、不下发真实姓名或私人邮箱，请以学号作为业务唯一主键。'],
];

const casdoorGoldenConfig: Array<{ term: string; desc: string }> = [
  {
    term: '1. 关闭公开注册（enableSignUp = false）',
    desc: '面向校内学生的 Casdoor Application 必须关闭公开注册，防止互联网匿名访客绕过教务核验自行注册进入 fdl-users 组织。',
  },
  {
    term: '2. B1 教务核验自动预建号（CasdoorProvisioner）',
    desc: '当学生在 Mini-HBUT 客户端内首次点击确认登录时，客户端先自动完成 B1 真实教务学号核验（180 天复用期内免重复打扰教务），认证网关随即幂等创建最小字段账号 fdl-users/<STUDENT_ID> 并加入 fdl-users/hbut-students 组。',
  },
  {
    term: '3. 挂载 Provider 必配 bindingRule = ["Name"]',
    desc: '在应用的 Providers 列表中挂载 provider-mini-hbut-oidc 时，必须配置 canSignIn: true、canSignUp: true、signupGroup: "fdl-users/hbut-students" 以及 bindingRule: ["Name"]——使 OIDC 回调能按学号精准匹配并认领已预建好的同名学生账号。',
  },
  {
    term: '4. 按需勾选 tokenFields（groups / properties）',
    desc: '若下游业务需要根据用户组做 RBAC 权限区分或直接从 JWT 读取学号扩展属性，请在 Casdoor 应用的 Token fields 中勾选 groups 与 properties。',
  },
];

const endToEndSequence: string[] = [
  `发起登录重定向：用户在你的业务应用中点击登录，跳转至 ${ENDPOINT_FACTS.casdoorIssuer} 授权页并选择「Mini-HBUT 登录」（provider-mini-hbut-oidc），浏览器携带 PKCE S256 参数跳转至 ${ENDPOINT_FACTS.primaryBackend}/authorize。`,
  `受控容器免手动点深链：若从 Mini-HBUT 桌面端应用中心子窗口打开（携带受控标识 ${PRODUCT_FACTS.appCenterWindowUa}），桥接页自动注入 data-auto-open="1" 并按 request_id 防抖触发一次 ${PRODUCT_FACTS.schoolLoginDeepLink}；外部普通浏览器不带该标识，保持展示二维码与手动按钮以防网页钓鱼。`,
  '主窗口常驻拦截与详情核对：主窗口 NotificationCoordinator 跨任意 Tab 接收请求，调用 POST /school/login/requests/{id}/detail（校验 22 位 base64url 动态 code）拉取来源应用名称与 4 项最小化共享字段（学号、核验时间、授权时间、设备标识）。',
  'B1 核验与 Ed25519 域分离签名批准：首次授权聚焦主窗展示 SchoolLoginOverlay（若来自应用中心且当前学号已勾选「记住此应用」，则全程后台静默完成、不弹窗不抢焦点）；Rust 内核确认 B1 学号核验有效后，使用系统原生 Keyring 中的设备 Ed25519 私钥对原文 login-v1|request_id|code|device_id|student_id|ts 签名提交批准。',
  '零延迟唤醒与会话落盘：主窗口批准后立即向子窗口派发 minihbut:poll-now 事件并切回焦点，桥接页瞬间消费一次性 OIDC code 跳回 Casdoor 完成换票，最终将业务登录态持久化保存在当前学号专属隔离容器中。',
];

const oidcClientExample = `// Node.js / TypeScript 标准 OIDC + PKCE (S256) 接入示例（使用 openid-client v6）
import * as client from 'openid-client';

const ISSUER_URL = new URL('${ENDPOINT_FACTS.casdoorIssuer}');
const CLIENT_ID = process.env.CASDOOR_CLIENT_ID!;
const CLIENT_SECRET = process.env.CASDOOR_CLIENT_SECRET!; // 严禁硬编码到前端或版本库
const REDIRECT_URI = 'https://your-campus-app.example.edu.cn/api/auth/callback';

// 1. 通过标准 Discovery 自动加载端点与 RS256 JWKS 公钥
const config = await client.discovery(ISSUER_URL, CLIENT_ID, CLIENT_SECRET);

// 2. 生成单次会话绑定的 PKCE code_verifier、S256 challenge 与防 CSRF state
export async function buildLoginRedirectUrl(
  sessionStore: { verifier?: string; state?: string },
): Promise<URL> {
  const codeVerifier = client.randomPKCECodeVerifier();
  const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
  const state = client.randomState();

  sessionStore.verifier = codeVerifier;
  sessionStore.state = state;

  return client.buildAuthorizationUrl(config, {
    redirect_uri: REDIRECT_URI,
    scope: 'openid profile',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });
}

// 3. 回调路由校验 state + PKCE 并提取稳定学号主键
export async function handleCallback(callbackUrl: URL, expected: { verifier: string; state: string }) {
  const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
    pkceCodeVerifier: expected.verifier,
    expectedState: expected.state,
  });

  const claims = tokens.claims();
  // name 即已核验的 10 位湖工大学号（注：当前客户端 sign_login_approval 签名核验限定 10 位纯数字学号；勾选 tokenFields: ["groups", "properties"] 后还可读取用户组）
  return {
    studentId: String(claims?.name ?? ''),
    sub: String(claims?.sub ?? ''),
  };
}`;

const errorTroubleshooting: Array<readonly [code: string, cause: string, fix: string]> = [
  [
    'Casdoor 回调提示禁止注册 / 无法创建用户',
    '应用已设 enableSignUp=false，但 Provider 条目漏配用户名绑定规则。',
    '在目标应用的 provider-mini-hbut-oidc 条目补齐 bindingRule: ["Name"]、canSignIn: true、canSignUp: true 与 signupGroup: "fdl-users/hbut-students"。',
  ],
  [
    'invalid_client / redirect_uri 不匹配',
    '业务请求携带的 redirect_uri 与 Casdoor 应用注册的回调地址不逐字相等（常见于多或少尾斜杠 /）。',
    '确保代码中的 redirect_uri 与 Casdoor Redirect URLs 完全一致，且生产环境一律使用 https://。',
  ],
  [
    'school_verify_failed / device_not_verified',
    '学生首次授权或超过 180 天核验复用期时，客户端本地教务会话恰好过期。',
    '按弹窗提示在 Mini-HBUT 客户端「我的」页重新刷新登录一次教务账号后再点击确认。',
  ],
  [
    'request_expired / code_invalid / ts_out_of_window',
    '登录请求超过 300 秒未确认、动态码输错超限作废，或本机系统时钟偏差超过 ±120 秒。',
    '刷新业务登录页重新发起一次登录，并开启操作系统的「自动设置时间」。',
  ],
  [
    '应用内需要强制切换账号或重置 SSO Cookie',
    '桌面受控容器按当前学号哈希持久化保留了上一次的业务会话。',
    '在应用中心点击该应用图标打开二级详情弹窗（AppDetailModal），点击「重登 / 清缓存」即可触发代际轮转进入全新干净容器。',
  ],
];

export default function IdentityOidc() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="Casdoor OIDC 统一身份接入指南"
        lead={`本页详述如何基于现网权威身份网关（${ENDPOINT_FACTS.casdoorIssuer}）与 ${PRODUCT_FACTS.name} 客户端端内学校核验协议，为校园应用接入零密码泄露风险的统一学生身份登录（SSO）。`}
      />

      <DocSection id="endpoints-and-claims" title="1. 权威端点、组织结构与最小化 Claims">
        <p>
          Mini-HBUT 统一学生认证全面遵循 OpenID Connect Core 1.0 与 RFC 7636（PKCE）标准。业务应用只需作为标准 OIDC Relying Party 对接{' '}
          <code>{ENDPOINT_FACTS.casdoorIssuer}</code>，即可在<strong>完全不接触学生教务密码与会话 Cookie</strong> 的前提下获得经校方教务核验的真实学号身份：
        </p>
        <table>
          <thead>
            <tr>
              <th>配置维度</th>
              <th>现网权威取值</th>
              <th>接入与安全说明</th>
            </tr>
          </thead>
          <tbody>
            {oidcEndpoints.map(([item, value, note]) => (
              <tr key={item}>
                <td>
                  <strong>{item}</strong>
                </td>
                <td>
                  <code>{value}</code>
                </td>
                <td>{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="zero-signup-provisioning" title="2. 核心闭环：关闭公开注册与预建号认领机制">
        <Callout tone="info" title="一句话理解安全认领闭环">
          <code>enableSignUp = false</code> 封死外部匿名注册入口；<code>CasdoorProvisioner</code> 在客户端教务核验通过瞬间幂等建好学生账号；<code>bindingRule = [&quot;Name&quot;]</code> 让 OIDC 回调按学号精准认领该账号实现零感登录。
        </Callout>
        <DefinitionList items={casdoorGoldenConfig} />
      </DocSection>

      <DocSection id="deep-link-and-ed25519" title="3. 客户端免点深链、B1 核验与 Ed25519 签名批准流">
        <Steps items={endToEndSequence} />
        <p>
          <strong>密码学域分离保障</strong>：登录批准签名固定采用 <code>login-v1|request_id|code|device_id|student_id|ts</code> 规范化原文（与 B1 学号绑定的{' '}
          <code>v1|...</code> 签名原文严格域分离，互不可重放）；设备私钥由客户端首次启动时生成并存入操作系统原生 Keyring / AndroidKeyStore，签名与动态 <code>code</code> 仅在内存中瞬时运算，绝不写入本地日志。
        </p>
      </DocSection>

      <DocSection id="code-example" title="4. 标准 OIDC + PKCE 服务端接入示例">
        <CodeBlock code={oidcClientExample} lang="typescript" />
      </DocSection>

      <DocSection id="troubleshooting" title="5. 常见接入错误码与排障速查">
        <table>
          <thead>
            <tr>
              <th>故障现象 / 错误标识</th>
              <th>常见根因</th>
              <th>修复动作</th>
            </tr>
          </thead>
          <tbody>
            {errorTroubleshooting.map(([code, cause, fix]) => (
              <tr key={code}>
                <td>
                  <code>{code}</code>
                </td>
                <td>{cause}</td>
                <td>{fix}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="source-evidence" title="6. 受控源码与协议档案索引">
        <ul>
          <li>
            <strong>客户端登录核验与 Ed25519 签名实现</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/school_verify/login.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/school_verify/flow.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/identity/device_key.rs</code>。
          </li>
          <li>
            <strong>全局常驻协调器、确认遮罩与记住应用状态</strong>：<code>apps/client/src/features/school_login/</code>、<code>apps/client/src/app/coordinators/</code>。
          </li>
          <li>
            <strong>全链路实战与 PKCE 规范文档</strong>：<code>docs/architecture/casdoor-app-integration-guide.md</code>、<code>docs/architecture/identity-v2-pkce-runbook.md</code>、<code>docs/architecture/identity-v2-device-attestation.md</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="返回应用中心与开放接口" href="/docs/api">
          核对 GET /school/apps/catalog 字段白名单、allowed_origins 规则与上架流程。
        </DocCard>
        <DocCard title="查看本地 Agent 接入指南" href="/docs/local-agent">
          若仅需在本机脚本中读取当前已登录学生的课表与成绩快照，请使用 127.0.0.1:4399/local/*。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
