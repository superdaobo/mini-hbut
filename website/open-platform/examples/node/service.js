import express from 'express'
import { fileURLToPath } from 'node:url'
import { createNodeAuth } from '@mini-hbut/campus-sdk/server'
import { redisStore } from './redis.js'

export async function createService(env) {
  const local = env.MINI_HBUT_DEV_LOOPBACK === '1'
  const auth = await createNodeAuth({
    issuer: env.MINI_HBUT_OIDC_ISSUER, publicUrl: env.PUBLIC_URL,
    clientId: env.MINI_HBUT_CLIENT_ID, clientSecret: env.MINI_HBUT_CLIENT_SECRET,
    appPath: '/club', allowInsecureLocalhost: local, env,
    store: redisStore(env.REDIS_REST_URL, env.REDIS_REST_TOKEN, local)
  })
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .set('X-Content-Type-Options', 'nosniff')
      .set('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    next()
  })
  app.use('/auth', auth.router)
  app.get('/club/sdk.js', (_req, res) => res.sendFile(fileURLToPath(import.meta.resolve('@mini-hbut/campus-sdk/browser'))))
  app.get('/club/client.js', (_req, res) => res.sendFile(fileURLToPath(new URL('./client.js', import.meta.url))))
  app.get(['/club', '/club/join'], (_req, res) => res.sendFile(fileURLToPath(new URL('./index.html', import.meta.url))))
  // 业务读写均实时复核，业务表按 (clientId, open_id) 隔离并自行鉴权。
  app.get('/api/me', auth.requireSession, (req, res) => {
    const { open_id, granted_scopes, profile } = req.campus
    res.json({ open_id, granted_scopes, profile })
  })
  return app
}
