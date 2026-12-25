import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { open } from 'node:fs/promises'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { agendaDate } from '../../../apps/client/src/features/home/agenda'
import { formatLocalDateKey } from '../../../apps/client/src/domain/civilDate'
import { cacheSchema, Problem, type Kind, type Snapshot } from './model'

export function demo(kind: Kind, now: Date): Snapshot {
  const today = formatLocalDateKey(now)
  const weekday = now.getDay() || 7
  const first = { name: '高等数学（示例）', weekday, location: '示例楼 101', weeks: [2], djs: 2 }
  return {
    success: true, sync_time: null,
    meta: { start_date: agendaDate(today, 1 - weekday - 7), total_weeks: 20 },
    data: kind === 'exams' ? [
      { course_name: '大学英语（示例）', date: agendaDate(today, 1), start_time: '09:00', end_time: '11:00', location: '示例楼 201' },
      { course_name: '线性代数（示例）', date: agendaDate(today, 5), start_time: '14:00', end_time: '16:00', location: '示例楼 302' },
    ] : [
      { ...first, period: 1 }, { ...first, period: 2 },
      { name: '程序设计（示例）', weekday, period: 5, djs: 2, weeks: [2], location: '示例楼 203' },
      { name: '大学物理（示例）', weekday: weekday % 7 + 1, period: 3, djs: 2, weeks: [weekday === 7 ? 3 : 2], location: '示例楼 305' },
    ],
  }
}

// 仅从宿主的启动环境读取配置，模型传入的参数不参与路径、端口或身份选择。
function connection() {
  const env = process.env
  const base = env.APPDATA || env.LOCALAPPDATA || env.HOME
  const tokenFile = env.HBUT_LOCAL_AGENT_TOKEN_PATH?.trim() || (base ? join(base, 'mini-hbut', 'local-agent-token') : '')
  const port = env.HBUT_HTTP_BRIDGE_PORT ?? '4399'
  if (!isAbsolute(tokenFile) || /^[\\/]{2}/.test(tokenFile) ||
    !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Problem('BAD_CONFIGURATION')
  return { tokenFile, port: Number(port) }
}

async function readKey(path: string) {
  try {
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size < 64 || info.size > 128) throw new Problem('LOCAL_TOKEN_INVALID')
      const buffer = Buffer.alloc(128)
      const { bytesRead } = await file.read(buffer)
      const key = buffer.toString('utf8', 0, bytesRead).trim()
      if (bytesRead !== info.size || !/^[0-9a-f]{64}$/.test(key)) throw new Problem('LOCAL_TOKEN_INVALID')
      return key
    } finally {
      await file.close()
    }
  } catch {
    throw new Problem('LOCAL_TOKEN_INVALID')
  }
}

const maxSize = 2 * 1024 * 1024
const envelope = z.object({ success: z.literal(true), data: cacheSchema })

function decode(status: number, body: Buffer, proof: string | undefined, key: string, message: string) {
  if (status === 200) {
    const tag = createHmac('sha256', key).update('response\n' + message + '\n').update(body).digest('base64url')
    if (!proof || !/^[A-Za-z0-9_-]{43}$/.test(proof) || !timingSafeEqual(Buffer.from(proof), Buffer.from(tag))) {
      throw new Problem('LOCAL_TOKEN_INVALID')
    }
  }
  let json: unknown
  try { json = JSON.parse(body.toString('utf8')) } catch { /* 旧版 404 可能没有 JSON */ }
  const code = (json as { error?: unknown } | null)?.error
  if (status === 401) throw new Problem(code === 'NOT_LOGGED_IN' ? 'NOT_LOGGED_IN' : 'LOCAL_TOKEN_INVALID')
  if (status === 403 && code === 'STUDENT_ONLY') throw new Problem('STUDENT_ONLY')
  if (status === 404) throw new Problem(code === 'NO_LOCAL_DATA' ? 'NO_LOCAL_DATA' : 'APP_UPDATE_REQUIRED')
  if (status !== 200) throw new Problem('INVALID_DATA')
  const result = envelope.safeParse(json)
  if (!result.success) throw new Problem('INVALID_DATA')
  return result.data.data
}

export async function local(kind: Kind, cancellation: AbortSignal): Promise<Snapshot> {
  const { tokenFile, port } = connection()
  const key = await readKey(tokenFile)
  const path = kind === 'exams' ? '/local/exams' : '/local/timetable'
  const stamp = Math.floor(Date.now() / 1000)
  const nonce = randomBytes(16).toString('hex')
  const message = ['mini-hbut-agenda-v1', 'GET', path, stamp, nonce].join('\n')
  const signature = createHmac('sha256', key).update(message).digest('base64url')
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(3500)])
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new Problem(signal.aborted ? 'TIMEOUT' : 'APP_UNAVAILABLE'))
    // 固定回环地址，不跟随重定向、不使用环境代理、不复用其他客户端的连接。
    const req = request({
      hostname: '127.0.0.1', port, path, method: 'GET', agent: false, signal,
      headers: { Accept: 'application/json', Authorization: 'LocalAgenda ' + [stamp, nonce, signature].join('.') },
    }, res => {
      const chunks: Buffer[] = []
      let length = 0
      res.on('data', (chunk: Buffer) => {
        length += chunk.length
        if (length > maxSize) {
          reject(new Problem('TOO_LARGE'))
          res.destroy()
          return
        }
        chunks.push(chunk)
      })
      res.on('error', unavailable)
      res.on('end', () => {
        const proof = res.headers['x-hbut-agenda-proof']
        try {
          resolve(decode(res.statusCode ?? 0, Buffer.concat(chunks), typeof proof === 'string' ? proof : undefined, key, message))
        } catch (error) { reject(error) }
      })
    })
    req.on('error', unavailable)
    req.end()
  })
}
