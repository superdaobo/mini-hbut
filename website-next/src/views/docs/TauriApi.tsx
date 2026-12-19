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
import { PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const authPolicies: Array<{ term: string; desc: string }> = [
  {
    term: '1. Public 公开探测路由',
    desc: '如 GET /health 与已生成的单次日历文件下载 /exports/{filename}，无需携带令牌，供客户端存活探测与系统日历拉取。',
  },
  {
    term: '2. LocalData 本机只读 Agent 路由',
    desc: '严格限定 GET /local/profile、GET /local/grades、GET /local/timetable 三个只读端点，强制校验 Authorization: LocalToken <64位小写hex>（读取自 local-agent-token 文件），拒绝 Bearer 令牌混入。',
  },
  {
    term: '3. Protected 内部受保护业务路由',
    desc: '其余全部教务、选课、一码通、学习通、教师端与 AI 路由，要求来自可信应用 Origin 或携带进程级动态会话头 Authorization: Bearer $HBUT_BRIDGE_TOKEN。',
  },
];

const bridgeRouteModules: Array<readonly [modFile: string, prefix: string, capability: string]> = [
  [
    'system.rs',
    'GET /health · GET /cache/get · GET /exports/{file}',
    '桥接存活探针、受控本地缓存读取与课表 .ics 导出文件本地托管。',
  ],
  [
    'auth.rs',
    'POST /login · POST /restore_session · GET /export_cookies',
    '融合门户/超星登录握手、系统密钥环会话恢复与多域登录态查询。',
  ],
  [
    'academic.rs',
    'POST /sync_grades · /fetch_exams · /fetch_ranking · /qxzkb/* · /electricity_*',
    '学生成绩与 GPA、考试、绩点排名、空教室、培养方案、校历、全校课表及电费/流水核心查询。',
  ],
  [
    'schedule.rs',
    'POST /sync_schedule · /personal_events/* · /export_schedule_calendar',
    '学期周课表同步、自定义课程增删改、时间画布个人日程（Event）管理与 ICS 导出。',
  ],
  [
    'course_selection.rs',
    'POST /course_selection/overview · /list · /select · /drop',
    '开放选课轮次总览、多维条件检索可选课程、实时选课提交与退课刷新。',
  ],
  [
    'teacher.rs',
    'GET / POST /teacher/*（受 readonly.rs 白名单强约束）',
    '教职工专属只读路由：授课教学班、班级/教室课表网格、监考、考勤统计、工作量与工作流。',
  ],
  [
    'online_learning.rs',
    'POST /chaoxing/courses · /study_record · /inbox · /class_files',
    '学习通课程中心、6 Tab / 16 维学习统计、学习通收件箱与班级空间云盘列表。',
  ],
  [
    'library_reserve.rs',
    'POST /library/* · /library_reserve/*（含 iOS 内嵌反向代理）',
    'OPAC 馆藏检索、原生静音仓/研讨室/座位预约查询，以及 iOS 官方预约页同源代理。',
  ],
  [
    'ai.rs',
    'POST /ai_init · /ai_upload · /ai_chat · /ai_chat_stream',
    '多模型校园 AI 助手会话初始化、文档附件解析（<=20MB）与 SSE 流式对话输出。',
  ],
  [
    'proxy.rs',
    'GET /resource_share/proxy · /towergo/* · /campus_map/*',
    'WebDAV 资料分享在线预览/直链流式代理、小塔出行实时车辆与静态地图资源桥接。',
  ],
  [
    'local_data.rs',
    'GET /local/profile · /local/grades · /local/timetable',
    '面向本机外部 Agent 与个人脚本的零网络请求、纯只读 SQLite 学业快照接口。',
  ],
  [
    'debug.rs',
    'POST /debug/*（仅 #[cfg(debug_assertions)] 或显式开启调试桥）',
    '开发期 UI 自动化导航、组件截图取证与模块缓存重置（生产发布默认剥离关闭）。',
  ],
];

const tauriCommandDomains: Array<readonly [domain: string, examples: string, desc: string]> = [
  ['auth.rs & account.rs', 'login_v3, restore_session, switch_account', '融合门户/扫码/超星认证、OS Keyring 凭据读写与多账号在线无感切换。'],
  ['grades.rs & academic.rs', 'get_grades_local, sync_grades, fetch_exams, fetch_classrooms', '本地优先成绩合并、考试、排名、空教室时段查询、学籍与智慧迎新。'],
  ['schedule.rs & qxzkb.rs', 'sync_schedule, upsert_personal_event, query_qxzkb', '时间画布课表、AI 批量导课落库、个人日程 CRUD 与全校班级课表。'],
  ['course_selection.rs & teaching_eval.rs', 'fetch_course_selection_list, fetch_teaching_evaluations', '实时选退课确认与学生学评教只读进度汇总。'],
  ['teacher.rs', 'teacher_fetch_schedule, teacher_fetch_teaching_classes', '18 个教职工专属只读视图对应的 Tauri 原生命令族。'],
  ['electricity.rs & chaoxing.rs & library_reserve.rs', 'query_electricity, chaoxing_fetch_hub, reserve_library_room', '双计费电费、一码通校园码/宽带、学习通套件与原生图书馆空间预约。'],
  ['module_fetch.rs & config.rs & system.rs', 'prepare_module_bundle, module_session_fetch, ensure_http_bridge', 'Ed25519 模块验签解包、受控无 Cookie 请求代理、远程配置拉取与桥接自愈。'],
  ['notification.rs & widget.rs & update.rs', 'send_local_notification_native, write_widget_snapshot, check_update', '原生系统通知、Android/iOS 毛玻璃桌面小组件快照写入与多源更新检测。'],
];

const envelopeAndCurlExample = `# 1. 公开健康检查（无需鉴权）
curl -sS ${PORT_FACTS.httpBridgeOrigin}/health

# 2. 内部受保护路由调试示例（须在启动前配置环境变量 HBUT_BRIDGE_TOKEN）
curl -sS -X POST "${PORT_FACTS.httpBridgeOrigin}/sync_grades" \\
  -H "Authorization: Bearer $HBUT_BRIDGE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{}'

# 标准成功响应信封（http_server/response.rs）：
# {
#   "success": true,
#   "data": { ... },
#   "error": null,
#   "time": "2026-12-19 21:30:00"
# }`;

export default function TauriApi() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="Tauri API 与 HTTP Bridge 手册"
        lead={`本页提供 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）全平台默认启用的本地回环服务（${PORT_FACTS.httpBridgeOrigin}）12 大路由模块全表、三层鉴权边界，以及 Rust 传输层 210+ 个 Tauri 原生命令的分类速查。`}
      />

      <Callout tone="info" title="外部脚本接入选型建议：优先使用 /local/* 只读端点">
        如果你正在编写个人 AI 助手、桌面小工具或本地成绩课表查询脚本，<strong>请优先使用专为外部工具设计的稳定契约</strong>{' '}
        <Link href="/docs/local-agent">
          <code>GET {PORT_FACTS.httpBridgeOrigin}/local/&#123;profile,grades,timetable&#125;</code>
        </Link>
        （使用持久化 <code>LocalToken</code> 鉴权），避免直接耦合前端内部随版本演进的 <code>Bearer</code> 私有路由。
      </Callout>

      <DocSection id="bridge-basics-and-auth" title="1. 本地 HTTP Bridge 基础契约与三层鉴权">
        <p>
          桌面端（Windows / macOS / Linux）与移动端（Android / iOS）生产构建均默认开启 <code>bridge</code> feature，在进程内启动仅绑定{' '}
          <code>{PORT_FACTS.httpBridgeHost}</code> 的 Axum 服务（默认端口 <code>{PORT_FACTS.httpBridgePort}</code>，可通过{' '}
          <code>{PORT_FACTS.httpBridgePortEnvVar}</code> 覆盖；排障时可通过 <code>{PORT_FACTS.httpBridgeEnableEnvVar}=0</code> 临时关闭）。
        </p>
        <DefinitionList items={authPolicies} />
        <CodeBlock code={envelopeAndCurlExample} lang="bash" />
      </DocSection>

      <DocSection id="twelve-route-modules" title="2. HTTP Bridge 12 大领域路由模块全表">
        <p>
          全部路由集中定义于 <code>apps/client/src-tauri/src/http_server/routes/</code> 目录下：
        </p>
        <table>
          <thead>
            <tr>
              <th>路由模块文件</th>
              <th>代表性路径前缀</th>
              <th>承载业务职责</th>
            </tr>
          </thead>
          <tbody>
            {bridgeRouteModules.map(([modFile, prefix, capability]) => (
              <tr key={modFile}>
                <td>
                  <code>{modFile}</code>
                </td>
                <td>
                  <code>{prefix}</code>
                </td>
                <td>{capability}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="tauri-ipc-commands" title="3. Tauri v2 原生 IPC 命令域导览（210+ Commands）">
        <p>
          所有前端通过 <code>invokeNative(...)</code> 调用的原生命令统一收口在 <code>apps/client/src-tauri/src/transport/tauri/</code>，并由{' '}
          <code>node apps/client/scripts/sync_tauri_command_grants.mjs</code> 自动同步至 <code>apps/client/src-tauri/capabilities/main.json</code>：
        </p>
        <table>
          <thead>
            <tr>
              <th>命令模块（transport/tauri/）</th>
              <th>典型命令示例</th>
              <th>功能范围说明</th>
            </tr>
          </thead>
          <tbody>
            {tauriCommandDomains.map(([domain, examples, desc]) => (
              <tr key={domain}>
                <td>
                  <code>{domain}</code>
                </td>
                <td>
                  <code>{examples}</code>
                </td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="source-evidence" title="4. 受控源码与契约测试索引">
        <ul>
          <li>
            <strong>HTTP Bridge 监听器、鉴权与路由树</strong>：<code>apps/client/src-tauri/src/http_server/mod.rs</code>、<code>apps/client/src-tauri/src/http_server/listener.rs</code>、<code>apps/client/src-tauri/src/http_server/auth.rs</code>、<code>apps/client/src-tauri/src/http_server/response.rs</code>、<code>apps/client/src-tauri/src/http_server/routes/mod.rs</code>。
          </li>
          <li>
            <strong>Tauri 命令传输层与权限表</strong>：<code>apps/client/src-tauri/src/transport/tauri/mod.rs</code>、<code>apps/client/src-tauri/capabilities/main.json</code>。
          </li>
          <li>
            <strong>桥接与命令白名单自动化验证脚本</strong>：<code>apps/client/scripts/test_bridge_http_contract.mjs</code>、<code>apps/client/scripts/check_tauri_command_grants.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="本地 Agent 只读接口指南" href="/docs/local-agent">
          查看 /local/profile、/local/grades、/local/timetable 精确响应字段与 Python/Node 示例。
        </DocCard>
        <DocCard title="平台与 Tauri v2 内核架构" href="/docs/platform-tauri">
          了解四层 Rust 架构、Cargo Workspace 子库与窗口隔离模型。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
