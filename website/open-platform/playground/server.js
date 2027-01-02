import express from 'express'
import { rateLimit } from 'express-rate-limit'
import fs, { existsSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { resolve, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCampusAuth } from '../src/server.js'
import { createCdnSessions, CDN_ORIGIN, burst } from './cdn-session.js'
import { createGameProxy, GAMES } from './game-proxy.js'

const root = fileURLToPath(new URL('./public/', import.meta.url))
const defaultDist = fileURLToPath(new URL('../games-dist/', import.meta.url))
const browserSdk = fileURLToPath(new URL('../src/browser.js', import.meta.url))

// 仅在服务启动时读取公开资源。整个目录共用内容版本，保留 ESM 和 CSS 的相对引用。
function mountLobby(app, posterIndex, auth, enabled, local) {
  const files = [
    'arcade/app.js', 'arcade/catalog.js', 'arcade/cookie-session.js', 'arcade/login-flow.js',
    'arcade/glass-support.js', 'arcade/style.css', 'glass/glass-kit.css', 'glass/glass-kit.js',
    ...fs.readdirSync(join(root, 'arcade/art')).filter(name => /^[a-z0-9_-]+\.svg$/.test(name))
      .sort().map(name => 'arcade/art/' + name)
  ]
  const assets = new Map()
  const hash = createHash('sha256')
  for (const file of files) {
    const body = fs.readFileSync(join(root, file))
    hash.update(file).update(body)
    assets.set('/' + file, { body, gzip: gzipSync(body), type: file.split('.').pop() })
  }
  const prefix = '/assets/lobby/' + hash.digest('hex').slice(0, 20)
  const html = fs.readFileSync(posterIndex, 'utf8').replace(/(href|src)="(\/[^"]+)"/g,
    (tag, attr, path) => assets.has(path) ? attr + '="' + prefix + path + '"' : tag)
  // 与 /catalog 一致，仅使用受控的本机游戏编号，不包含身份、积分或任何凭据。
  const ids = [...new Set(enabled)].filter(id => (!local.length || local.includes(id)) &&
    Object.hasOwn(GAMES, id) && /^[a-z0-9_]+$/.test(id))
  const ready = html.replace('<body>', '<body data-lobby-games="' + ids.join(',') + '">')

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    // 回调页引用的无版本地址也命中内存，但只有精确匹配当前版本的地址允许持久缓存。
    const versioned = req.originalUrl.startsWith(prefix + '/')
    // 滚动切换过程中，旧 HTML 仍可能引用上一版文件。只重定向已知的公开资源，
    // 禁止把新内容长期缓存到旧版本键下，也不接收查询参数、回调或任意路径。
    if (!versioned) {
      const stale = /^\/assets\/lobby\/[0-9a-f]{20}(\/[a-z0-9_./-]+)$/.exec(req.originalUrl)
      if (stale && assets.has(stale[1])) return res.redirect(302, prefix + stale[1])
    }
    const asset = assets.get(versioned ? req.originalUrl.slice(prefix.length) : req.originalUrl)
    if (!asset) return next()
    if (versioned) res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.type(asset.type).vary('Accept-Encoding')
    if (req.acceptsEncodings('gzip', 'identity') === 'gzip') {
      return res.set('Content-Encoding', 'gzip').send(asset.gzip)
    }
    res.send(asset.body)
  })
  app.get(['/', '/arcade', '/arcade/', '/arcade/index.html'], (req, res, next) => {
    if (req.path === '/' && req.query.container !== 'miniapp' && !/MiniHBUT-AppCenter\//.test(String(req.get('user-agent') || ''))) return next()
    const now = Date.now()
    // 使用与 /auth/session 相同的服务端会话校验。临近续期时仍走标准检查和续期。
    const session = req.query.container === 'miniapp' && req.path === '/' &&
      Object.keys(req.query).length === 1 ? auth.sessionFor(req) : null
    const valid = session && Math.min(session.idleExpiresAt, session.maxExpiresAt,
      session.gameGrant?.expires ?? 0) > now + 10000
    if (session && !valid && req.method === 'GET' &&
        ['none', 'same-origin'].includes(req.get('sec-fetch-site')) &&
        req.get('sec-fetch-dest') === 'document') auth.prepareGameSession(req)
    res.vary('Cookie').set('Cache-Control', 'private, no-store').type('html').send(valid ? ready : html)
  })
  return html
}

