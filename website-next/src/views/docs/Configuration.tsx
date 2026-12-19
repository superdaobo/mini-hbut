import Link from 'next/link';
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
  CLIENT_SCALE_FACTS,
  ENDPOINT_FACTS,
  PORT_FACTS,
  PRODUCT_FACTS,
} from '@/content/docsFacts';

const uiAndLocaleSettings: Array<{ term: string; desc: string }> = [
  {
    term: `正交双主题（${CLIENT_SCALE_FACTS.themes.join(' / ')}）`,
    desc: '取代早期固定的多套色板预设，「经典」注重清晰稳重的实色层次，「液态玻璃（Liquid Glass）」提供半透明折射底栏与跟手高光（在减弱透明度/低端 WebView 下自动降级），两者均可叠加浅色/深色/跟随系统模式且切换完全可逆。',
  },
  {
    term: `三种独立首页布局（${CLIENT_SCALE_FACTS.homeLayouts.join(' / ')}）`,
    desc: '「简约」展示完整分类仪表盘；「此刻（Glance）」聚焦下一节课与折叠今日待办；「单手（Pocket）」将切换栏与搜索框下沉至拇指热区。切换主题绝不会重置你的首页布局或快捷入口顺序。',
  },
  {
    term: `三语实时国际化（${CLIENT_SCALE_FACTS.supportedLanguages.join(' / ')}）`,
    desc: '持久化于本地语言偏好键，切换后全站导航、教务标签、错误分类与弹窗文案无需重启即时响应。',
  },
  {
    term: '字体缓存与本地快捷推荐学习',
    desc: '支持系统默认字体与得意黑（SmileySans）等子集字体 CDN 预缓存；「分时段服务快捷方式学习」默认关闭，开启后仅在本机统计近 14 天使用频次，支持随时暂停或一键清零。',
  },
];

const remoteConfigSample = `{
  "backend": {
    "groups": [
      { "id": "mini", "base": "${ENDPOINT_FACTS.primaryBackend}" },
      { "id": "hf-prod", "base": "${ENDPOINT_FACTS.fallbackBackend}" }
    ],
    "failover": {
      "enabled": true,
      "failure_ttl_seconds": ${ENDPOINT_FACTS.failoverCooldownSeconds},
      "max_attempts_per_request": 2
    }
  },
  "announcements": {
    "ticker": [],
    "pinned": [],
    "confirm": [],
    "list": []
  },
  "force_update": {
    "min_version": "1.2.0",
    "message": "当前版本过低，请更新后继续使用。",
    "download_url": "${ENDPOINT_FACTS.officialSite}"
  },
  "ocr": {
    "endpoint": "${ENDPOINT_FACTS.primaryBackend}/api/ocr/recognize",
    "local_fallback_endpoints": [
      "${ENDPOINT_FACTS.fallbackBackend}/api/ocr/recognize"
    ],
    "enabled": true
  },
  "cloud_sync": {
    "enabled": true,
    "mode": "proxy",
    "proxy_endpoint": "${ENDPOINT_FACTS.primaryBackend}/api/cloud-sync",
    "fallback_endpoints": [
      "${ENDPOINT_FACTS.fallbackBackend}/api/cloud-sync"
    ],
    "secret_ref": "kv1-main",
    "timeout_ms": 12000,
    "cooldown_seconds": 180
  },
  "ai_models": [
    { "label": "Qwen-Plus", "value": "qwen-plus" },
    { "label": "Qwen-Max", "value": "qwen-max" },
    { "label": "DeepSeek-R1", "value": "deepseek-r1" },
    { "label": "Doubao1.5-Pro", "value": "doubao-1.5-pro" }
  ],
  "module_center": {
    "channel": "main",
    "modules": []
  },
  "config_admin_ids": []
}`;

