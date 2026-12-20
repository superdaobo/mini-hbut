import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import {
  PLATFORM_ARTIFACTS,
  PRODUCT_FACTS,
  TOOLCHAIN_FACTS,
} from '@/content/docsFacts';

const rustFourLayers: Array<{ term: string; desc: string }> = [
  {
    term: '1. 传输协议层（transport/ & http_server/）',
    desc: 'apps/client/src-tauri/src/transport/tauri/ 承载 210+ 个 #[tauri::command] 薄包装入口；apps/client/src-tauri/src/http_server/ 承载全平台 127.0.0.1:4399 Axum 路由（统一参数反序列化、Bearer / LocalToken 鉴权与标准 JSON 响应封装），不包含重度业务逻辑。',
  },
  {
    term: '2. 应用编排层（application/）',
    desc: 'apps/client/src-tauri/crates/mini-hbut-core/src/application/（含 academic、auth、chaoxing、electricity、schedule、session、teacher 子域）负责跨模块用例编排：串联会话自愈重试、在线优先与 SQLite 离线回退、以及教师模式只读门禁。',
  },
  {
    term: '3. 业务与安全模块层（modules/ & grade/ & school_verify/ & identity/）',
    desc: '聚焦单一领域规则与安全状态机：如双模成绩与教师缓存合并（grade/）、B1 学号核验与 login-v1 签名（school_verify/）、OIDC RS256 ring 验签与 Ed25519 设备密钥（identity/）、动态模块 Ed25519 清单验签与受控子窗口（modules/）。',
  },
  {
    term: '4. 基础设施层（http_client/ & infrastructure/db/）',
    desc: 'http_client/ 封装基于 Rustls 的 reqwest 客户端、HTML/JSON 教务解析器与多域 Cookie 桥接；infrastructure/db/ 封装 Bundled SQLite 0.41 WAL 连接池、幂等迁移与内存序列化加密备份。',
  },
];

const workspaceMembers: Array<{ term: string; desc: string }> = [
  {
    term: 'apps/client/src-tauri/crates/hbut-domain',
    desc: '零 Tauri 宿主依赖、零网络 IO 的纯 Rust 领域计算核心库：承载 GPA 换算、学分聚合、教学周推算与课表冲突纯函数，可在无 GUI 环境下毫秒级高速运行单元与属性测试。',
  },
  {
    term: 'apps/client/src-tauri/crates/hbut-android-runtime',
    desc: 'Android 原生 JNI 运行时桥接库：在 Tauri 移动宿主初始化前向 keyring v3 注册硬件级 AndroidKeyStore 持久化后端，确保脱离 UI 主线程完成安全凭据读写与冷启动原子会话恢复。',
  },
  {
    term: 'apps/client/src-tauri/plugins/tauri-plugin-hbut-background',
    desc: '自研 Tauri v2 跨端移动后台调度插件：统一封装 Android WorkManager 与 iOS BGTaskScheduler 原生任务注册与唤醒回调，驱动静默出分、考试与低电量巡检。',
  },
];

const aclSyncSnippet = `# 新增或修改任何 #[tauri::command] 函数后，在仓库根目录运行：
node apps/client/scripts/sync_tauri_command_grants.mjs

# CI 与提交前校验 capabilities/main.json 是否与源码命令 100% 同步：
node apps/client/scripts/check_tauri_command_grants.mjs`;

