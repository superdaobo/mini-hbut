import { createService } from './service.js'

// Node HTTP 云函数，平台负责监听。仅复用应用对象，不把会话寄存在函数内存。
export function createHandler(env) {
  let app
  return async (req, res) => {
    try {
      app ??= createService(env)
      const service = await app
      // 即使运行时以 Promise 判断调用结束，也要等响应真正写完。
      await new Promise(resolve => {
        res.once('finish', resolve)
        res.once('close', resolve)
        service(req, res)
      })
    } catch {
      app = undefined
      res.writeHead(503, { 'Cache-Control': 'no-store' })
      res.end()
    }
  }
}

export const handler = createHandler(process.env)
export default handler
