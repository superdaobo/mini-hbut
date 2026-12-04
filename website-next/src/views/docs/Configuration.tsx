import Link from 'next/link';
import { Callout, CodeBlock, DocHeader, DocSection, Steps } from '@/components/docs/Doc';

const calloutLinkCls =
  'text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600';
const inlineCodeCls =
  'rounded-[5px] border border-black/[0.08] bg-black/[0.06] px-[0.4em] py-[0.12em] font-mono text-[0.86em] text-ink';

const themePresets: ReadonlyArray<{ name: string; type: string; color: string; scenario: string }> = [
  { name: '校园晴空', type: '亮色', color: '#2563eb', scenario: '日常学习，清爽稳定' },
  { name: '深海石墨', type: '暗色', color: '#60a5fa', scenario: '夜间护眼，低亮度' },
  { name: '薄荷森林', type: '鲜明', color: '#059669', scenario: '柔和护眼，信息清晰' },
  { name: '夕照暖橙', type: '鲜明', color: '#f97316', scenario: '高识别度，功能入口' },
  { name: '极简岩灰', type: '中性', color: '#334155', scenario: '信息密集，高效操作' },
];

const uiTuningOptions: ReadonlyArray<readonly [option: string, values: string, desc: string]> = [
  ['卡片风格', 'glass / solid / outline', '毛玻璃（半透明模糊）、实色填充、描边线框'],
  ['导航样式', 'floating / pill / compact', '浮动按钮、胶囊标签、紧凑模式'],
  ['界面密度', 'comfortable / balanced / compact', '舒适（大间距）、均衡、紧凑（小间距）'],
  ['图标风格', 'duotone / line / mono', '双色图标、线条图标、单色图标'],
  ['背景装饰', 'mesh / grain / none', '网格背景、颗粒噪点、纯色'],
];

const scaleParams: ReadonlyArray<readonly [key: string, desc: string]> = [
  ['radiusScale', '圆角缩放'],
  ['fontScale', '字号缩放'],
  ['spaceScale', '间距缩放'],
  ['motionScale', '动画速度缩放'],
  ['surfaceOpacity', '卡片透明度'],
  ['borderOpacity', '边框透明度'],
];

const serviceEndpoints: ReadonlyArray<readonly [name: string, desc: string, fallback: string]> = [
  ['OCR 服务地址', '验证码识别服务的 URL；用于登录时自动识别验证码。', '由远程配置下发'],
  ['临时文件上传地址', '课表图片等临时文件上传服务的 URL。', '由远程配置下发'],
  ['云同步中转地址', '课表/设置云同步的中转服务 URL。', '由远程配置下发'],
  ['云同步秘钥引用', '标识使用哪个 KV 命名空间的引用名称。', 'kv1-main'],
];

const moduleParams: ReadonlyArray<readonly [param: string, def: string, range: string, desc: string]> = [
  ['请求超时（ms）', '15000', '5000 - 60000', '网络请求的最大等待时间'],
  ['探针超时（ms）', '8000', '3000 - 30000', '功能测速时每个目标的超时时间'],
  ['电费查询重试', '2', '0 - 5', '电费查询失败后的重试次数'],
  ['空教室查询重试', '2', '0 - 5', '空教室查询失败后的重试次数'],
  ['重试延迟（ms）', '1000', '500 - 10000', '两次重试之间的等待间隔'],
  ['移动端预览线程', '3', '1 - 8', '移动端文件预览的并发数'],
  ['移动端下载线程', '4', '1 - 8', '移动端文件下载的并发数'],
  ['桌面端预览线程', '4', '1 - 12', '桌面端文件预览的并发数'],
  ['桌面端下载线程', '6', '1 - 12', '桌面端文件下载的并发数'],
  ['云同步冷却（s）', '180', '10 - 3600', '云同步操作的通用冷却时间'],
  ['上传冷却（s）', '120', '120 - 3600', '云同步上传的最小间隔'],
  ['下载冷却（s）', '10', '10 - 3600', '云同步下载的最小间隔'],
];

const speedTestTargets: readonly string[] = [
  'OCR 服务',
  '临时上传',
  '云同步',
  '融合门户',
  '教务系统',
  '超星学习通',
  '一卡通',
  '图书馆',
];

