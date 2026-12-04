import { CodeBlock, DocHeader, DocSection } from '@/components/docs/Doc';

type BridgeApi = { path: string; method: 'GET' | 'POST'; req: string; res: string };

const bridgeApis: readonly BridgeApi[] = [
  { path: '/health', method: 'GET', req: '-', res: '健康状态' },
  { path: '/login', method: 'POST', req: 'username, password, captcha?, lt?, execution?', res: '登录结果与会话' },
  { path: '/restore_session', method: 'POST', req: 'cookies', res: '恢复会话' },
  { path: '/export_cookies', method: 'GET', req: '-', res: '导出 Cookie' },
  { path: '/import_cookies', method: 'POST', req: 'cookies', res: '导入 Cookie' },
  { path: '/sync_grades', method: 'POST', req: '-', res: '成绩列表 + meta' },
  { path: '/sync_schedule', method: 'POST', req: '-', res: '课表 + meta' },
  { path: '/export_schedule_calendar', method: 'POST', req: 'student_id, semester, week, events[]', res: 'ics 链接' },
  { path: '/exports/{filename}', method: 'GET', req: '-', res: '下载 .ics 文件' },
  { path: '/fetch_exams', method: 'POST', req: 'semester?', res: '考试安排' },
  { path: '/fetch_ranking', method: 'POST', req: 'student_id?, semester?', res: '绩点排名' },
  { path: '/fetch_student_info', method: 'POST', req: '-', res: '学生信息' },
  { path: '/fetch_personal_login_access_info', method: 'POST', req: '-', res: '当前登录认证信息与设备信息' },
  { path: '/fetch_semesters', method: 'POST', req: '-', res: '学期列表' },
  { path: '/fetch_classroom_buildings', method: 'POST', req: '-', res: '教学楼列表' },
  { path: '/fetch_classrooms', method: 'POST', req: 'week, weekday, periods, building', res: '空教室列表' },
  { path: '/fetch_training_plan_options', method: 'POST', req: '-', res: '培养方案选项' },
  { path: '/fetch_training_plan_jys', method: 'POST', req: 'yxid', res: '教研室列表' },
  {
    path: '/fetch_training_plan_courses',
    method: 'POST',
    req: 'grade, kkxq, kkyx, kkjys, kcxz, kcgs, kcbh, kcmc, page, page_size',
    res: '课程列表',
  },
  { path: '/fetch_calendar_data', method: 'POST', req: 'semester?', res: '校历与周次' },
  { path: '/fetch_academic_progress', method: 'POST', req: 'fasz', res: '学业完成情况' },
  { path: '/qxzkb/options', method: 'GET', req: '-', res: '全校课表选项' },
  { path: '/qxzkb/jcinfo', method: 'POST', req: 'xnxq', res: '全校课表节次' },
  { path: '/qxzkb/zyxx', method: 'POST', req: 'yxid, nj', res: '专业信息' },
  { path: '/qxzkb/kkjys', method: 'POST', req: 'kkyxid', res: '开课教研室' },
  { path: '/qxzkb/query', method: 'POST', req: '多参数查询', res: '课表列表' },
  { path: '/library/dict', method: 'POST', req: 'term', res: '图书检索筛选字典' },
  { path: '/library/search', method: 'POST', req: 'query + filters + page', res: '图书检索结果' },
  { path: '/library/detail', method: 'POST', req: 'book_id / marc_no', res: '图书详情与馆藏信息' },
  { path: '/resource_share/proxy', method: 'GET', req: 'endpoint,path,username,password', res: '资料分享代理流（预览/下载）' },
  { path: '/electricity_query_location', method: 'POST', req: 'payload', res: '电费位置' },
  { path: '/electricity_query_account', method: 'POST', req: 'payload', res: '电费余额' },
  { path: '/fetch_transaction_history', method: 'POST', req: 'startDate, endDate, pageNo, pageSize', res: '交易记录' },
  { path: '/one_code_token', method: 'POST', req: '-', res: '一码通 token' },
  { path: '/ai_init', method: 'POST', req: 'model, provider?', res: 'AI 初始化' },
  { path: '/ai_upload', method: 'POST', req: 'file_content, filename', res: '上传结果' },
  { path: '/ai_chat', method: 'POST', req: 'content, context', res: 'AI 回复' },
  { path: '/ai_chat_stream', method: 'POST', req: 'content, context', res: 'SSE 流' },
  { path: '/cache/get', method: 'GET', req: 'table, key + JWT', res: '缓存读取' },
];

const remoteConfigFields: ReadonlyArray<readonly [string, string]> = [
  ['ocr.endpoint', '验证码识别服务地址（优先远程；失效时客户端自动回退本地兜底）。'],
  ['temp_file_server.schedule_upload_endpoint', '课表导出临时上传接口地址。'],
  ['resource_share.endpoint', '资料分享 WebDAV 源地址。'],
  ['resource_share.office_preview_proxy', 'Office 文档在线预览代理地址。'],
  ['announcements', '首页滚动公告、置顶公告、确认公告内容。'],
  ['force_update', '最低可用版本控制与更新提示策略。'],
];

