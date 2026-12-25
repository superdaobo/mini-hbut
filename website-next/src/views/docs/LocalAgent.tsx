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

const tokenLocations: Array<{ term: string; desc: string }> = [
  {
    term: 'Windows（默认契约路径）',
    desc: '%APPDATA%/mini-hbut/local-agent-token（即 C:/Users/<用户名>/AppData/Roaming/mini-hbut/local-agent-token）',
  },
  {
    term: 'macOS / Linux（环境变量回退）',
    desc: '当未设置 APPDATA 与 LOCALAPPDATA 时，自动回退至 $HOME/mini-hbut/local-agent-token（Unix 系统自动设为 0600 仅当前用户可读权限）。',
  },
  {
    term: '自定义覆盖变量',
    desc: '支持通过环境变量 HBUT_LOCAL_AGENT_TOKEN_PATH 显式指定令牌文件完整路径；内容固定为 64 位小写十六进制字符串（0-9a-f），启动时若缺失自动原子生成，存在且合法则持久复用。',
  },
];

const curlSample = `# Bash / Git Bash / macOS / Linux 示例（默认固定端口 ${PORT_FACTS.httpBridgePort}）
TOKEN=$(tr -d '\\r\\n ' < "\${APPDATA:-\$HOME}/mini-hbut/local-agent-token")

curl -sS "${PORT_FACTS.httpBridgeOrigin}/local/profile" \\
  -H "Authorization: LocalToken \$TOKEN"`;

const profileResponseSample = `{
  "success": true,
  "data": {
    "student_id": "2310000001",
    "name": "张同学",
    "college": "计算机学院",
    "major": "计算机科学与技术",
    "class_name": "23计科1班",
    "grade": "2023"
  },
  "error": null,
  "time": "2026-12-19 21:30:00"
}`;

const gradesResponseSample = `{
  "success": true,
  "data": {
    "success": true,
    "student_id": "2310000001",
    "sync_time": "2026-12-19T20:15:30+08:00",
    "offline": false,
    "total_courses": 24,
    "terms": [
      {
        "term": "2025-2026-1",
        "courses": [
          {
            "term": "2025-2026-1",
            "course_name": "操作系统",
            "course_nature": "必修课",
            "credit": "3.5",
            "score": "92",
            "gpa": "4.2"
          }
        ]
      }
    ]
  },
  "error": null,
  "time": "2026-12-19 21:30:00"
}`;

const timetableResponseSample = `{
  "success": true,
  "data": {
    "success": true,
    "student_id": "2310000001",
    "offline": false,
    "meta": {
      "semester": "2025-2026-1"
    },
    "data": [
      {
        "name": "计算机网络",
        "teacher": "李老师",
        "room": "教1-302",
        "weekday": 2,
        "start_section": 3,
        "end_section": 4
      }
    ]
  },
  "error": null,
  "time": "2026-12-19 21:30:00"
}`;

const pythonSample = `import os
from pathlib import Path
import requests  # pip install requests

# 默认固定监听 127.0.0.1:4399（支持通过 HBUT_HTTP_BRIDGE_PORT 覆盖）
PORT = int(os.environ.get('HBUT_HTTP_BRIDGE_PORT', '${PORT_FACTS.httpBridgePort}'))
BASE_URL = f'http://127.0.0.1:{PORT}'

base_dir = os.environ.get('APPDATA') or os.environ.get('LOCALAPPDATA') or os.environ['HOME']
token_path = Path(os.environ.get('HBUT_LOCAL_AGENT_TOKEN_PATH') or (Path(base_dir) / 'mini-hbut' / 'local-agent-token'))
token = token_path.read_text(encoding='utf-8').strip()

resp = requests.get(
    f'{BASE_URL}/local/grades',
    headers={'Authorization': f'LocalToken {token}'},
    timeout=5,
)

payload = resp.json()
if resp.status_code != 200:
    print('访问被拒绝或无缓存:', resp.status_code, payload.get('error'))
else:
    grades_data = payload['data']
    print(f"学号: {grades_data['student_id']}, 课程总数: {grades_data['total_courses']}")`;

const nodeSample = `// Node.js 22+（内置全局 fetch，ESM 模式）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const port = process.env.HBUT_HTTP_BRIDGE_PORT || '${PORT_FACTS.httpBridgePort}';
const baseUrl = \`http://127.0.0.1:\${port}\`;

const baseDir = process.env.APPDATA || process.env.LOCALAPPDATA || process.env.HOME || '';
const tokenPath = process.env.HBUT_LOCAL_AGENT_TOKEN_PATH || join(baseDir, 'mini-hbut', 'local-agent-token');
const token = readFileSync(tokenPath, 'utf8').trim();

const resp = await fetch(\`\${baseUrl}/local/profile\`, {
  headers: { Authorization: \`LocalToken \${token}\` },
});

const body = await resp.json();
if (!resp.ok) {
  console.error('请求失败:', resp.status, body.error);
} else {
  console.log('当前登录学生档案:', body.data);
}`;