export async function createPlayground(options, dependencies = {}) {
  const cdn = createCdnSessions(options)
  const ids = options.enabledGames ?? (options.apiOnly ? Object.keys(GAMES) : ['hbut_stack'])
  const localGames = options.apiOnly ? [] : (options.localGames ?? ids)
  if (localGames.some(id => !ids.includes(id))) throw new Error('Local game is not enabled')
  const assetsRoot = localGames.length ? realpathSync(options.gamesDist ?? defaultDist) : undefined
  const paths = new Map(localGames.map(id => {
    if (!Object.hasOwn(GAMES, id)) throw new Error('Unknown official game: ' + id)
    const path = realpathSync(resolve(assetsRoot, id))
    if (!path.startsWith(assetsRoot + sep) || !existsSync(join(path, 'index.html'))) {
      throw new Error('Build official game before enabling: ' + id)
    }
    return [id, path]
  }))
  // Optional reviewed, version-pinned entries. No client input can override the
  // hosting origin, game id, channel or entrypoint; never accept an arbitrary URL.
  const cdnEntries = Object.create(null)
  for (const [id, raw] of Object.entries(options.cdnEntries || {})) {
    if (!ids.includes(id) || typeof raw !== 'string') throw new Error('Invalid CDN game entry')
    const u = new URL(raw)
    const p = u.pathname.split('/')
    if (u.origin !== CDN_ORIGIN || raw !== u.origin + u.pathname || p.length < 7 || p[1] !== 'modules' ||
        p[3] !== id || p[5] !== 'site' || !p.at(-1).endsWith('.html') ||
        p.slice(2).some(segment => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment))) throw new Error('Invalid pinned CDN game entry')
    cdnEntries[id] = raw
  }
  const hasPosterLobby = existsSync(join(root, 'arcade', 'index.html'))
  const posterIndex = join(root, 'arcade', 'index.html')
  let lobbyShell
  const auth = await createCampusAuth({ ...options, cdnBridge: cdn, playground: true,
    containerShell: () => lobbyShell,
    shellHtmlPath: hasPosterLobby && !options.apiOnly ? posterIndex : join(root, 'index.html') }, dependencies.provider)
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('Referrer-Policy', 'no-referrer')
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'SAMEORIGIN')
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' https://hbut.6661111.xyz; frame-ancestors 'self'; form-action 'self'; base-uri 'none'; object-src 'none'")
    next()
  })
  // FDL local liveness: once started, this route never calls identity or game services.
  app.get('/health', (_req, res) => res.json({ status: 'ok' }))
  app.get('/auth/start', burst('cdn-auth-start', 360))
  app.use('/auth', auth.router)
  app.use('/api/web-session', cdn.router(auth))
  app.use('/api/game-platform/v1', createGameProxy({ auth, cdn, cdnEntries, localGames, upstreamOrigin: options.upstreamOrigin,
    enabledGames: ids, fetcher: dependencies.fetcher, allowInsecureLocalhost: options.allowInsecureLocalhost }))
  // New API-only instances migrate top-level HTML navigation, never API/auth or module assets.
  // Native mini-app containers whitelist only this origin and mini.hbut.site: never bounce
  // container traffic to the external CDN origin (the native shell would hand it to a browser).
  const switchValue=options.cdnRedirect ?? process.env.PLAYGROUND_CDN_REDIRECT
  const officialHost='https://playground.xn--vhq74jc2fzpchter27a.com'
  const redirectPages=switchValue===undefined ? !!options.apiOnly || options.publicUrl===officialHost : switchValue===true||switchValue==='1'
  if(redirectPages)app.use((req,res,next)=>{
    const path=req.path,dest=req.get('sec-fetch-dest')
    const ua=String(req.get('user-agent')||'')
    if(req.query?.container==='miniapp'||/MiniHBUT-AppCenter\//.test(ua)||req.headers.cookie)return next()
    if(!['GET','HEAD'].includes(req.method)||!req.get('accept')?.includes('text/html')||dest&&dest!=='document'||
      /^\/(?:api|auth|health|assets)(?:\/|$)/.test(path)||/\.[^/]+$/.test(path)&&!path.endsWith('.html'))return next()
    const u=new URL('/playground/',CDN_ORIGIN)
    for(const [k,allowed] of Object.entries({theme:['light','dark'],container:['miniapp'],from:['app-center','mini-hbut','website'],lang:['zh-CN','en']})){
      if(typeof req.query[k]==='string'&&allowed.includes(req.query[k]))u.searchParams.set(k,req.query[k])
    }
    const id=(/^\/games\/([a-z0-9_]+)(?:\/|$)/.exec(path)||[])[1]||req.query.game_id
    if(typeof id==='string'&&Object.hasOwn(GAMES,id))u.hash='/play/'+id
    return res.redirect(302,u.href)
  })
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
  if (hasPosterLobby) {
    const html = mountLobby(app, posterIndex, auth, ids, localGames)
    if (!options.apiOnly) lobbyShell = html
    app.use('/arcade', express.static(join(root, 'arcade'), { dotfiles: 'deny', index: false }))
  }
  if (!options.apiOnly) app.use(express.static(root, { dotfiles: 'deny' }))
  app.use((_req, res) => res.status(404).json({ error: 'NOT_FOUND' }))
  app.use((error, _req, res, _next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500
    if (!res.headersSent) res.status(status).json({ error: status === 404 ? 'NOT_FOUND' : 'REQUEST_FAILED' })
  })
  return app
}
