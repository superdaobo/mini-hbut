import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const securityPillars: Array<{ term: string; desc: string }> = [
  {
    term: `1. 独立端口跨源隔离（${PORT_FACTS.moduleContentOrigin}）`,
    desc: `模块静态资源包由独立的本地回环服务监听 ${PORT_FACTS.moduleContentOrigin}（可通过 ${PORT_FACTS.moduleContentPortEnvVar} 覆盖），与承载核心教务接口的 ${PORT_FACTS.httpBridgeOrigin} 业务 Bridge 形成浏览器同源策略（SOP）级物理隔离。`,
  },
  {
    term: '2. 受限 iframe sandbox 与 Zip Slip 防护',
    desc: '模块宿主（MoreModuleHostView.vue）在受限 iframe sandbox 中挂载模块页面；Rust 解包层（module_bundle.rs）通过 enclosed_name() 与缓存根目录前缀断言阻断任何包含 .. 的目录穿越攻击。',
  },
  {
    term: '3. Ed25519 规范化清单验签与防回放',
    desc: 'module_manifest.rs 对 manifest.json 除 signature 外的全部字段按 BTreeMap 键字典序无空白 UTF-8 规范化字节执行 Ed25519 验签（校验内置信任根 key_id），强制验证 bundle.zip 的 package_sha256，并通过单调递增的 release_seq 阻断 CDN 旧清单降级回放。',
  },
  {
    term: '4. 页面级权限交集与受控请求代理',
    desc: '模块绝不直接接触学校 Cookie！若模块声明了已登记的受控请求能力并经用户在首次打开页面时勾选授权，module_session_fetch.rs 仅允许传入参数值（锁死白名单 host/method/path，单次响应上限 2 MB、表单上限 4 KB、超时上限 15s），由 Rust 代发请求并在返回前强制剥离所有 Set-Cookie 头；切号后在途请求立即作废。',
  },
];

const manifestFields: Array<readonly [field: string, rule: string]> = [
  ['module_id / version / channel', '唯一模块标识、语义化版本号与发布渠道（main / dev / latest）。'],
  ['release_seq', '单调递增无符号整数，客户端拒绝回退加载低于本地已记录序号的旧清单。'],
  ['package_url / package_sha256', '模块压缩包 bundle.zip 地址与 64 位 SHA-256 摘要，验签通过后才作为解包依据。'],
  ['entry_path / min_compatible_version', '模块入口相对路径（默认 index.html，禁 ..）与最低客户端版本要求。'],
  ['permissions / capabilities', '模块声明的细粒度能力集合，客户端与内置安全上限取交集后交由用户按页面勾选或随时撤销。'],
  ['signature { alg, key_id, value }', '固定 alg = "ed25519"，匹配客户端内置公钥环 key_id，value 为无填充 base64url 64 字节签名。'],
];

const moduleBuildSnippet = `# 1. 从 website/modules-src/ 构建全部已启用模块（自动跳过 disabled: true 模块）
node scripts/build_website_modules.mjs

# 2. 对生成的 manifest.json 执行 Ed25519 规范化字节签名并校验产物
node scripts/module_manifest_signer.mjs
node apps/client/scripts/verify_module_artifact.mjs

# 3. 清理历史冗余模块版本目录，控制静态部署仓库体积膨胀
node scripts/prune_website_module_versions.mjs`;