const errorCodes: Array<readonly [http: string, code: string, meaning: string, action: string]> = [
  [
    '401',
    'LOCAL_TOKEN_INVALID',
    'Authorization 头缺失、误用了 Bearer 前缀（Bearer 仅限主窗口内部桥接）、非 64 位小写 hex 或与本机令牌文件不匹配。',
    '重新从 local-agent-token 读取去空白后的 64 位 hex，确认格式为 Authorization: LocalToken <hex>。',
  ],
  [
    '401',
    'NOT_LOGGED_IN',
    'LocalToken 校验通过，但 Mini-HBUT 当前未登录学校账号（内存 user_info 为空）。',
    '引导用户在正在运行的 Mini-HBUT 客户端中完成学号登录。',
  ],
  ['403', 'STUDENT_ONLY', '当前身份无法查询学生排考。', '切换到学生账号。'],
  [
    '404',
    'NO_LOCAL_DATA',
    '用户已登录，但本地 SQLite 尚未生成对应模块的缓存行（如刚登录尚未点开过成绩或课表）。',
    '提示用户在客户端内打开一次「成绩查询」、「课表」或「考试安排」页面完成首次同步。',
  ],
  [
    '500',
    'DB_READ_FAILED',
    '本地 SQLite 缓存文件读取或反序列化异常。',
    '检查磁盘空间或重启 Mini-HBUT 触发数据库迁移自检。',
  ],
];

