import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import {
  CREDENTIAL_STORE_FACTS,
  ENDPOINT_FACTS,
  PORT_FACTS,
  PRODUCT_FACTS,
} from '@/content/docsFacts';

const transportChannels: Array<{ term: string; desc: string }> = [
  {
    term: '原生 IPC 通道（invokeNative）',
    desc: 'apps/client/src/platform/native.ts 统一封装 Tauri v2 invoke 调用，负责直接驱动会话恢复、密钥环读写、受控子窗口管理与数据库备份等强原生命令，并自动受 capabilities/main.json 白名单约束。',
  },
  {
    term: `全平台本地 HTTP Bridge（${PORT_FACTS.httpBridgeOrigin}）`,
    desc: `桌面端、Android 与 iOS 生产构建均默认启用 bridge 特性并在本机回环启动 Axum 服务（固定监听 ${PORT_FACTS.httpBridgeOrigin}）。主窗口持进程级随机 Bearer bridge_token 请求教务/地图/小塔出行/AI 流式接口；睡眠唤醒断连时由 axios_adapter.ts 自动调用 ensure_http_bridge 无感重拉起。`,
  },
  {
    term: `动态模块跨源内容服务（${PORT_FACTS.moduleContentOrigin}）`,
    desc: '游乐场与扩展模块静态包独立挂载于 4398 端口，与 4399 业务 Bridge 形成浏览器同源策略（SOP）级物理隔离，模块脚本无法跨域窃取业务接口或主窗口令牌。',
  },
];

const failoverAndConfigItems: Array<{ term: string; desc: string }> = [
  {
    term: 'backend.groups 主备两域原子容灾',
    desc: `apps/client/remote_config.json 通过 backend.groups 将 OCR 识别、给分记录、上传与辅助 API 编组管理：默认走主站 ${ENDPOINT_FACTS.primaryBackend}；连续超时或网络故障时原子整组切换至备站 ${ENDPOINT_FACTS.fallbackBackend}，并在 ${ENDPOINT_FACTS.failoverCooldownSeconds} 秒冷却期满后自动探测回切主站。`,
  },
  {
    term: '多源远程配置与 GitCode API v5',
    desc: 'apps/client/src/utils/remote_config.ts 支持从国内直连源、GitCode API v5 及内置快照（hbu_remote_config_snapshot）分级拉取远程配置，彻底消除单一代码托管站在国内校园网下的连接抖动。',
  },
  {
    term: '外置静态资源三级缓存',
    desc: `宿舍楼栋映射等高频变动大体量字典托管于官网 CDN（${ENDPOINT_FACTS.dormitoryManifestUrl}），由 static_resource_cache.js 执行「内存 → 本地版本化缓存 → 远程清单」三级读取。`,
  },
];

const sqliteMigrations: Array<readonly [ver: string, target: string, purpose: string]> = [
  ['v1', 'PRAGMA journal_mode = WAL', '开启 SQLite Write-Ahead Logging 并发读写模式，消除后台预热与前台切页锁表卡顿。'],
  ['v2', 'chaoxing_checkin_log', '持久化学习通辅助签到操作历史与状态审计记录。'],
  ['v3', 'app_usage_*（4 张表）', '本机可控的会话、日汇总与功能频次统计表，支撑离线健康度与分时段快捷推荐。'],
  ['v5', 'auth_cookie_v2', '多域名会话 Cookie 结构化持久化表（覆盖 CAS、教务、超星、一码通与图书馆域）。'],
  ['v6', 'custom_schedule_courses.color', '幂等扩展自定义课程与 AI 导课的 16 色主题色板列。'],
  ['v7', 'personal_events', '时间画布个人日程表（按 student_id 与 date 索引，支持任意起止分钟与跨端云同步）。'],
];

const offlineCacheDesign: string[] = [
  '私有业务快照表（按 student_id 隔离，教师模式采用 teacher:{accountId}:{semester} 命名空间）：涵盖 grades_cache、grade_teacher_cache（IMMEDIATE 事务并发安全合并）、schedule_cache、exams_cache、ranking_cache、academic_progress_cache、training_plan_cache、studentinfo_cache、calendar_cache、electricity_cache、transaction_cache、ai_session_cache 及细分离线快照表。',
  '公共字典缓存表（按 cache_key 索引）：涵盖 qxzkb_public_cache（全校课表与班级课表网格）与 library_public_cache（馆藏 OPAC 检索），多账号切换可共享公共字典而绝不串号私有数据。',
  '快速失败与静默预热闭环：冷启动首帧直接读取本地 SQLite 快照实现秒开；处于弱网或教务夜间维护时，SessionCoordinator 与 jwxtMaintenance.ts 快速截断超时等待、回退缓存并展示带 sync_time 的非阻塞离线横幅；网络恢复后后台自动静默预热并刷新桌面小组件快照（widget_snapshot.ts，上限 32 KB Schema 强校验）。',
];

