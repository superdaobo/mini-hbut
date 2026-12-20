import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import {
  CREDENTIAL_STORE_FACTS,
  ENDPOINT_FACTS,
  PORT_FACTS,
  PRODUCT_FACTS,
} from '@/content/docsFacts';

const credentialLifecycle: string[] = [
  '1. 传输加密与门户直连：用户在登录页输入的融合门户密码仅在本机内存按学校 CAS 标准执行 AES-CBC 表单加密后直连学校官方 HTTPS 认证服务器，绝不经过任何第三方中转服务器。',
  '2. 系统原生密钥环落盘：登录成功后，凭据交由 credential_store.rs 存入各操作系统硬件/系统级密钥环（Windows Credential Manager 支持超长分片、Apple Keychain、Linux Secret Service D-Bus、Android 原生 AndroidKeyStore），SQLite user_sessions.encrypted_password 列仅写入固定哨兵 "__keyring__"。',
  '3. 主密钥信封与设备身份私钥：本机扩展敏感秘密经 secret_envelope.rs 封装保护；用于统一登录批准的 Ed25519 设备私钥（identity/device_key.rs，开启 zeroize 内存擦除）同样仅存于系统密钥环，缺失或不可读时严格 Fail-Closed 拒绝签名。',
  '4. 内存序列化加密数据库备份：用户在「隐私与数据」导出 SQLite 备份包时，infrastructure/db/backup.rs 直接在内存完成序列化与加密封装，再以独占临时文件原子发布，磁盘全程零明文临时副本残留。',
  '5. 退出登录与容器销毁：退出账号立即清空 HbutClient 内存会话、多域 Cookie Jar 与一码通令牌，并强制调用 destroy() 销毁所有应用中心子窗口、递增 .generations.json 轮转清空子窗口隔离存储。',
];

const isolationLayers: Array<{ term: string; desc: string }> = [
  {
    term: `业务 Bridge 动态鉴权（${PORT_FACTS.httpBridgeOrigin}）`,
    desc: '本地 HTTP Bridge 严格只绑定 127.0.0.1 回环网卡；主窗口内部路由强制校验进程启动时随机生成的 Bearer bridge_token，本机 Agent 只读路由（/local/*）独立校验 64 位 hex LocalToken，两套令牌互不混用。',
  },
  {
    term: `动态模块跨源沙箱（${PORT_FACTS.moduleContentOrigin}）`,
    desc: `扩展模块与小游戏独立运行在 ${PORT_FACTS.moduleContentOrigin} 跨源端口与受限 iframe sandbox 内，前置强制通过 Ed25519 清单验签与 release_seq 防回放；受控会话代理（module_session_fetch.rs）严禁模块读取或写入任何 Set-Cookie。`,
  },
  {
    term: '应用中心零 IPC 按学号隔离窗口',
    desc: '第三方校园应用运行于 app-center-<app_id> 窗口（capabilities/main.json 仅授权 "main" 窗口，Rust 入口二次校验调用窗口身份），WebView Profile 按 SHA-256("mini-hbut-app-center-profile-v1:" + student_id) 物理隔离，磁盘路径与日志零明文学号。',
  },
  {
    term: '密码学实现加固（ring & ed25519-dalek v3）',
    desc: 'OIDC ID Token RS256 验签统一采用无时序侧信道的 ring 密码库（规避旧 rsa crate RUSTSEC-2023-0071 Marvin 风险）；设备签名升级至 ed25519-dalek v3（启用 zeroize），全仓依赖由 verify_rustsec_acceptances.mjs 持续审计。',
  },
  {
    term: '全 HTTPS 云端容灾与严格 CSP',
    desc: `tauri.conf.json 收紧全局 Content-Security-Policy（经 check_strict_csp_bundle.mjs 门禁验证）；remote_config.json 中 backend.groups 主备双域（${ENDPOINT_FACTS.primaryBackend} / ${ENDPOINT_FACTS.fallbackBackend}）与 Casdoor（${ENDPOINT_FACTS.casdoorIssuer}）全链路强制 HTTPS。`,
  },
];