const remoteConfigDict: Array<readonly [key: string, type: string, desc: string]> = [
  [
    'backend.groups / failover',
    'Object',
    `核心多活容灾组：按顺序定义主网关（mini）与备用网关（hf-prod）。主站超时或返回 5xx 时原子切换整组业务（OCR、给分记录、云同步代理等），冷却 ${ENDPOINT_FACTS.failoverCooldownSeconds}s 后自动探活回切。`,
  ],
  [
    'announcements.{ticker,pinned,confirm,list}',
    'Object',
    '顶部绿点公告中心数据源：分别控制横向滚动通知、置顶重要提醒、首次必读确认弹窗与常规历史公告列表。',
  ],
  [
    'force_update',
    'Object',
    '最低兼容版本门禁（min_version）：当学校接口发生重大破坏性变更导致远古客户端无法工作时引导用户升级。',
  ],
  [
    'ocr',
    'Object',
    '融合门户图形验证码自动识别配置，支持主端点与 fallback 端点自动轮询，全部不可达时平滑降级为手动输入。',
  ],
  [
    'cloud_sync',
    'Object',
    '跨端加密云同步网关参数（proxy_endpoint、secret_ref、timeout_ms 与 180s cooldown_seconds 冷却保护）。',
  ],
  [
    'ai_models & ai_entry_url_template',
    'Array / String',
    'AI 校园助手可选大模型列表（Qwen / DeepSeek / Doubao）及一码通数字人助手会话模板。',
  ],
  [
    'module_center',
    'Object',
    '扩展模块默认订阅渠道（main / dev / latest）与内置模块卡片排序元数据。',
  ],
  [
    'config_admin_ids',
    'string[]',
    '允许在「我的」页显式看到本地「配置工具（ConfigEditor）」草稿编辑入口的维护者账号列表。',
  ],
];

const runtimeEnvVars: Array<readonly [env: string, defaultVal: string, desc: string]> = [
  [PORT_FACTS.clientViteEnvVar, String(PORT_FACTS.clientViteDev), '客户端开发期 Vite 监听端口（避开 Windows Hyper-V 保留段）。'],
  [PORT_FACTS.httpBridgePortEnvVar, String(PORT_FACTS.httpBridgePort), '全平台本地业务 HTTP Bridge 监听端口（仅绑定 127.0.0.1）。'],
  [PORT_FACTS.httpBridgeEnableEnvVar, 'true (1)', '运行期排障开关，设为 0 或 false 可临时禁用本地 HTTP Bridge。'],
  [PORT_FACTS.moduleContentPortEnvVar, String(PORT_FACTS.moduleContentPort), '动态模块跨源静态内容服务回环端口。'],
  ['HBUT_LOCAL_AGENT_TOKEN_PATH', '%APPDATA%/mini-hbut/local-agent-token', '显式覆盖本机只读 Agent 64 位 hex 令牌文件路径。'],
  ['VITE_EXCLUDE_HIDDEN_VIEWS', '移动端构建为 1', '构建期裁剪隐藏论坛视图块以减小 Android / iOS 安装包体积。'],
  ['VITE_APP_STORE_BUILD', '商店构建为 1', '启用 Apple App Store / TestFlight 访客与审核态可见性合规策略。'],
];

const cacheTablePolicies: Array<readonly [scope: string, tables: string, strategy: string]> = [
  [
    '学生私有学业缓存',
    'grades_cache, grade_teacher_cache, schedule_cache, exams_cache, ranking_cache, academic_progress_cache, training_plan_cache, studentinfo_cache, calendar_cache',
    '按 student_id 主键隔离；冷启动首帧零等待水合，联网成功覆盖写入最新 sync_time，教务维护时自动离线兜底。',
  ],
  [
    '教师只读隔离缓存',
    '共享缓存表内 teacher:{accountId}:{semester} 独立键空间',
    '与学生缓存严格命名空间隔离，切号零串读，配合 readonly.rs 确保零教务写副作用。',
  ],
  [
    '一码通与校园服务缓存',
    'electricity_cache, transaction_cache, classroom_cache, ai_session_cache',
    '电费与流水支持离线回显；空教室使用短 TTL 缓存兼顾实时余量与防抖。',
  ],
  [
    '跨账号公共字典缓存',
    'qxzkb_public_cache, library_public_cache + app-resources 静态缓存',
    '按查询条件 cache_key 存储全校课表与馆藏检索字典；宿舍树由官网 app-resources 清单版本化热更新。',
  ],
];