const fontOptions: ReadonlyArray<readonly [name: string, id: string, source: string, desc: string]> = [
  ['默认', 'default', '系统内置', '使用操作系统默认中文字体'],
  ['得意黑', 'deyihei', 'CDN 下载', '开源免费装饰字体，所有平台可用，推荐下载缓存'],
  ['黑体', 'heiti', '系统内置', 'Noto Sans SC / 微软雅黑'],
  ['宋体', 'songti', '系统内置', 'Noto Serif SC / 宋体'],
  ['楷体', 'kaiti', '系统内置', 'LXGW WenKai / 楷体_GB2312'],
  ['仿宋', 'fangsong', '系统内置', '仿宋_GB2312'],
];

const notificationPrefs: ReadonlyArray<readonly [key: string, desc: string]> = [
  ['hbu_bg_student_id', '后台检查使用的学号（自动填充）'],
  ['hbu_bg_api_base', 'API 基础地址（自动配置）'],
  ['hbu_bg_enable_grade', '是否启用成绩通知（true/false）'],
  ['hbu_bg_enable_exam', '是否启用考试提醒（true/false）'],
  ['hbu_bg_enable_power', '是否启用电费监控（true/false）'],
  ['hbu_bg_interval_min', '检查间隔（分钟），最小 15 分钟'],
  ['hbu_bg_dorm_selection', '宿舍选择（JSON 格式，自动保存）'],
];

const announcementFields: ReadonlyArray<readonly [field: string, type: string, desc: string]> = [
  ['ticker', '数组', '滚动公告列表，在首页顶部横向滚动显示'],
  ['pinned', '数组', '置顶公告，始终显示在首页最上方'],
  ['confirm', '数组', '需确认公告，用户必须点击确认后才能继续使用'],
  ['list', '数组', '普通公告列表，在公告页面展示'],
];

const forceUpdateFields: ReadonlyArray<readonly [field: string, desc: string]> = [
  ['min_version', '最低版本号（如 "1.2.0"），低于此版本的客户端将被强制更新'],
  ['message', '更新提示消息'],
  ['download_url', '下载链接'],
];

const ocrFields: ReadonlyArray<readonly [field: string, desc: string]> = [
  ['endpoint', '主 OCR 服务地址'],
  ['endpoints', '备用 OCR 端点列表（数组）'],
  ['local_fallback_endpoints', '本地回退端点（如局域网内的 OCR 服务）'],
  ['enabled', '是否启用 OCR 功能'],
];

const cloudSyncFields: ReadonlyArray<readonly [field: string, desc: string]> = [
  ['enabled', '是否启用云同步'],
  ['mode', '同步模式，推荐 "proxy"（通过中转服务）'],
  ['proxy_endpoint', '中转服务地址'],
  ['secret_ref', 'KV 命名空间引用名称'],
  ['timeout_ms', '超时时间（毫秒）'],
  ['cooldown_seconds', '冷却时间（秒）'],
];

const defaultAiModels: readonly string[] = ['Qwen-Plus', 'Qwen-Max', 'DeepSeek-R1', 'Doubao1.5-Pro'];

const resourceShareFields: ReadonlyArray<readonly [field: string, desc: string]> = [
  ['endpoint', 'WebDAV 服务地址'],
  ['username / password', 'WebDAV 认证凭据'],
  ['office_preview_proxy', 'Office 文件在线预览代理地址'],
  ['temp_upload_endpoint', '临时文件上传地址'],
];

const remoteConfigExample = `{
  "announcements": {
    "ticker": [
      { "id": "ticker-001", "title": "滚动公告标题", "summary": "简短描述", "content": "<p>HTML 内容</p>", "image": "https://...", "updated_at": "2026-01-25" }
    ],
    "pinned": [
      { "id": "pinned-001", "title": "置顶公告", "summary": "...", "content": "...", "pinned": true }
    ],
    "confirm": [
      { "id": "confirm-001", "title": "需确认公告", "require_confirm": true, "content": "..." }
    ],
    "list": [
      { "id": "notice-001", "title": "普通公告", "summary": "...", "content": "..." }
    ]
  },
  "force_update": {
    "min_version": "1.2.0",
    "message": "请更新到最新版本",
    "download_url": "https://github.com/superdaobo/mini-hbut/releases"
  },
  "ocr": {
    "endpoint": "http://your-ocr-server:5080/api/ocr/recognize",
    "enabled": true
  },
  "cloud_sync": {
    "enabled": true,
    "mode": "proxy",
    "proxy_endpoint": "https://your-sync-service/api/cloud-sync",
    "secret_ref": "kv1-main",
    "timeout_ms": 12000,
    "cooldown_seconds": 180
  },
  "ai_models": [
    { "label": "Qwen-Plus", "value": "qwen-plus" },
    { "label": "DeepSeek-R1", "value": "deepseek-r1" }
  ],
  "config_admin_ids": []
}`;