export default function ArchitectureDataFlow() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="架构与数据流"
        lead={`本页深入拆解 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）客户端从前端请求发出、系统密钥环凭据存取、主备双域云端容灾，到 Rust 会话守卫与 SQLite WAL 离线快照落盘的完整端到端数据链路。`}
      />

      <DocSection id="transport-topology" title="1. 请求传输拓扑：原生 IPC 与双端口回环隔离">
        <DefinitionList items={transportChannels} />
      </DocSection>

      <DocSection id="credential-and-envelope" title="2. 凭据安全生命周期：OS Keyring 与密钥信封">
        <Callout tone="info" title="架构演进说明：系统级硬件/原生密钥环已全面取代早期数据库编码存储">
          客户端<strong>不在 SQLite 中存储明文或简单编码密码</strong>。密码写入操作系统原生密钥环后，SQLite{' '}
          <code>user_sessions.encrypted_password</code> 列仅写入固定哨兵标记 <code>&quot;__keyring__&quot;</code>；历史空值或升级迁移由{' '}
          <code>normalize_user_sessions_nulls</code> 与显式安全迁移处理，敏感扩展配置则由 <code>secret_envelope.rs</code> 主密钥信封加密保护。
        </Callout>

        <table>
          <thead>
            <tr>
              <th>目标操作系统</th>
              <th>底层密钥环后端实现</th>
              <th>持久化与隔离机制</th>
            </tr>
          </thead>
          <tbody>
            {CREDENTIAL_STORE_FACTS.map((item) => (
              <tr key={item.os}>
                <td>
                  <strong>{item.os}</strong>
                </td>
                <td>
                  <code>{item.backend}</code>
                </td>
                <td>{item.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="cloud-failover-and-sync" title="3. 云端两域原子容灾、远程配置与加密云同步">
        <DefinitionList items={failoverAndConfigItems} />
        <p>
          <strong>跨设备云同步（cloud_sync.ts）</strong>：仅同步用户设置、自定义课程与 <code>personal_events</code> 个人日程；每次请求先向边缘网关换取一次性挑战码并携带{' '}
          <code>x-cloud-sync-challenge</code> 提交，同时严格遵循「学校教务官方成绩权威优先」契约（<code>cloud_sync_grades_authority_contract</code>），防止旧云端缓存覆盖最新出分。
        </p>
      </DocSection>

      <DocSection id="sqlite-and-offline" title="4. SQLite WAL 演进迁移与全链路离线数据流">
        <p>
          本地数据库由 <code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/</code> 统一托管，启动时经 <code>schema_migrations</code> 表执行幂等结构演进：
        </p>
        <table>
          <thead>
            <tr>
              <th>迁移版本</th>
              <th>核心库表 / 特性</th>
              <th>数据流职责</th>
            </tr>
          </thead>
          <tbody>
            {sqliteMigrations.map(([ver, target, purpose]) => (
              <tr key={ver}>
                <td>
                  <code>{ver}</code>
                </td>
                <td>
                  <code>{target}</code>
                </td>
                <td>{purpose}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 id="offline-fast-fail">离线快照分层与静默预热机制</h3>
        <ul>
          {offlineCacheDesign.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </DocSection>

      <DocSection id="rust-http-session" title="5. Rust 会话守卫与多源 Cookie 桥接">
        <p>
          <code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/</code> 中的 <code>HbutClient</code> 维护共享 <code>Arc&lt;Jar&gt;</code> Cookie 容器（融合门户 CAS、教务、超星、一码通与图书馆互通）以及物理隔离的独立{' '}
          <code>ocr_client</code>（防止第三方辅助请求携带校内会话 Cookie）。当业务请求检测到会话过期时，<code>modules/session_guard.rs</code> 在冷却窗口保护下自动从系统密钥环提取凭据完成 CAS AES-CBC 重登与超星教务补票，随后对上层业务透明重放原请求。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="6. 受控源码证据索引">
        <ul>
          <li>
            <strong>请求适配与远程容灾</strong>：<code>apps/client/src/utils/axios_adapter.ts</code>、<code>apps/client/src/utils/remote_config.ts</code>、<code>apps/client/src/utils/cloud_sync.ts</code>、<code>apps/client/src/utils/static_resource_cache.js</code>。
          </li>
          <li>
            <strong>原生密钥环与密钥信封</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/credential_store.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/secret_envelope.rs</code>、<code>apps/client/src-tauri/src/android_keyring.rs</code>。
          </li>
          <li>
            <strong>SQLite 迁移、缓存与加密备份</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/migrations.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/cache.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/backup.rs</code>。
          </li>
          <li>
            <strong>Rust HTTP 会话内核</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/mod.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/http_client/session.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/session_guard.rs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="平台与 Tauri v2 内核" href="/docs/platform-tauri">
          了解五端编译裁剪矩阵、Rust 四层职责与 Workspace 子库划分。
        </DocCard>
        <DocCard title="配置说明全字典" href="/docs/configuration">
          查阅 remote_config.json 与 backend.groups 的完整 JSON 结构定义。
        </DocCard>
        <DocCard title="安全与隐私架构" href="/docs/security-privacy">
          审视密钥环保护、双端口跨源隔离与防泄漏门禁的完整威胁模型。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