const repoSecretGuards: Array<{ term: string; desc: string }> = [
  {
    term: 'Git Hooks + CI SecretGuard 双重阻断',
    desc: 'node scripts/install_githooks.mjs 安装本地 pre-commit / pre-push 钩子，联合 CI 门禁运行 node scripts/guard_sensitive_uploads.mjs，毫秒级拦截私钥、JWT、数据库连接串、API Key 与 Bearer 令牌特征。',
  },
  {
    term: '前端静态安全与脱敏门禁',
    desc: 'node apps/client/scripts/check-frontend-safety.mjs 持续扫描前端源码，禁止未受控直连请求、禁止 console 打印敏感凭据或完整学号，并守护关键视图零 CJK 控制台日志契约。',
  },
  {
    term: '模块签名密钥材料隔离检查',
    desc: 'node apps/client/scripts/check_module_signing_material.mjs 确保客户端源码树仅嵌入 Ed25519 公钥信任根，严防任何发布签名私钥误入仓库。',
  },
];

export default function SecurityPrivacy() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="安全与隐私纵深防御架构"
        lead={`本页面向安全审计者、贡献者与关心隐私的师生，基于 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）真实源码完整披露凭据五阶段安全生命周期、多窗口与双端口沙箱隔离、密码学选型以及仓库防泄漏自动化门禁。`}
      />

      <Callout tone="info" title="透明可验证承诺">
        本文档所述的每一项加密存储、端口隔离与权限拦截机制均在开源仓库中公开可查，不依赖“黑盒模糊安全”，也不使用早期版本已淘汰的简单数据库编码存储密码。
      </Callout>

      <DocSection id="credential-lifecycle" title="1. 账号凭据与敏感秘密五阶段生命周期">
        <Steps items={credentialLifecycle} />

        <h3 id="os-keyring-backends">各平台原生密钥环实现对照</h3>
        <table>
          <thead>
            <tr>
              <th>操作系统</th>
              <th>原生安全存储后端</th>
              <th>安全边界说明</th>
            </tr>
          </thead>
          <tbody>
            {CREDENTIAL_STORE_FACTS.map((row) => (
              <tr key={row.os}>
                <td>
                  <strong>{row.os}</strong>
                </td>
                <td>
                  <code>{row.backend}</code>
                </td>
                <td>{row.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="runtime-isolation" title="2. 运行时网络、窗口与密码学隔离边界">
        <DefinitionList items={isolationLayers} />
      </DocSection>

      <DocSection id="supply-chain-and-guards" title="3. 研发供应链与防凭据泄漏自动化门禁">
        <DefinitionList items={repoSecretGuards} />
        <Callout tone="warn" title="调试桥（debug_bridge）与自定义样式使用红线">
          客户端内置的自动化 UI 调试桥（<code>debug_bridge.rs</code>）在生产环境下<strong>默认严格关闭</strong>（仅在本地显式注入调试环境变量且通过令牌校验时激活）；普通师生切勿在「高级外观」中粘贴来源不明的第三方自定义脚本，也不要将含会话 Cookie 的原始调试日志公开发布。
        </Callout>
      </DocSection>

      <DocSection id="source-evidence" title="4. 受控安全源码与审计脚本索引">
        <ul>
          <li>
            <strong>密钥环、信封与设备密钥</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/credential_store.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/secret_envelope.rs</code>、<code>apps/client/src-tauri/src/android_keyring.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/identity/device_key.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/backup.rs</code>。
          </li>
          <li>
            <strong>本地鉴权、模块验签与窗口隔离</strong>：<code>apps/client/src-tauri/src/http_server/auth.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_manifest.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_session_fetch.rs</code>、<code>apps/client/src-tauri/src/modules/app_center_window.rs</code>、<code>apps/client/src-tauri/capabilities/main.json</code>。
          </li>
          <li>
            <strong>自动化安全门禁脚本</strong>：<code>scripts/guard_sensitive_uploads.mjs</code>、<code>scripts/install_githooks.mjs</code>、<code>scripts/verify_rustsec_acceptances.mjs</code>、<code>apps/client/scripts/check-frontend-safety.mjs</code>、<code>apps/client/scripts/check_strict_csp_bundle.mjs</code>、<code>apps/client/scripts/check_module_signing_material.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="数据共享与隐私最小化" href="/docs/data-sharing">
          查看 Casdoor OIDC 登录仅共享的 4 项最小化字段与用户随时撤销机制。
        </DocCard>
        <DocCard title="动态模块与沙箱系统" href="/docs/module-system">
          深入了解 Ed25519 模块验签、release_seq 防回放与无 Cookie 代理细节。
        </DocCard>
        <DocCard title="全站隐私政策声明" href="/privacy">
          阅读面向全体终端用户的简明隐私权保护与本地优先数据承诺。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
