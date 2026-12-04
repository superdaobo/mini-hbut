import Link from 'next/link';
import { CodeBlock, DefinitionList, DocHeader, DocSection } from '@/components/docs/Doc';

const requestExample = `GET  http://127.0.0.1:4399/health
POST http://127.0.0.1:4399/login        Authorization: Bearer $HBUT_BRIDGE_TOKEN
POST http://127.0.0.1:4399/sync_grades  Authorization: Bearer $HBUT_BRIDGE_TOKEN`;

const nonebotExample = `import os
import httpx
from nonebot import on_command

cmd = on_command("成绩")
token = os.environ["HBUT_BRIDGE_TOKEN"]

@cmd.handle()
async def handle():
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "http://127.0.0.1:4399/sync_grades",
            headers=headers,
        )
        resp.raise_for_status()
        data = resp.json()
        await cmd.finish(f"课程数: {len(data.get('data', {}).get('grades', []))}")`;

export default function Nonebot() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="集成与自动化"
        lead="通过本地 HTTP Bridge 将能力提供给 NoneBot、脚本或其他应用，适合自动化通知与二次调用。"
      />

      <DocSection id="integration" title="接入方式">
        <DefinitionList
          items={[
            {
              term: 'Bridge 地址',
              desc: (
                <code className="font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]">
                  http://127.0.0.1:4399
                </code>
              ),
            },
            {
              term: '响应格式',
              desc: (
                <code className="font-mono text-[0.9em] text-ink bg-black/[0.06] px-1 py-0.5 rounded-[5px]">
                  ApiResponse (success/data/error/time)
                </code>
              ),
            },
          ]}
        />
        <p>Bridge 固定监听本机。除健康检查外，外部脚本必须在启动应用前配置 HBUT_BRIDGE_TOKEN，并发送同值 Bearer Token。</p>
      </DocSection>

      <DocSection id="request-examples" title="请求示例">
        <CodeBlock code={requestExample} lang="http" />
        <p>
          完整接口清单请参考「<Link href="/docs/reference/tauri-api">Tauri API 手册</Link>」。
        </p>
      </DocSection>

      <DocSection id="nonebot-example" title="NoneBot 调用示例">
        <CodeBlock code={nonebotExample} lang="python" />
      </DocSection>

      <DocSection id="security-rate-limit" title="安全与限频">
        <ul>
          <li>Bridge 固定监听 127.0.0.1，不接受局域网或公网绑定。</li>
          <li>除 /health 和只读嵌入资源外，脚本请求必须携带 HBUT_BRIDGE_TOKEN。</li>
          <li>缓存 API 还会按接口要求校验 JWT scope。</li>
          <li>高频任务建议加本地缓存，避免触发登录频率限制。</li>
        </ul>
      </DocSection>
    </>
  );
}