const ocrApiSpec = `POST /api/ocr/recognize
Content-Type: application/json

请求体：
{ "image": "<base64 编码的验证码图片>" }

成功响应：
{ "success": true, "result": "ABCD" }

失败响应：
{ "success": false, "error": "识别失败" }`;

const wranglerTomlExample = `name = "mini-hbut-cloud-sync"
main = "src/index.js"
compatibility_date = "2026-03-05"

[vars]
RATE_LIMIT_SECONDS = "60"
RATE_LIMIT_UPLOAD_SECONDS = "120"
RATE_LIMIT_DOWNLOAD_SECONDS = "10"
RATE_LIMIT_PING_SECONDS = "15"

[[kv_namespaces]]
binding = "SYNC_KV"
id = "你的生产 KV ID"
preview_id = "你的预览 KV ID"`;

const workerApiEndpoints: ReadonlyArray<readonly [path: string, method: string, desc: string]> = [
  ['/sync/ping', 'GET', '健康检查'],
  ['/sync/upload', 'POST', '上传用户数据（student_id + payload）'],
  ['/sync/download', 'GET', '下载用户数据（query: student_id）'],
];

const cloudSyncClientConfig = `{
  "cloud_sync": {
    "enabled": true,
    "mode": "proxy",
    "proxy_endpoint": "https://your-proxy-service/api/cloud-sync",
    "secret_ref": "kv1-main"
  }
}`;

const cacheStrategyRows: ReadonlyArray<readonly [type: string, ttl: string, desc: string]> = [
  ['短时缓存', '30 秒', '实时性要求高的数据（如排名）'],
  ['默认缓存', '5 分钟', '一般查询数据'],
  ['长时缓存', '3 天', '成绩、课表等不常变化的数据'],
  ['超长缓存', '7 天', '校历、培养方案等极少变化的数据'],
];

