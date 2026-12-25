import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { existsSync, realpathSync } from 'node:fs'
import { resolve, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCampusAuth } from '../src/server.js'
import { createGameProxy, GAMES } from './game-proxy.js'

const root = fileURLToPath(new URL('./public/', import.meta.url))
const defaultDist = fileURLToPath(new URL('../games-dist/', import.meta.url))
const browserSdk = fileURLToPath(new URL('../src/browser.js', import.meta.url))

export async function createPlayground(options, dependencies = {}) {
  const ids = options.enabledGames ?? ['hbut_stack']
  const assetsRoot = realpathSync(options.gamesDist ?? defaultDist)
  const paths = new Map(ids.map(id => {
    if (!Object.hasOwn(GAMES, id)) throw new Error('Unknown official game: ' + id)
    const path = realpathSync(resolve(assetsRoot, id))
    if (!path.startsWith(assetsRoot + sep) || !existsSync(join(path, 'index.html'))) {
      throw new Error('Build official game before enabling: ' + id)
    }
    return [id, path]
  }))
  const auth = await createCampusAuth({ ...options, playground: true, shellHtmlPath: join(root, 'index.html') }, dependencies.provider)
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('Referrer-Policy', 'no-referrer')
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'SAMEORIGIN')
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'; object-src 'none'")
    next()
  })
  // FDL local liveness: once started, this route never calls identity or game services.
  app.get('/health', (_req, res) => res.json({ status: 'ok' }))
  app.use('/auth', auth.router)
  app.use('/api/game-platform/v1', createGameProxy({ auth, upstreamOrigin: options.upstreamOrigin,
    enabledGames: ids, fetcher: dependencies.fetcher, allowInsecureLocalhost: options.allowInsecureLocalhost }))
  // 只托管审核过的第一方游戏构建产物；登录/资源 API 和静态游戏均有同一会话闸门。
  for (const [id, path] of paths) {
    app.use('/games/' + id, auth.requireSession, express.static(path, { dotfiles: 'deny', fallthrough: false,
      setHeaders(res) { res.set('Cache-Control', 'no-store') } }))
  }
  // Global per-process burst cap protects static file I/O even behind a private reverse proxy.
  // Do not trust incoming forwarded IP headers or use user-controlled keys.
  app.get('/assets/campus-sdk.js', rateLimit({ windowMs: 60000, limit: 1800,
    keyGenerator: () => 'sdk-asset', standardHeaders: 'draft-7', legacyHeaders: false }),
    (_req, res) => res.sendFile(browserSdk))
  app.use(express.static(root, { dotfiles: 'deny' }))
  app.use((_req, res) => res.status(404).json({ error: 'NOT_FOUND' }))
  app.use((error, _req, res, _next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500
    if (!res.headersSent) res.status(status).json({ error: status === 404 ? 'NOT_FOUND' : 'REQUEST_FAILED' })
  })
  return app
}
