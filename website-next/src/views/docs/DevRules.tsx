import { CodeBlock, DocHeader, DocSection, Steps } from '@/components/docs/Doc';

const directoryTree = `Mini-HBUT/（仓库根）
  apps/client/          # 客户端（Vue 前端 + Tauri/Capacitor）
    src/                # Vue UI
    src/utils/axios_adapter.ts
    src-tauri/
      src/http_client/  # 业务网络层
      src/modules/      # 业务模块
      src/http_server.rs
      src/lib.rs
      src/main.rs`;

export default function DevRules() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="开发与构建"
        lead="本页覆盖本地开发、构建规则、发布注意事项和 iOS 侧载安装流程。"
      />

      <DocSection id="environment" title="环境准备">
        <ul>
          <li>Node.js 20+ 与 npm。</li>
          <li>Rust stable（建议 1.78+）与 Tauri 2.x。</li>
          <li>Android 构建需要 Android SDK/NDK。</li>
          <li>iOS 构建需要 macOS + Xcode。</li>
        </ul>
      </DocSection>

      <DocSection id="directory-structure" title="目录结构速览">
        <CodeBlock code={directoryTree} />
      </DocSection>

      <DocSection id="new-feature-flow" title="新增功能流程">
        <Steps
          items={[
            <>
              在{' '}
              <code className="font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]">
                apps/client/src-tauri/src/modules
              </code>{' '}
              新增业务逻辑。
            </>,
            <>
              在{' '}
              <code className="font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]">
                apps/client/src-tauri/src/lib.rs
              </code>{' '}
              注册 Tauri Command。
            </>,
            <>
              前端通过{' '}
              <code className="font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]">
                axios_adapter
              </code>{' '}
              新增 /v2 映射。
            </>,
            '补充缓存、降级和错误处理路径。',
          ]}
        />
      </DocSection>

      <DocSection id="quality-security" title="质量与安全规范">
        <h3>代码与日志</h3>
        <ul>
          <li>禁止在日志中输出密码、token、cookie。</li>
          <li>避免 unwrap / expect，统一返回 Result。</li>
          <li>请求失败必须给出可读错误信息。</li>
        </ul>
        <h3>Bridge 与接口</h3>
        <ul>
          <li>Bridge 默认仅监听本地回环。</li>
          <li>高频接口需要限频与缓存。</li>
          <li>新增接口必须给出输入输出示例。</li>
        </ul>
      </DocSection>

      <DocSection id="ios-sideload" title="iOS 侧载安装流程（iLoader + LiveContainer + SideStore）">
        <p>
          目标文件：<code>Mini-HBUT_&lt;version&gt;_iOS.ipa</code>（GitHub Release 提供）。
        </p>
        <Steps
          items={[
            '先完成 SideStore 安装、Apple ID 绑定与证书信任。',
            '在 SideStore 安装 LiveContainer 与 iLoader。',
            '把 IPA 传到 iPhone（文件 App / AirDrop / 网盘）。',
            '在 iLoader 中选择 IPA，完成导入与签名安装。',
            '回到 SideStore 刷新签名，再启动 Mini-HBUT。',
          ]}
        />
        <h3>常见问题排查</h3>
        <ul>
          <li>“无法验证完整性”：重新信任证书并刷新 SideStore。</li>
          <li>“AFC invalid pairing”：重新做手机和电脑配对。</li>
          <li>出现 localhost 开发地址报错：请使用最新 Release IPA，不要用 dev 包。</li>
        </ul>
      </DocSection>
    </>
  );
}