export default function Configuration() {
  return (
    <>
      <DocHeader
        section="历史文档"
        title="配置"
        lead="Mini-HBUT 提供丰富的配置选项。本页详细说明每个可设置的选项、远程配置结构、以及如何自行部署 OCR 服务和云同步文件服务器。"
      />

      <Callout tone="info" title="历史文档">
        本页为旧版配置说明，仅保留作参考，部分细节可能已与当前版本不一致。新版设置、缓存、导出与云同步说明请优先阅读{' '}
        <Link href="/docs/settings-data" className={calloutLinkCls}>
          设置与数据
        </Link>
        ；涉及令牌与敏感信息边界可同时参考{' '}
        <Link href="/docs/security-privacy" className={calloutLinkCls}>
          安全与隐私
        </Link>
        。
      </Callout>

      {/* ===== 应用设置 ===== */}
      <DocSection id="app-settings" title="应用设置">
        <p>打开应用后，点击底部导航的「我的」→「设置」即可进入设置中心。设置分为外观、后端、调试三大模块。</p>

        <h3 id="appearance">外观设置</h3>
        <p>Mini-HBUT 提供高度可定制的界面外观。</p>

        <h4>主题预设</h4>
        <p>内置 5 套精心设计的主题：</p>
        <table>
          <thead>
            <tr>
              <th>名称</th>
              <th>类型</th>
              <th>主色</th>
              <th>适用场景</th>
            </tr>
          </thead>
          <tbody>
            {themePresets.map((t) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>{t.type}</td>
                <td>
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    <span
                      className="inline-block h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: t.color }}
                      aria-hidden
                    />
                    <code>{t.color}</code>
                  </span>
                </td>
                <td>{t.scenario}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>界面微调选项</h4>
        <table>
          <thead>
            <tr>
              <th>选项</th>
              <th>可选值</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {uiTuningOptions.map(([option, values, desc]) => (
              <tr key={option}>
                <td>
                  <strong>{option}</strong>
                </td>
                <td>
                  <code>{values}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>快捷交互方案</h4>
        <p>预定义的交互参数组合，影响圆角、字号、间距和动画速度：</p>
        <ul>
          <li>
            <strong>mobile_focus：</strong>适合移动端操作，大圆角、大字号、大间距、慢动画
          </li>
          <li>
            <strong>desktop_dense：</strong>适合桌面端，小圆角、标准字号、紧凑间距、快动画
          </li>
          <li>
            <strong>presentation：</strong>演示模式，中等圆角、大字号、适中间距、适中动画
          </li>
        </ul>

        <h4>缩放参数</h4>
        <p>每套主题和交互方案包含以下缩放因子（0.8 ~ 1.4）：</p>
        <ul>
          {scaleParams.map(([key, desc]) => (
            <li key={key}>
              <code>{key}</code> - {desc}
            </li>
          ))}
        </ul>

        <h3 id="backend-settings">后端设置</h3>
        <p>后端设置控制 Mini-HBUT 与外部服务的连接方式。进入方式：设置 → 后端。</p>

        <h4>配置源</h4>
        <ul>
          <li>
            <strong>启用远程配置（推荐）：</strong>应用启动时自动拉取服务端的远程配置，覆盖 OCR 端点、云同步地址等。
          </li>
          <li>
            <strong>仅本地配置：</strong>关闭远程配置，完全使用本地手动填写的地址。适合网络受限或自架服务的场景。
          </li>
        </ul>

        <h4>服务地址</h4>
        <table>
          <thead>
            <tr>
              <th>配置项</th>
              <th>说明</th>
              <th>默认值</th>
            </tr>
          </thead>
          <tbody>
            {serviceEndpoints.map(([name, desc, fallback]) => (
              <tr key={name}>
                <td>
                  <strong>{name}</strong>
                </td>
                <td>{desc}</td>
                <td>
                  <code>{fallback}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>模块参数</h4>
        <p>以下参数影响应用的网络行为，修改后自动保存并立即生效：</p>
        <table>
          <thead>
            <tr>
              <th>参数</th>
              <th>默认值</th>
              <th>范围</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {moduleParams.map(([param, def, range, desc]) => (
              <tr key={param}>
                <td>
                  <strong>{param}</strong>
                </td>
                <td>
                  <code>{def}</code>
                </td>
                <td className="whitespace-nowrap">{range}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>功能测速</h4>
        <p>设置中心提供并发测速功能，可同时测试以下服务的延迟：</p>
        <ul className="not-prose my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {speedTestTargets.map((target) => (
            <li
              key={target}
              className="rounded-sm border border-black/[0.08] bg-white px-3 py-2 text-center text-[13.5px] text-ink-muted"
            >
              {target}
            </li>
          ))}
        </ul>
        <p>
          测速结果以颜色标记延迟等级：
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-ok" aria-hidden />
            良好（&lt;500ms）
          </span>
          、
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-warn" aria-hidden />
            一般（500-2000ms）
          </span>
          、
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-bad" aria-hidden />
            较差（&gt;2000ms 或超时）
          </span>
          。
        </p>

        <h3 id="font-settings">字体设置</h3>
        <p>字体设置提供 6 种中文字体选择和 3 种 CDN 线路配置。</p>
        <table>
          <thead>
            <tr>
              <th>字体</th>
              <th>标识</th>
              <th>来源</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {fontOptions.map(([name, id, source, desc]) => (
              <tr key={id}>
                <td>
                  <strong>{name}</strong>
                </td>
                <td>
                  <code>{id}</code>
                </td>
                <td className="whitespace-nowrap">{source}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>CDN 线路设置</h4>
        <ul>
          <li>
            <code>auto</code>（推荐）：自动选择最快的节点，jsDelivr 优先，失败自动降级到 unpkg。
          </li>
          <li>
            <code>jsdelivr</code>：固定使用 jsDelivr CDN，国内通常较快。
          </li>
          <li>
            <code>unpkg</code>：固定使用 unpkg CDN，作为备用选择。
          </li>
        </ul>

        <h4>缓存机制</h4>
        <ul>
          <li>
            字体文件下载后存储在 IndexedDB（<code>hbu_font_binary_cache_v1</code>）中。
          </li>
          <li>
            字体选择存储在 localStorage（<code>hbu_font_settings_v1</code>）中。
          </li>
          <li>每次启动自动恢复上次选择的字体，无需重新下载。</li>
          <li>得意黑字体支持可视化下载进度条和失败重试。</li>
        </ul>

        <h3 id="notification-settings">通知设置</h3>
        <p>在「通知」页面配置后台静默检查的行为（仅移动端 Capacitor 版支持完整后台通知）。</p>
        <table>
          <thead>
            <tr>
              <th>Preferences 键</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {notificationPrefs.map(([key, desc]) => (
              <tr key={key}>
                <td>
                  <code>{key}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 id="debug-settings">调试设置</h3>
        <p>调试模块提供实时日志查看功能，便于排查问题。</p>
        <ul>
          <li>
            <strong>日志过滤：</strong>支持按级别过滤（all / debug / info / warn / error / log）。
          </li>
          <li>
            <strong>日志查看：</strong>实时滚动显示应用运行日志。
          </li>
          <li>
            <strong>日志操作：</strong>支持一键复制全部日志和清空日志。
          </li>
          <li>
            <strong>统计面板：</strong>显示日志总数、警告数和错误数。
          </li>
        </ul>
      </DocSection>

      {/* ===== 远程配置 ===== */}
      <DocSection id="remote-config" title="远程配置">
        <p>
          Mini-HBUT 支持从服务端拉取远程配置（<code>remote_config.json</code>），用于动态下发公告、OCR
          端点、云同步配置、AI 模型列表等信息，无需更新客户端即可调整行为。
        </p>

        <h3>远程配置拉取流程</h3>
        <Steps
          items={[
            <div key="sources">
              <p>应用启动时，依次尝试以下源获取远程配置：</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[15px]">
                <li>GitCode Raw（国内直连最快）</li>
                <li>gh-proxy 代理（GitHub 代理）</li>
                <li>GitHub 直连（海外/VPN 用户）</li>
              </ul>
            </div>,
            '成功获取后缓存到本地，后续离线时使用缓存版本。',
            '如果用户关闭了「启用远程配置」，则跳过拉取，仅使用本地设置。',
          ]}
        />

        <h3>远程配置字段详解</h3>
        <p>
          以下是 <code>remote_config.json</code> 的完整字段说明：
        </p>

        <h4>
          <code>announcements</code> - 公告系统
        </h4>
        <table>
          <thead>
            <tr>
              <th>字段</th>
              <th>类型</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {announcementFields.map(([field, type, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{type}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>每条公告包含：id、title、summary、content（HTML）、image、link、updated_at。</p>

        <h4>
          <code>force_update</code> - 强制更新
        </h4>
        <table>
          <thead>
            <tr>
              <th>字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {forceUpdateFields.map(([field, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>
          <code>ocr</code> - 验证码识别
        </h4>
        <table>
          <thead>
            <tr>
              <th>字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {ocrFields.map(([field, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>
          <code>cloud_sync</code> - 云同步
        </h4>
        <table>
          <thead>
            <tr>
              <th>字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {cloudSyncFields.map(([field, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>
          <code>ai_models</code> - AI 模型列表
        </h4>
        <p>数组格式，每项包含 label（显示名称）和 value（模型标识）。当前默认模型：</p>
        <ul className="not-prose my-3 flex flex-wrap gap-2">
          {defaultAiModels.map((model) => (
            <li
              key={model}
              className="rounded-full border border-black/[0.08] bg-white px-3 py-1 text-[13.5px] text-ink"
            >
              {model}
            </li>
          ))}
        </ul>

        <h4>
          <code>resource_share</code> - 资源共享
        </h4>
        <table>
          <thead>
            <tr>
              <th>字段</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {resourceShareFields.map(([field, desc]) => (
              <tr key={field}>
                <td>
                  <code>{field}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>完整远程配置示例</h4>
        <CodeBlock lang="json" code={remoteConfigExample} />
      </DocSection>

      {/* ===== 自部署指南 ===== */}
      <DocSection id="self-deploy" title="自部署指南">
        <p>如果你希望使用自己的 OCR 服务或云同步服务器而不依赖公共服务，可以参照以下指南进行部署。</p>

        <h3 id="deploy-ocr">部署 OCR 服务</h3>
        <p>OCR 服务用于登录时自动识别教务系统的验证码图片。Mini-HBUT 使用统一的 HTTP 接口调用 OCR。</p>

        <h4>接口规范</h4>
        <CodeBlock lang="http" code={ocrApiSpec} />

        <h4>部署要求</h4>
        <ul>
          <li>
            <strong>服务器：</strong>需要一台可公网访问的服务器（或局域网内可达的服务器）。
          </li>
          <li>
            <strong>端口：</strong>默认使用 5080 端口，可自定义。
          </li>
          <li>
            <strong>HTTPS：</strong>移动端要求 HTTPS（或者移动端添加安全例外），桌面端 HTTP 也可以。
          </li>
          <li>
            <strong>CORS：</strong>需要允许跨域请求（<code>Access-Control-Allow-Origin: *</code>）。
          </li>
        </ul>

        <h4>推荐部署方式</h4>
        <ul>
          <li>
            <strong>Docker 部署（推荐）：</strong>可以使用常见的 OCR 服务 Docker 镜像（如 ddddocr、TesseractOCR 等基于
            Python 的服务），暴露 API 接口即可。
          </li>
          <li>
            <strong>HuggingFace Spaces：</strong>可以在 HuggingFace 上部署免费的 OCR 服务，公共访问。
          </li>
          <li>
            <strong>Vercel/Cloudflare Workers：</strong>如果 OCR 库支持 Serverless 环境。
          </li>
        </ul>

        <h4>配置到客户端</h4>
        <ol>
          <li>
            <strong>方式一（远程配置）：</strong>修改 remote_config.json 中的 <code>ocr.endpoint</code> 字段。
          </li>
          <li>
            <strong>方式二（本地覆盖）：</strong>在应用「设置 → 后端」中手动填写 OCR 服务地址。
          </li>
        </ol>

        <Callout tone="warn" title="注意">
          <ul className="list-disc space-y-1 pl-5">
            <li>OCR 服务仅做验证码文字识别，不涉及用户密码或学号上传。</li>
            <li>识别准确率直接影响登录成功率，建议使用针对教务验证码训练过的模型。</li>
            <li>客户端支持配置多个 OCR 端点（endpoints 数组），主端点失败后自动使用备用端点。</li>
          </ul>
        </Callout>

        <h3 id="deploy-sync">部署云同步服务（Cloudflare Workers）</h3>
        <p>云同步服务基于 Cloudflare Workers + KV 实现，用于跨设备同步课表、设置和学业数据。</p>

        <h4>前置条件</h4>
        <ul>
          <li>Cloudflare 账号（免费即可）</li>
          <li>Node.js 环境</li>
          <li>Wrangler CLI 工具</li>
        </ul>

        <h4>部署步骤</h4>
        <Steps
          items={[
            <div key="install-wrangler">
              <p className="font-semibold text-ink">安装 Wrangler 并登录：</p>
              <CodeBlock lang="bash" code={'npm i -g wrangler\nwrangler login'} />
            </div>,
            <div key="create-kv">
              <p className="font-semibold text-ink">创建 KV 命名空间：</p>
              <CodeBlock
                lang="bash"
                code={'# 生产 KV\nwrangler kv namespace create SYNC_KV\n# 预览 KV\nwrangler kv namespace create SYNC_KV --preview'}
              />
            </div>,
            <div key="wrangler-toml">
              <p className="font-semibold text-ink">配置 wrangler.toml：</p>
              <p className="mt-1">
                将 <code className={inlineCodeCls}>wrangler.toml.example</code> 复制为{' '}
                <code className={inlineCodeCls}>wrangler.toml</code>，填入 KV 的 id 和 preview_id：
              </p>
              <CodeBlock lang="toml" code={wranglerTomlExample} />
            </div>,
            <div key="set-secret">
              <p className="font-semibold text-ink">设置鉴权令牌（推荐）：</p>
              <CodeBlock lang="bash" code="wrangler secret put SYNC_API_TOKEN" />
              <p className="text-[14.5px] text-ink-subtle">如果不设置，服务将允许匿名访问。</p>
            </div>,
            <div key="deploy-worker">
              <p className="font-semibold text-ink">部署：</p>
              <CodeBlock lang="bash" code="wrangler deploy" />
              <p className="text-[14.5px] text-ink-subtle">
                部署后获得 <code className={inlineCodeCls}>https://&lt;worker-name&gt;.&lt;subdomain&gt;.workers.dev</code>{' '}
                地址。
              </p>
            </div>,
            <div key="health-check">
              <p className="font-semibold text-ink">健康检查：</p>
              <CodeBlock
                lang="bash"
                code={
                  'curl "https://your-worker.workers.dev/sync/ping"\n# 启用了 Token 时：\ncurl -H "Authorization: Bearer <TOKEN>" "https://your-worker.workers.dev/sync/ping"'
                }
              />
            </div>,
          ]}
        />

        <h4>Worker API 接口</h4>
        <table>
          <thead>
            <tr>
              <th>接口</th>
              <th>方法</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {workerApiEndpoints.map(([path, method, desc]) => (
              <tr key={path}>
                <td>
                  <code>{path}</code>
                </td>
                <td>
                  <code>{method}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4>速率限制配置</h4>
        <ul>
          <li>
            <code>RATE_LIMIT_SECONDS</code>：默认最小请求间隔（建议 ≥ 60s）
          </li>
          <li>
            <code>RATE_LIMIT_UPLOAD_SECONDS</code>：上传间隔
          </li>
          <li>
            <code>RATE_LIMIT_DOWNLOAD_SECONDS</code>：下载间隔
          </li>
          <li>
            <code>RATE_LIMIT_PING_SECONDS</code>：健康检查间隔
          </li>
        </ul>
        <p>注意：Cloudflare KV 的 expiration_ttl 最小值为 60 秒。</p>

        <h4>配置到客户端</h4>
        <p>
          <strong>推荐方式：</strong>通过中转服务（如 OCR 服务）代理 Worker API，不要在客户端直接暴露 Worker Token。
        </p>
        <p>在远程配置中设置：</p>
        <CodeBlock lang="json" code={cloudSyncClientConfig} />
        <p>或者在应用「设置 → 后端」中手动填写：</p>
        <ul>
          <li>云同步中转地址</li>
          <li>云同步秘钥引用（secret_ref）</li>
        </ul>

        <Callout tone="warn" title="安全注意事项">
          <ul className="list-disc space-y-1 pl-5">
            <li>Token 不应保存在客户端或远程配置 JSON 中，只应保存在中转服务的 Secrets 中。</li>
            <li>启用 SYNC_API_TOKEN 可防止匿名访问，建议在生产环境启用。</li>
            <li>速率限制可防止恶意刷接口，建议保持默认配置。</li>
          </ul>
        </Callout>

        <h3 id="deploy-webdav">部署 WebDAV 文件服务器（资料分享）</h3>
        <p>资料分享功能通过 WebDAV 协议连接文件服务器，你可以自行搭建 WebDAV 服务来提供学习资料共享。</p>

        <h4>推荐方案</h4>
        <ul>
          <li>
            <strong>Nginx + WebDAV 模块：</strong>轻量高效，适合有 Linux 服务器的场景。
          </li>
          <li>
            <strong>Nextcloud / ownCloud：</strong>功能丰富的自建云盘，自带 WebDAV 支持。
          </li>
          <li>
            <strong>Caddy + WebDAV：</strong>简洁配置，自动 HTTPS。
          </li>
        </ul>

        <h4>注意事项</h4>
        <ul>
          <li>
            <strong>CORS 配置：</strong>必须允许跨域（客户端从不同域名访问 WebDAV）。
          </li>
          <li>
            <strong>认证方式：</strong>支持 Basic Auth（用户名 + 密码），在远程配置中下发。
          </li>
          <li>
            <strong>HTTPS：</strong>移动端要求 HTTPS 协议。
          </li>
          <li>
            <strong>Office 预览：</strong>如需在线预览 Word/Excel/PPT，需额外配置 Office 预览代理服务（如 ONLYOFFICE
            或使用第三方转换 API）。
          </li>
        </ul>
      </DocSection>

      {/* ===== 数据缓存策略 ===== */}
      <DocSection id="cache-strategy" title="数据缓存策略">
        <p>Mini-HBUT 实现了多层缓存机制，在保证数据新鲜度的同时优化性能和离线体验。</p>

        <table>
          <thead>
            <tr>
              <th>缓存类型</th>
              <th>TTL</th>
              <th>适用数据</th>
            </tr>
          </thead>
          <tbody>
            {cacheStrategyRows.map(([type, ttl, desc]) => (
              <tr key={type}>
                <td>
                  <strong>{type}</strong>
                </td>
                <td>
                  <code>{ttl}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul>
          <li>前端使用 localStorage 缓存（最多 220 条记录，单条最大 180KB）。</li>
          <li>后端使用 SQLite 数据库持久化缓存（成绩、课表、考试、电费等）。</li>
          <li>教务系统维护期间自动检测并切换到离线缓存模式。</li>
          <li>
            缓存数据标记 <code>offline: true</code> + <code>sync_time</code> 表示为离线数据。
          </li>
        </ul>
      </DocSection>
    </>
  );
}
