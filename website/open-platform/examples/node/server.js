import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createService } from './service.js'

export async function start(env = process.env) {
  const app = await createService(env)
  return app.listen(Number(env.PORT ?? 4311), env.BIND_HOST ?? '127.0.0.1')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await start()