export default function Configuration() {
  return (
    <>
      <DocHeader
        section="综合速查与配置字典"
        title="配置说明与 remote_config 权威字典"
        lead={`本页完整定义 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）的应用内个性化配置项、远程配置模板（apps/client/remote_config.json 与 backend.groups 容灾契约）、运行时环境变量以及 SQLite 缓存隔离策略。`}
      />

      <DocSection id="ui-and-locale" title="1. 应用内外观、首页三布局与多语言配置">
        <DefinitionList items={uiAndLocaleSettings} />
        <p>
          操作指引详见 <Link href="/docs/settings-data">设置与数据管理全量指南</Link>。
        </p>
      </DocSection>

      <DocSection id="remote-config-schema" title="2. 远程配置（remote_config.json）完整结构与字段字典">
        <p>
          客户端通过 <code>apps/client/src/utils/remote_config.ts</code> 按「短期内存 → 多源远端（含 GitCode API v5 直连通道）→ 本地{' '}
          <code>hbu_remote_config_snapshot</code> → 内置 <code>remote_config_defaults.ts</code>」顺序加载配置，确保任何单一代码托管站波动均不影响客户端正常使用：
        </p>
        <CodeBlock code={remoteConfigSample} lang="json" />

        <table>
          <thead>
            <tr>
              <th>顶层字段路径</th>
              <th>类型</th>
              <th>运行时行为与容灾说明</th>
            </tr>
          </thead>
          <tbody>
            {remoteConfigDict.map(([key, type, desc]) => (
              <tr key={key}>
                <td>
                  <code>{key}</code>
                </td>
                <td>{type}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="env-variables" title="3. 开发者与高级排障环境变量参考">
        <table>
          <thead>
            <tr>
              <th>环境变量名</th>
              <th>默认值</th>
              <th>作用说明</th>
            </tr>
          </thead>
          <tbody>
            {runtimeEnvVars.map(([env, defaultVal, desc]) => (
              <tr key={env}>
                <td>
                  <code>{env}</code>
                </td>
                <td>
                  <code>{defaultVal}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="sqlite-cache-policy" title="4. 本地 SQLite 缓存分层与静态资源清单">
        <table>
          <thead>
            <tr>
              <th>数据作用域</th>
              <th>对应 SQLite 表 / 存储层</th>
              <th>隔离与刷新策略</th>
            </tr>
          </thead>
          <tbody>
            {cacheTablePolicies.map(([scope, tables, strategy]) => (
              <tr key={scope}>
                <td>
                  <strong>{scope}</strong>
                </td>
                <td>
                  <code>{tables}</code>
                </td>
                <td>{strategy}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Callout tone="info" title="外置静态资源热更新契约">
          全校宿舍楼栋房间映射不再硬编码于客户端二进制内，而是由线上官网静态清单{' '}
          <code>website-next/public/app-resources/dormitory/manifest.json</code> 统一分发，部署脚本强制保护该目录不被清理。
        </Callout>
      </DocSection>

      <DocSection id="source-evidence" title="5. 配置文件与源码索引">
        <ul>
          <li>
            <strong>远程配置模板与加载器</strong>：<code>apps/client/remote_config.json</code>、<code>apps/client/src/utils/remote_config.ts</code>、<code>apps/client/src/utils/remote_config_defaults.ts</code>、<code>apps/client/src/components/ConfigEditor.vue</code>。
          </li>
          <li>
            <strong>界面、字体与应用偏好</strong>：<code>apps/client/src/config/ui_settings.ts</code>、<code>apps/client/src/utils/ui_settings.ts</code>、<code>apps/client/src/utils/app_settings.ts</code>、<code>apps/client/src/utils/font_settings.ts</code>。
          </li>
          <li>
            <strong>外置静态字典与 CDN 缓存头</strong>：<code>website-next/public/app-resources/dormitory/manifest.json</code>、<code>edgeone.json</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="设置与数据管理指南" href="/docs/settings-data">
          从用户视角查看云同步、内存加密备份与导出中心使用方法。
        </DocCard>
        <DocCard title="架构与数据流" href="/docs/architecture">
          深入理解 backend.groups 故障转移状态机与 SQLite WAL 迁移细节。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