export default function LocalAgent() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="本地 Agent 接入指南"
        lead={`面向运行在同一台设备上的 AI Agent、MCP 工具与个人自动化脚本：通过 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）默认启用的本地回环端点 ${PORT_FACTS.httpBridgeOrigin}/local/*，零网络请求、纯只读安全读取当前登录账号的档案、成绩单、课表与学生排考快照。`}
      />

      <Callout tone="info" title={`固定默认监听地址：${PORT_FACTS.httpBridgeOrigin}（无需再翻运行日志查端口）`}>
        自当前正式架构起，本地 HTTP Bridge 在全平台 Release 构建中默认固定绑定回环地址{' '}
        <code>{PORT_FACTS.httpBridgeOrigin}</code>（仅在显式配置环境变量{' '}
        <code>{PORT_FACTS.httpBridgePortEnvVar}</code> 时才会变更端口）。服务<strong>严格只绑定 127.0.0.1</strong>，局域网与公网物理不可达。
      </Callout>

      <Callout tone="info" title="使用日程 MCP">
        在源码的 <code>tools/mini-hbut-mcp</code> 目录中构建工具。先用 <code>--demo</code> 试用，
        启用 <code>--local</code> 后才读取本机课表和排考缓存。工具使用短时签名，无需向 AI 提供令牌。
        云端模型可能收到查询结果，教室和考场默认隐藏。
      </Callout>

      <DocSection id="security-and-token" title="1. 鉴权模型与令牌文件路径">
        <p>
          <code>/local/*</code> 端点族采用独立的 <code>BridgeRoutePolicy::LocalData</code> 路由门禁，与客户端主窗口内部使用的{' '}
          <code>Bearer</code> 会话令牌严格隔离（传入 <code>Bearer</code> 会被直接拒绝）。这四个接口均为纯本地只读查询（读取内存档案快照与 SQLite{' '}
          <code>grades_cache</code> / <code>schedule_cache</code> / <code>exams_cache</code>），<strong>不会触发任何向学校教务系统的外部网络请求，也不会修改缓存时间戳</strong>。
        </p>
        <DefinitionList items={tokenLocations} />
        <CodeBlock code={curlSample} lang="bash" />
        <Callout tone="warn" title="令牌安全守则">
          持有 <code>local-agent-token</code> 即拥有本机已登录账号成绩与课表的只读权限。切勿将该文件内容硬编码进代码仓库、打印到公开日志或粘贴至外部云端提示词中。
        </Callout>
      </DocSection>

      <DocSection id="endpoints" title="2. 只读端点与响应信封规范">
        <p>
          所有 <code>200 OK</code> 响应统一包裹在 Bridge 标准 JSON 信封{' '}
          <code>{`{ "success": true, "data": <Payload>, "error": null, "time": "YYYY-MM-DD HH:MM:SS" }`}</code> 中：
        </p>

        <h3 id="endpoint-profile">
          2.1 <code>GET /local/profile</code> · 当前登录基本档案
        </h3>
        <p>读取客户端内存登录快照（<code>HbutClient.user_info</code>），返回学号、姓名、学院、专业、行政班与年级：</p>
        <CodeBlock code={profileResponseSample} lang="json" />

        <h3 id="endpoint-grades">
          2.2 <code>GET /local/grades</code> · 按学期分组全量成绩单
        </h3>
        <p>
          只读读取 SQLite <code>grades_cache</code> 并自动合并本地任课教师缓存（<code>merge_teacher_cache_into_payload</code>），按 <code>term</code> 升序聚合为 <code>terms</code> 数组：
        </p>
        <CodeBlock code={gradesResponseSample} lang="json" />

        <h3 id="endpoint-timetable">
          2.3 <code>GET /local/timetable</code> · 当前缓存课表快照
        </h3>
        <p>
          只读透传 SQLite <code>schedule_cache</code> 快照（含 <code>meta.semester</code> 与课程节次数组）并注入当前 <code>student_id</code>：
        </p>
        <CodeBlock code={timetableResponseSample} lang="json" />

        <h3 id="endpoint-exams">
          2.4 <code>GET /local/exams</code> · 学生排考
        </h3>
        <p>
          按同步时间选择当前账号的排考快照。只返回课程名、日期、起止时间和考场，不返回座位号。
          缓存未明确标记学期时，<code>meta.semester</code> 为空。
        </p>
        <CodeBlock
          code={`{
  "success": true,
  "data": {
    "success": true,
    "meta": { "semester": null },
    "sync_time": "2026-12-18T14:00:00+08:00",
    "offline": false,
    "data": [
      { "course_name": "操作系统", "date": "2027-01-04", "start_time": "08:30", "end_time": "10:30", "location": "教1-301" }
    ]
  },
  "error": null,
  "time": "2026-12-18 14:00:01"
}`}
          lang="json"
        />
      </DocSection>

      <DocSection id="error-contract" title="3. 机器可解析错误码契约">
        <p>
          当鉴权未通过或本地暂无缓存时，接口直接返回非 200 状态码与稳定错误对象 <code>{`{ "error": "<CODE>" }`}</code>：
        </p>
        <table>
          <thead>
            <tr>
              <th>HTTP 状态码</th>
              <th>error 字段值</th>
              <th>触发原因</th>
              <th>Agent 处理建议</th>
            </tr>
          </thead>
          <tbody>
            {errorCodes.map(([http, code, meaning, action]) => (
              <tr key={code}>
                <td>
                  <code>{http}</code>
                </td>
                <td>
                  <code>{code}</code>
                </td>
                <td>{meaning}</td>
                <td>{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="sdk-examples" title="4. Python 与 Node.js 最小可运行示例">
        <h3 id="example-python">Python 示例</h3>
        <CodeBlock code={pythonSample} lang="python" />
        <h3 id="example-node">Node.js（ESM）示例</h3>
        <CodeBlock code={nodeSample} lang="javascript" />
      </DocSection>

      <DocSection id="source-evidence" title="5. 受控源码证据索引">
        <ul>
          <li>
            <strong>只读数据路由与学期分组实现</strong>：<code>apps/client/src-tauri/src/http_server/routes/local_data.rs</code>。
          </li>
          <li>
            <strong>64 位 hex 令牌原子生成与持久化</strong>：<code>apps/client/src-tauri/src/http_server/local_token.rs</code>、<code>apps/client/src-tauri/src/http_server/auth.rs</code>。
          </li>
          <li>
            <strong>统一响应信封与固定 4399 回环监听</strong>：<code>apps/client/src-tauri/src/http_server/response.rs</code>、<code>apps/client/src-tauri/src/http_server/mod.rs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="Nonebot 机器人集成" href="/docs/reference/nonebot">
          查看如何基于 /local/* 只读端点安全构建个人课表与成绩提醒机器人。
        </DocCard>
        <DocCard title="数据共享与合规边界" href="/docs/data-sharing">
          对比本机 Agent 只读通道、Casdoor OIDC 身份授权与云同步的数据边界。
        </DocCard>
        <DocCard title="Tauri API 与桥接路由表" href="/docs/reference/tauri-api">
          查阅 127.0.0.1:4399 全部 12 大路由模块与 Bearer 内部鉴权边界。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
