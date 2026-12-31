import { createPlayground } from './server.js'

const env = process.env
for (const key of ['MINI_HBUT_OIDC_ISSUER', 'MINI_HBUT_CLIENT_ID', 'MINI_HBUT_CLIENT_SECRET', 'PUBLIC_URL', 'GAME_SERVICE_ORIGIN']) {
  if (!env[key]) throw new Error('Missing required configuration: ' + key)
}
const app = await createPlayground({
  issuer: env.MINI_HBUT_OIDC_ISSUER,
  clientId: env.MINI_HBUT_CLIENT_ID,
  clientSecret: env.MINI_HBUT_CLIENT_SECRET,
  publicUrl: env.PUBLIC_URL,
  upstreamOrigin: env.GAME_SERVICE_ORIGIN,
  enabledGames: (env.PLAYGROUND_ENABLED_GAMES || 'hbut_stack').split(',').map(x => x.trim()).filter(Boolean),
  gamesDist: env.PLAYGROUND_GAMES_DIST,
  allowInsecureLocalhost: env.MINI_HBUT_DEV_LOOPBACK === '1',
  sessionMaxTtlMs: env.BFF_SESSION_MAX_TTL_MS,
  sessionIdleTtlMs: env.BFF_SESSION_IDLE_TTL_MS,
  heartbeatIntervalMs: env.BFF_HEARTBEAT_INTERVAL_MS
})
app.listen(Number(env.PORT ?? 4310), env.BIND_HOST ?? '127.0.0.1', () => {
  console.log('Mini-HBUT Playground reference is running')
})