export default function PlatformTauri() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="平台与 Tauri v2 跨端内核"
        lead={`本页详解 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}，Bundle ID：${PRODUCT_FACTS.bundleId}）如何基于 Tauri v${TOOLCHAIN_FACTS.tauriVersion}（Desktop + Mobile）实现五大操作系统一套原生 Rust 内核，涵盖编译裁剪矩阵、Rust 四层架构、Workspace 三子库与细粒度命令级 ACL。`}
      />

      <DocSection id="five-platform-matrix" title="1. 五端统一 Tauri v2 构建与特性裁剪矩阵">
        <p>
          项目已全面完成移动端原生架构统一：Windows、macOS、Linux、Android 与 iOS 正式发布包均运行在{' '}
          <strong>Tauri v{TOOLCHAIN_FACTS.tauriVersion}</strong> 之上，通过 Cargo <code>[features]</code> 与前端构建环境变量实现按平台精准瘦身（Release 开启{' '}
          <code>opt-level = &quot;z&quot;</code>、<code>lto = &quot;fat&quot;</code> 与符号剥离）：
        </p>
        <table>
          <thead>
            <tr>
              <th>目标平台</th>
              <th>架构与运行时</th>
              <th>Cargo Features 组合</th>
              <th>发布产物与平台特性说明</th>
            </tr>
          </thead>
          <tbody>
            {PLATFORM_ARTIFACTS.map((row) => (
              <tr key={row.platform}>
                <td>
                  <strong>{row.platform}</strong>
                </td>
                <td>
                  {row.arch}
                  <br />
                  <span className="text-[12.5px] text-ink-subtle">{row.runtime}</span>
                </td>
                <td>
                  <code>{row.cargoFeatures}</code>
                </td>
                <td>
                  <div className="mb-1 font-mono text-[12.5px] text-blue-600">{row.artifacts.join(' · ')}</div>
                  {row.notes}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <Callout tone="info" title="为什么移动端（Android / iOS）同样默认开启 bridge 特性？">
          高清校园地图、小塔出行共享电动车与流式 AI 校园助手均依赖本机回环 <code>127.0.0.1:4399</code> 统一路由层。因此桌面与移动端生产构建均默认包含{' '}
          <code>bridge</code> feature，仅通过 <code>mobile-slim</code> 与 <code>VITE_EXCLUDE_HIDDEN_VIEWS=1</code> 精准剔除移动端无需携带的桌面自动化及隐藏论坛依赖。
        </Callout>
      </DocSection>

      <DocSection id="rust-four-layers" title="2. Rust 后端四层解耦架构">
        <DefinitionList items={rustFourLayers} />
      </DocSection>

      <DocSection id="cargo-workspace" title="3. Cargo Workspace 三大独立成员库">
        <p>
          在 <code>apps/client/src-tauri/Cargo.toml</code> 中，工程以 Resolver v2 Workspace 组织以下三个职责正交的内部 Crate / Plugin：
        </p>
        <DefinitionList items={workspaceMembers} />
      </DocSection>

      <DocSection id="capabilities-and-isolation" title="4. 细粒度权限白名单（ACL）与多窗口安全隔离">
        <p>
          客户端严格遵循 Tauri v2 最小权限模型，权限清单集中在 <code>apps/client/src-tauri/capabilities/main.json</code>（共显式声明 330+ 条插件能力与自定义命令授权）：
        </p>
        <ul>
          <li>
            <strong>主窗口独占原生能力</strong>：<code>main.json</code> 严格绑定 <code>&quot;windows&quot;: [&quot;main&quot;]</code>。只有主界面 WebView 能够调用系统通知、文件导出与教务查询命令。
          </li>
          <li>
            <strong>应用中心子窗口零 IPC 暴露</strong>：第三方应用运行于动态创建的 <code>app-center-&lt;app_id&gt;</code> 窗口，不在 <code>main.json</code> 授权列表内，且敏感命令在 Rust 入口执行{' '}
            <code>ensure_main_window_caller</code> 二次校验，彻底阻断远程网页触碰本地 Tauri API。
          </li>
          <li>
            <strong>自动化授权同步门禁</strong>：禁止手改遗漏权限声明，所有 <code>#[tauri::command]</code> 增删均由脚本自动扫描并同步：
          </li>
        </ul>
        <CodeBlock code={aclSyncSnippet} lang="bash" />
      </DocSection>

      <DocSection id="frontend-platform-bridge" title="5. 前端跨平台适配门面（src/platform/）">
        <p>
          前端业务视图严禁直接散落调用底层系统插件 API，统一通过 <code>apps/client/src/platform/index.ts</code>（<code>platformBridge</code>）与{' '}
          <code>apps/client/src/platform/native.ts</code>（<code>invokeNative</code>）访问通知、外链打开、屏幕常亮、系统分享与桌面小组件快照写入；这样当同一套 Vue 3 代码编译为官网首屏 1:1 真实演示（<code>/app-demo</code> 纯 Web 预览环境）时，能够无缝自动切入安全的浏览器降级实现与离线演示夹具。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="6. 受控源码证据索引">
        <ul>
          <li>
            <strong>Tauri 配置、Cargo 清单与权限表</strong>：<code>apps/client/src-tauri/tauri.conf.json</code>、<code>apps/client/src-tauri/Cargo.toml</code>、<code>apps/client/src-tauri/capabilities/main.json</code>。
          </li>
          <li>
            <strong>Rust 四层核心目录</strong>：<code>apps/client/src-tauri/src/transport/</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/application/</code>、<code>apps/client/src-tauri/src/modules/</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/</code>。
          </li>
          <li>
            <strong>Workspace 成员目录</strong>：<code>apps/client/src-tauri/crates/hbut-domain/</code>、<code>apps/client/src-tauri/crates/hbut-android-runtime/</code>、<code>apps/client/src-tauri/plugins/tauri-plugin-hbut-background/</code>。
          </li>
          <li>
            <strong>前端平台桥与权限同步脚本</strong>：<code>apps/client/src/platform/index.ts</code>、<code>apps/client/src/platform/native.ts</code>、<code>apps/client/scripts/sync_tauri_command_grants.mjs</code>、<code>apps/client/scripts/check_tauri_command_grants.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="动态模块与沙箱系统" href="/docs/module-system">
          继续了解 127.0.0.1:4398 跨源沙箱、Ed25519 验签与 Game SDK v1。
        </DocCard>
        <DocCard title="构建发布与双渠道部署" href="/docs/build-release">
          查看五端 CI 打包、原生 Python 补丁链与 website-next 四工作流部署。
        </DocCard>
        <DocCard title="Tauri API 与桥接路由速查" href="/docs/reference/tauri-api">
          查阅全部 12 大 HTTP Bridge 路由模块与 210+ 原生命令分类导览。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