export default function ModuleSystem() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="动态模块与跨源沙箱系统"
        lead={`本页面向扩展模块与小游戏开发者，深入解析 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）动态模块从源码构建、Ed25519 清单签名、${PORT_FACTS.moduleContentOrigin} 跨源沙箱加载，到受控会话请求代理与 Mini-HBUT Game SDK v1 的完整工程闭环。`}
      />

      <DocSection id="sandbox-and-signing" title="1. 四重纵深安全模型：跨源端口、验签与无 Cookie 代理">
        <DefinitionList items={securityPillars} />
        <Callout tone="info" title="生产签名链强制闭环">
          未签名、签名篡改、未知 <code>key_id</code> 或 <code>release_seq</code> 回退的模块包在生产客户端中会被{' '}
          <code>module_manifest.rs</code> 直接拦截拒绝解包，确保即使静态 CDN 遭遇缓存投毒也无法在端侧执行未授权代码。
        </Callout>
      </DocSection>

      <DocSection id="manifest-contract" title="2. 模块发布清单（manifest.json）核心字段契约">
        <p>
          线上模块目录托管于 <code>{ENDPOINT_FACTS.modulesBaseUrl}</code>（分设 <code>main</code>、<code>dev</code>、<code>latest</code> 渠道），单模块清单关键结构如下：
        </p>
        <table>
          <thead>
            <tr>
              <th>清单字段</th>
              <th>校验与运行时语义</th>
            </tr>
          </thead>
          <tbody>
            {manifestFields.map(([field, rule]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{rule}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="game-sdk-v1" title="3. Mini-HBUT Game SDK v1 与 12 款官方模块">
        <p>
          所有校园小游戏源码集中存放在 <code>website/modules-src/</code> 下（当前共启用 11 款湖工主题游戏及 <code>more_panel</code> 游乐场总面板，涵盖支持在线双人联机的{' '}
          <code>hbut_gomoku</code>、<code>hecheng_hugongda</code>、<code>jump_out_hbut</code>、<code>hbut_2048</code>、<code>clumsy_bird_hbut</code>、<code>hbut_monopoly</code>、<code>hbut_miner</code>、<code>hbut_memory_match</code>、<code>hbut_stack</code>、<code>hbut_parking</code>、<code>hbut_match3</code>），并共享统一的{' '}
          <strong>Mini-HBUT Game SDK v1（<code>website/modules-src/_sdk/</code>）</strong>：
        </p>
        <ul>
          <li>
            <strong>自适应视口与手势协议</strong>：通过受控 <code>postMessage</code> 上报 <code>mini-hbut:module-size</code> 与安全区边距，无缝适配桌面宽屏与移动端刘海/底部手势条。
          </li>
          <li>
            <strong>积分、湖工币与防作弊结算会话</strong>：对接 <code>GameCenterView.vue</code> 能力驱动网关，支持校验局内会话、上传排行榜分数（前端强制执行 PII 脱敏白名单，严禁暴露真实学号）与每日任务结算。
          </li>
        </ul>
      </DocSection>

      <DocSection id="build-and-prune" title="4. 模块打包、签名与历史版本治理流水线">
        <CodeBlock code={moduleBuildSnippet} lang="bash" />
        <p>
          在 GitHub Actions 中，<code>.github/workflows/website-modules.yml</code> 负责自动编译 <code>website/modules-src/</code> 下的已启用模块、注入生产签名，并与 <code>website-next/public/</code> 线上静态站点产物合并至 <code>website-pages</code> 分支的 <code>/modules</code> 目录原子发布。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="5. 受控源码与门禁脚本索引">
        <ul>
          <li>
            <strong>Rust 验签、解包与受控代理</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_manifest.rs</code>、<code>apps/client/src-tauri/src/modules/module_bundle.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_session_fetch.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_instance_registry.rs</code>。
          </li>
          <li>
            <strong>前端宿主与页面级权限控制</strong>：<code>apps/client/src/components/MoreView.vue</code>、<code>apps/client/src/components/MoreModuleHostView.vue</code>、<code>apps/client/src/components/GameCenterView.vue</code>、<code>apps/client/src/utils/module_controlled_request.ts</code>。
          </li>
          <li>
            <strong>SDK、签名与清理工具链</strong>：<code>website/modules-src/_sdk/</code>、<code>scripts/build_website_modules.mjs</code>、<code>scripts/module_manifest_signer.mjs</code>、<code>scripts/prune_website_module_versions.mjs</code>、<code>apps/client/scripts/sign_module_manifest.mjs</code>、<code>apps/client/scripts/check_module_signing_material.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="扩展模块与游乐场指南" href="/docs/extensions">
          从用户视角查看 12 款已发布小游戏玩法与学习通套件入口。
        </DocCard>
        <DocCard title="构建发布与双渠道部署" href="/docs/build-release">
          了解 website-modules.yml 如何与四大官网部署流水线协同工作。
        </DocCard>
        <DocCard title="安全与隐私白皮书" href="/docs/security-privacy">
          查阅动态模块、应用中心子窗口与本机 Bridge 的完整隔离边界。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
