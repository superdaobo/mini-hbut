import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { createCampusAuth } from '../src/server.js'

export const CLIENT = 'playground-test'
export const SECRET = 'local-fixture-secret-32-characters'
export const fakeStudent = '1234567890'
export const canonical = 'canonical-casdoor-fixture-actor'
export const openId = 'oid_' + 'a'.repeat(64)
export const secondOpenId = 'oid_' + 'b'.repeat(64)
export const idempotent = 'TestIdempotencyKey_001'
const stamp = () => new Date(Math.floor(Date.now()/1000)*1000).toISOString().replace('.000Z','')
  .replace(/(?<!Z)$/, 'Z')

export async function listen(handler, t) {
  const server = http.createServer(handler)
  // Some Windows ephemeral port ranges include browser-reserved ports (e.g.
  // 5060–5063). Choose an available ordinary high loopback port instead.
  for (let attempt = 0; ; attempt++) {
    try {
      await new Promise((resolve, reject) => {
        const onError = e => { server.off('listening', onReady); reject(e) }
        const onReady = () => { server.off('error', onError); resolve() }
        server.once('error', onError).once('listening', onReady).listen(randomInt(32000, 48000), '127.0.0.1')
      })
      break
    } catch (e) { if (e.code !== 'EADDRINUSE' || attempt >= 10) throw e }
  }
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  return 'http://127.0.0.1:' + server.address().port
}
function stash(response, jar) {
  for (const c of response.headers.getSetCookie()) {
    const [pair] = c.split(';')
    const i = pair.indexOf('=')
    if (i < 0) continue
    const [name, value] = [pair.slice(0, i), pair.slice(i + 1)]
    if (!value || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(name)
    else jar.set(name, value)
  }
}
export async function web(origin, jar, path, opts = {}) {
  const headers = { origin, ...(opts.headers || {}), cookie: [...jar].map(([k,v])=>k+'='+v).join('; ') }
  if (opts.body && typeof opts.body === 'object') headers['content-type'] = 'application/json'
  const response = await fetch(origin + path, { redirect: 'manual', ...opts,
    headers, body: opts.body && typeof opts.body === 'object' ? JSON.stringify(opts.body) : opts.body })
  stash(response, jar)
  return response
}

export async function fixtureIssuer(t, { issueAccess } = {}) {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const wrong = (await generateKeyPair('RS256')).privateKey
  const jwk = { ...(await exportJWK(publicKey)), use: 'sig', alg: 'RS256', kid: 'fixture-rsa' }
  const issuerApp = express(); issuerApp.use(express.urlencoded({ extended: false }))
  const codes = new Map(), grants = []
  const issuer = await listen(issuerApp, t)
  issuerApp.get('/.well-known/openid-configuration', (_req,res) => res.json({
    issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
    userinfo_endpoint: issuer + '/userinfo',
    jwks_uri: issuer+'/jwks.json', response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
    subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_post'], code_challenge_methods_supported: ['S256'],
    scopes_supported: ['openid']
  }))
  issuerApp.get('/jwks.json', (_req,res) => res.json({ keys:[jwk] }))
  issuerApp.post('/token', async (req,res) => {
    const b = req.body
    const tx = codes.get(b.code)
    codes.delete(b.code)
    if (!tx || b.client_id !== tx.clientId || b.client_secret !== SECRET || b.redirect_uri !== tx.redirect ||
        createHash('sha256').update(b.code_verifier||'').digest('base64url') !== tx.challenge) {
      return res.status(400).json({ error:'invalid_grant' })
    }
    const now = Math.floor(Date.now()/1000)
    const idToken = await new SignJWT({ app_approval: tx.approved !== false, hbut_verified_at: stamp(),
      hbut_approved_at: stamp(), hbut_verification_method: 'school_verify', nonce: tx.badNonce ? 'bad' : tx.nonce })
      .setProtectedHeader({ alg:'RS256', kid:'fixture-rsa' }).setIssuer(issuer).setAudience(tx.clientId)
      .setSubject(tx.rawSub ? fakeStudent : tx.sub || openId).setIssuedAt(now).setNotBefore(now).setExpirationTime(now+300)
      .sign(tx.badSignature ? wrong : privateKey)
    const result = { access_token: 'fake-source-access-token', token_type: 'Bearer', expires_in:300, id_token:idToken }
    if (tx.clientId === CLIENT && tx.approved !== false) {
      const token = await new SignJWT({ scope:'game.play', client_id:CLIENT, token_use:'game_access',
        hbut_verification_method:'school_verify', hbut_student_id: fakeStudent }).setProtectedHeader({alg:'RS256',kid:'fixture-rsa'})
        .setIssuer(issuer).setAudience('mini-hbut-game-api').setSubject(tx.sub===secondOpenId?'second-canonical-actor':canonical)
        .setJti(randomBytes(16).toString('hex')).setIssuedAt(now).setNotBefore(now).setExpirationTime(now+300).sign(privateKey)
      result.game_access_token = token
      grants.push(token)
    }
    if (issueAccess) Object.assign(result, issueAccess(tx, idToken))
    res.json(result)
  })
  return { issuer, issuerApp, grants, approve(authUrl, overrides = {}) {
    const u = new URL(authUrl), code = randomBytes(24).toString('base64url')
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(u.searchParams.get('nonce'))
    const tx = { clientId:u.searchParams.get('client_id'), redirect:u.searchParams.get('redirect_uri'), scope:u.searchParams.get('scope'),
      state:u.searchParams.get('state'), nonce:u.searchParams.get('nonce'), challenge:u.searchParams.get('code_challenge'), ...overrides }
    codes.set(code,tx)
    return '/auth/callback?code='+code+'&state='+tx.state
  } }
}
export async function bindApp(t, fixture, options={}, implementation) {
  let handler = (_req,res) => res.end()
  const origin = await listen((req,res) => handler(req,res), t)
  const c = { issuer: fixture.issuer, publicUrl:origin, clientId:CLIENT, clientSecret:SECRET,
    allowInsecureLocalhost:true, ...options }
  if (implementation) handler = await implementation(c)
  else {
    const auth = await createCampusAuth(c)
    const app = express(); app.use('/auth',auth.router)
    app.get('/protected', auth.requireSession, (req,res) => res.json({ open_id:req.campus.open_id }))
    handler = app
  }
  return origin
}
export async function login(t, fixture, origin, jar, tx = {}) {
  const launch = await web(origin,jar,'/auth/login',{method:'POST'})
  assert.equal(launch.status,200)
  const { authorization_url } = await launch.json()
  assert.equal(new URL(authorization_url).origin,fixture.issuer)
  const callback = fixture.approve(authorization_url,tx)
  const done = await web(origin,jar,callback)
  return { done, callback }
}