const successExample = `{
  "success": true,
  "data": { "...": "..." },
  "error": null,
  "time": "2026-02-04 12:00:00"
}`;

const failureExample = `{
  "success": false,
  "data": null,
  "error": { "kind": "请求失败", "message": "登录失效" },
  "time": "2026-02-04 12:01:10"
}`;

const scheduleExportExample = `POST /export_schedule_calendar
{
  "student_id": "2025xxxxxx",
  "semester": "2025-2026-2",
  "week": 10,
  "events": [
    {
      "summary": "高等数学",
      "start": "2026-02-04T08:20:00",
      "end": "2026-02-04T10:00:00",
      "description": "时间: 第10周 周3 第1-2节 08:20-09:55\\n地点: 教一 3-003",
      "location": "教一 3-003"
    }
  ]
}

响应:
{
  "success": true,
  "url": "http://127.0.0.1:4399/exports/schedule_xxx.ics",
  "filename": "schedule_xxx.ics",
  "count": 56
}`;

const electricityExample = `POST /electricity_query_account
{
  "payload": {
    "utilityType": "electric",
    "bigArea": "",
    "area": "01",
    "building": "03",
    "unit": "",
    "level": "04",
    "room": "410",
    "subArea": ""
  }
}

响应:
{
  "success": true,
  "resultData": {
    "utilityStatusName": "正常",
    "templateList": [
      { "code": "balance", "value": "28.50" }
    ]
  }
}`;

const transactionExample = `POST /fetch_transaction_history
{
  "startDate": "2025-02-04",
  "endDate": "2026-02-04",
  "pageNo": 1,
  "pageSize": 1000
}

响应:
{
  "success": true,
  "resultData": [
    {
      "tradeTime": "2026-02-03 11:14:01",
      "merchantName": "食堂",
      "amount": "-12.00",
      "balance": "35.60"
    }
  ]
}`;

const libraryDetailExample = `POST /library/detail
{
  "book_id": "123456"
}

响应:
{
  "success": true,
  "data": {
    "title": "高等数学",
    "cover": "https://.../cover.jpg",
    "items": [
      {
        "call_no": "O13/123",
        "barcode": "01906124",
        "location": "文学馆[5楼D区]",
        "status": "在架"
      }
    ]
  }
}`;

export default function TauriApi() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="Tauri API 手册"
        lead="本页集中说明 HTTP Bridge 的接口规范、输入输出结构与关键示例，便于对接与调试。"
      />

      <DocSection id="basics" title="基本信息">
        <ul>
          <li>
            默认地址：<code>http://127.0.0.1:4399</code>
          </li>
          <li>接口统一返回 ApiResponse：success / data / error / time。</li>
          <li>
            <code>/health</code> 可公开探测；其余业务接口要求可信应用 Origin，或{' '}
            <code>Authorization: Bearer $HBUT_BRIDGE_TOKEN</code>。
          </li>
          <li>外部脚本必须在启动应用前配置 HBUT_BRIDGE_TOKEN，并在每个受保护请求中发送同值令牌。</li>
          <li>前端统一使用 /v2 语义调用，内部映射至 Bridge。</li>
          <li>新增模块（图书/资料分享）已接入同一 Bridge 层，便于统一鉴权和日志追踪。</li>
        </ul>
      </DocSection>

      <DocSection id="response-shape" title="响应结构">
        <p>成功示例：</p>
        <CodeBlock code={successExample} lang="json" />
        <p>失败示例：</p>
        <CodeBlock code={failureExample} lang="json" />
      </DocSection>

      <DocSection id="bridge-endpoints" title="HTTP Bridge 全量接口">
        <table>
          <thead>
            <tr>
              <th>路径</th>
              <th>方法</th>
              <th>输入</th>
              <th>输出</th>
            </tr>
          </thead>
          <tbody>
            {bridgeApis.map((api) => (
              <tr key={api.path}>
                <td>
                  <code>{api.path}</code>
                </td>
                <td>{api.method}</td>
                <td>{api.req}</td>
                <td>{api.res}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="remote-config-fields" title="远程配置关键字段（运行时）">
        <ul>
          {remoteConfigFields.map(([field, desc]) => (
            <li key={field}>
              <code>{field}</code>：{desc}
            </li>
          ))}
        </ul>
      </DocSection>

      <DocSection id="examples" title="关键接口示例">
        <h3>课表导出 (本周 / 本学期)</h3>
        <CodeBlock code={scheduleExportExample} lang="http" />
        <h3>电费查询</h3>
        <CodeBlock code={electricityExample} lang="http" />
        <h3>交易记录</h3>
        <CodeBlock code={transactionExample} lang="http" />
        <h3>图书详情查询</h3>
        <CodeBlock code={libraryDetailExample} lang="http" />
      </DocSection>
    </>
  );
}
