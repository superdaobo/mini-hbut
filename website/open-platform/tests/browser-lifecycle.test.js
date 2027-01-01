import test from 'node:test'
import assert from 'node:assert/strict'
import { createMiniHbutClient } from '../src/browser.js'

function reply(data, status = 200) {
  return { ok: status === 200, status, json: async () => data }
}

function page(path = '/club/join?team=1#form') {
  const listeners = new Map()
  const storage = new Map()
  return {
    location: new URL(path, 'https://app.example'),
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    visibilityState: 'visible',
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
    emit: name => listeners.get(name)?.(),
    listeners
  }
}

const authorization_url = 'https://issuer.example/login'
const signedIn = { authenticated: true, open_id: 'app-01' }
const guest = { authenticated: false }

test('init is passive by default, shares a redirect and retains the destination', async () => {
  const calls = []
  const urls = []
  const client = createMiniHbutClient({
    windowObject: page(), appPath: '/club', navigate: url => urls.push(url),
    fetcher: async (path, init) => {
      if (path === '/auth/session') return reply(guest)
      calls.push([path, init.method, JSON.parse(init.body)])
      return reply({ authorization_url })
    }
  })
  assert.equal((await client.init()).status, 'confirmation_required')
  assert.equal(calls.length, 0)
  const init = () => client.init({ autoLogin: true, scopes: ['openid', 'display_profile'] })
  const results = await Promise.all(Array.from({ length: 30 }, init))
  assert.ok(results.every(value => value.status === 'redirecting'))
  assert.equal((await init()).status, 'redirecting')
  assert.deepEqual(urls, [authorization_url])
  assert.deepEqual(calls, [['/auth/login?reuse=1', 'POST',
    { scopes: ['openid', 'display_profile'], return_to: '/club/join?team=1#form' }]])
  client.destroy()
})

test('container keeps its channel, call options override the legacy retry default', async () => {
  const calls = []
  const client = createMiniHbutClient({
    windowObject: page('/?container=miniapp&auth=denied&code=x&state=y#/play'),
    autoRetry: true, navigate() {},
    fetcher: async (path, init) => {
      calls.push([path, JSON.parse(init.body).return_to])
      return reply({ authorization_url })
    }
  })
  await Promise.all([client.login(), client.login()])
  await client.login({ autoRetry: false, returnTo: '/join' })
  assert.deepEqual(calls, [
    ['/auth/login?container=miniapp&reuse=1', '/?container=miniapp#/play'],
    ['/auth/login?container=miniapp', '/join']
  ])
})

test('unsafe or out-of-app targets and unknown grants never start login', async () => {
  let sent = 0
  const client = createMiniHbutClient({ appPath: '/club/', windowObject: page(), fetcher: async () => { sent++ } })
  for (const returnTo of ['//outside.example', 'https://app.example/club', '/clubs', '/club/../x', '/club/%2e./x',
    '/club\\outside', '/club/a%2Fb', '/club/%252e%252e/x', '/club/%5c', '/club/\n', 'javascript:alert(1)']) {
    await assert.rejects(client.login({ returnTo }), { code: 'INVALID_RETURN_TO' })
  }
  await assert.rejects(client.login({ scopes: ['unknown'] }), { code: 'INVALID_SCOPES' })
  assert.equal(sent, 0)
})

test('only returned grants expose matching fields, legacy sessions imply no grants', async () => {
  const profile = { nickname: 'Demo', avatar_url: '/avatar', bio: 'Hi', other: 'drop' }
  let data = { ...signedIn, profile, user: { ...profile, sub: 'app-01' } }
  const client = createMiniHbutClient({ fetcher: async () => reply(data) })
  assert.deepEqual(await client.init({ autoLogin: true }), { status: 'authenticated', session: signedIn })
  data.granted_scopes = ['openid', 'profile_bio', 'unknown']
  assert.deepEqual(await client.getSession(), {
    ...signedIn, granted_scopes: ['openid', 'profile_bio'],
    profile: { bio: 'Hi' }, user: { open_id: 'app-01', sub: 'app-01', bio: 'Hi' }
  })
  data.granted_scopes = ['display_profile']
  assert.deepEqual((await client.getSession()).profile, { nickname: 'Demo' })
  data = { authenticated: true, granted_scopes: ['openid'], user: { sub: 'app-02' } }
  assert.equal((await client.getSession()).open_id, 'app-02')
  data = { ...guest, profile, granted_scopes: ['profile_bio'] }
  assert.deepEqual(await client.getSession(), guest)
})

test('profile and user expose only approved JPEG data URLs without losing other fields', async () => {
  const avatar = 'data:image/jpeg;base64,/9j/2Q=='
  const granted_scopes = ['display_profile', 'profile_bio']
  const data = { ...signedIn, granted_scopes }
  const client = createMiniHbutClient({ fetcher: async () => reply(data) })
  const fields = { nickname: 'Demo', bio: '' }
  for (const avatar_url of ['https://example.invalid/avatar.jpg', '/avatar', 'data:image/png;base64,AA==',
    'data:image/jpeg,AA', 'xdata:image/jpeg;base64,AA==', 'data:image/jpeg;base64,',
    avatar + '#fragment', '', null, 1, avatar]) {
    data.profile = data.user = { ...fields, avatar_url, other: 'hidden' }
    const expected = avatar_url === avatar ? { ...fields, avatar_url } : fields
    assert.deepEqual(await client.getSession(), { ...signedIn, granted_scopes, profile: expected, user: expected })
    assert.equal(data.profile.avatar_url, avatar_url)
  }
  data.profile = { avatar_url: '' }
  data.user = {}
  assert.deepEqual(await client.getSession(), { ...signedIn, granted_scopes })
  data.profile = data.user = { avatar_url: avatar }
  data.granted_scopes = ['profile_bio']
  assert.deepEqual(await client.getSession(), { ...signedIn, granted_scopes: ['profile_bio'] })
  client.destroy()
})

test('callback denial or failure stops automatic attempts, including hash callbacks', async () => {
  for (const [path, status] of [['/?auth=denied', 'cancelled'], ['/#auth=cancelled', 'cancelled'], ['/?auth=failed', 'failed']]) {
    let calls = 0
    const client = createMiniHbutClient({ windowObject: page(path), fetcher: async () => { calls++ } })
    assert.equal((await client.init({ autoLogin: true })).status, status)
    assert.equal(calls, 0)
  }
})

test('explicit cancellation, network failure, invalid response and expired session are distinct', async () => {
  for (const [fetcher, status] of [
    [async () => reply({ error: 'access_denied' }, 403), 'cancelled'],
    [async () => reply({ result: 'cancelled' }), 'cancelled'],
    [async () => { throw new Error() }, 'network_error'],
    [async () => reply({}), 'failed'],
    [async () => reply({}, 401), 'expired'],
    [async () => reply({ ...signedIn, session_expires_at: '2000-01-01T00:00:00Z' }), 'expired']
  ]) {
    const client = createMiniHbutClient({ fetcher })
    assert.equal((await client.init({ autoLogin: true })).status, status)
  }
  let session = signedIn
  const client = createMiniHbutClient({ fetcher: async () => reply(session) })
  assert.equal((await client.init()).status, 'authenticated')
  session = guest
  assert.equal((await client.init({ autoLogin: true })).status, 'expired')
})

test('logout blocks stale responses and survives recreation until manual login', async () => {
  const windowObject = page()
  const actions = []
  let resolveLate
  const options = {
    windowObject, navigate: () => actions.push('navigate'),
    fetcher: async path => {
      actions.push(path)
      if (path === '/auth/logout') return reply(guest)
      if (path === '/auth/login') return reply({ authorization_url })
      return new Promise(resolve => { resolveLate = resolve })
    }
  }
  const client = createMiniHbutClient(options)
  const pending = client.init({ autoLogin: true })
  await new Promise(resolve => setImmediate(resolve))
  const stopped = assert.rejects(pending, { code: 'CLIENT_STOPPED' })
  await Promise.all([client.logout(), client.logout(), stopped])
  assert.equal(windowObject.listeners.size, 0)
  resolveLate(reply(signedIn))
  assert.equal((await client.init()).status, 'logged_out')
  client.destroy()
  const next = createMiniHbutClient(options)
  assert.equal((await next.init({ autoLogin: true })).status, 'logged_out')
  await assert.rejects(next.login({ autoRetry: true }), { code: 'LOGGED_OUT' })
  await next.login()
  assert.deepEqual(actions, ['/auth/session', '/auth/logout', '/auth/login', 'navigate'])
})

test('native bridge shares the lifecycle and never retries cancelled consent automatically', async () => {
  const requests = []
  const client = createMiniHbutClient({
    windowObject: page(), expectedOrigin: 'https://app.example',
    nativeBridge: { send(request) {
      if (request.action === 'login') requests.push(request)
      return {
        request_id: request.request_id, type: 'mini-hbut:container:auth-result', protocol_version: 1,
        ok: true, data: request.action === 'login' ? { cancelled: true } : guest
      }
    } }
  })
  const params = { autoLogin: true, scopes: ['profile_bio'], returnTo: '/club' }
  assert.equal((await client.init(params)).status, 'cancelled')
  assert.equal((await client.init(params)).status, 'cancelled')
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].scopes, ['profile_bio'])
  assert.equal(requests[0].return_to, '/club')
})

test('pagehide cancels a sleeping poll, releases listeners, and allows re-entry', async () => {
  const win = page()
  win.visibilityState = 'hidden'
  const client = createMiniHbutClient({
    windowObject: win, documentObject: win, autoHeartbeat: true,
    fetcher: async () => reply(signedIn)
  })
  const pending = client.pollLogin()
  await new Promise(resolve => setImmediate(resolve))
  win.emit('pagehide')
  await assert.rejects(pending, { code: 'CLIENT_STOPPED' })
  assert.equal(win.listeners.size, 0)
  win.visibilityState = 'visible'
  assert.equal((await client.init()).status, 'authenticated')
  assert.ok(win.listeners.has('visibilitychange'))
  client.destroy()
  assert.equal(win.listeners.size, 0)
  await assert.rejects(client.getSession(), { code: 'CLIENT_DESTROYED' })
})

test('destroy settles pending HTTP and bridge login even when the transport never responds', async () => {
  const hang = () => new Promise(() => {})
  for (const nativeBridge of [undefined, { send: hang }]) {
    const client = createMiniHbutClient({ windowObject: page(), nativeBridge, fetcher: hang })
    const login = client.login()
    await new Promise(resolve => setImmediate(resolve))
    client.destroy()
    await assert.rejects(login, { code: 'CLIENT_DESTROYED' })
  }
})

test('poll deadline, transport timeout and one invalid heartbeat have separate outcomes', async () => {
  const hanging = createMiniHbutClient({ httpTimeoutMs: 100, fetcher: () => new Promise(() => {}) })
  await assert.rejects(hanging.pollLogin({ timeoutMs: 10 }), { code: 'LOGIN_POLL_TIMEOUT' })
  assert.equal((await hanging.init()).status, 'network_error')
  hanging.destroy()
  const errors = []
  const client = createMiniHbutClient({
    fetcher: async () => reply({}, 401),
    onSessionInvalid: error => errors.push(error)
  })
  await assert.rejects(client.heartbeat(), { status: 401 })
  assert.equal(errors.length, 1)
})

test('an expired session can be replaced by manual login, even with storage disabled', async () => {
  const win = page()
  win.sessionStorage.setItem = () => { throw new Error('unavailable') }
  let data = signedIn
  const client = createMiniHbutClient({
    windowObject: win, navigate() {},
    fetcher: async path => reply(path === '/auth/login' ? { authorization_url } : data)
  })
  await client.init()
  data = guest
  assert.equal((await client.init()).status, 'expired')
  await client.login()
  assert.equal((await client.init()).status, 'redirecting')
  data = signedIn
  assert.equal((await client.init()).status, 'authenticated')
  data = guest
  await client.logout()
  assert.equal((await client.init()).status, 'logged_out')
})

test('pagehide, back navigation and a new client cannot restart automatic login', async () => {
  const win = page()
  let logins = 0
  let session = guest
  const create = () => createMiniHbutClient({
    windowObject: win, navigate() {},
    fetcher: async path => {
      if (path === '/auth/session') return reply(session)
      logins++
      return reply({ authorization_url })
    }
  })
  const client = create()
  const auto = { autoLogin: true }
  assert.equal((await client.init(auto)).status, 'redirecting')
  win.emit('pagehide')
  assert.equal((await client.init(auto)).status, 'confirmation_required')
  const restored = create()
  assert.equal((await restored.init(auto)).status, 'confirmation_required')
  assert.equal(logins, 1)
  session = signedIn
  assert.equal((await restored.init(auto)).status, 'authenticated')
})

test('clearing failure or denial from the URL does not permit automatic login', async () => {
  for (const [path, status] of [['/?auth=denied', 'cancelled'], ['/#auth=failed', 'failed']]) {
    const windowObject = page(path)
    let logins = 0
    const create = () => createMiniHbutClient({
      windowObject, navigate() {},
      fetcher: async path => {
        if (path === '/auth/session') return reply(guest)
        logins++
        return reply({ authorization_url })
      }
    })
    const client = create()
    const auto = { autoLogin: true }
    assert.equal((await client.init(auto)).status, status)
    windowObject.location.search = windowObject.location.hash = ''
    assert.equal((await client.init(auto)).status, status)
    assert.equal((await create().init(auto)).status, status)
    assert.equal(logins, 0)
    await client.login()
    assert.equal(logins, 1)
  }
})

test('a new same-page callback overrides a pending redirect', async () => {
  const windowObject = page()
  let logins = 0
  const client = createMiniHbutClient({
    windowObject, navigate() {},
    fetcher: async path => {
      if (path === '/auth/session') return reply(guest)
      logins++
      return reply({ authorization_url })
    }
  })
  await client.login()
  windowObject.location.hash = '#auth=closed'
  assert.equal((await client.init({ autoLogin: true })).status, 'cancelled')
  windowObject.location.hash = ''
  assert.equal((await client.init({ autoLogin: true })).status, 'cancelled')
  assert.equal(logins, 1)
})

test('invalid login responses stop automatic login, transport failures allow recovery', async () => {
  for (const data of [{}, { authorization_url: 'javascript:void(0)' }, { authorization_url: 'https://[' }, null]) {
    let logins = 0
    const client = createMiniHbutClient({
      windowObject: page(), navigate() {},
      fetcher: async path => {
        if (path === '/auth/session') return reply(guest)
        if (++logins > 1) return reply({ authorization_url })
        if (data === null) throw new TypeError('offline')
        return reply(data)
      }
    })
    const auto = { autoLogin: true }
    assert.equal((await client.init(auto)).status, data ? 'failed' : 'network_error')
    assert.equal((await client.init(auto)).status, data ? 'failed' : 'redirecting')
    assert.equal(logins, data ? 1 : 2)
  }
})

test('guest visibility changes never start automatic heartbeat or report expiry', async () => {
  const win = page()
  const calls = []
  const invalid = []
  const client = createMiniHbutClient({
    autoHeartbeat: true, windowObject: win, documentObject: win,
    onSessionInvalid: error => invalid.push(error),
    fetcher: async path => {
      calls.push(path)
      return path === '/auth/session' ? reply(guest) : reply({}, 401)
    }
  })
  try {
    assert.equal((await client.init()).status, 'confirmation_required')
    win.emit('visibilitychange')
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['/auth/session'])
    assert.deepEqual(invalid, [])
    assert.equal((await client.init()).status, 'confirmation_required')
  } finally { client.destroy() }
})

test('session checks accept cancellation, confine it to the caller and drop stale results', async () => {
  const abort = new AbortController()
  let transport
  let resolveLate
  let calls = 0
  const client = createMiniHbutClient({
    fetcher: async (_, init) => {
      calls++
      if (calls > 1) return reply(guest)
      transport = init.signal
      return new Promise(resolve => { resolveLate = resolve })
    }
  })
  const first = client.getSession(abort.signal)
  await new Promise(resolve => setImmediate(resolve))
  const second = client.getSession()
  abort.abort()
  resolveLate(reply(signedIn))
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(transport.aborted, true)
  await assert.rejects(client.getSession(abort.signal), { name: 'AbortError' })
  assert.deepEqual(await second, guest)
  assert.equal(calls, 2)
  assert.equal((await client.init()).status, 'confirmation_required')
})

test('legacy transport errors keep both the SDK code and browser error kind', async () => {
  const offline = createMiniHbutClient({ fetcher: async () => { throw new TypeError() } })
  await assert.rejects(offline.getSession(), e => e instanceof TypeError && e.code === 'NETWORK_ERROR')
  const slow = createMiniHbutClient({ httpTimeoutMs: 10, fetcher: () => new Promise(() => {}) })
  await assert.rejects(slow.getSession(), { name: 'TimeoutError', code: 'HTTP_TIMEOUT' })
})

test('manual login in a second client unlocks the first only for the same app without writable storage', async () => {
  const win = page()
  win.sessionStorage.setItem = () => { throw new Error('unavailable') }
  const create = appPath => createMiniHbutClient({
    appPath, windowObject: win, navigate() {},
    fetcher: async path => reply(path === '/auth/session' ? signedIn : path === '/auth/logout' ? guest : { authorization_url })
  })
  const original = create('/club')
  await original.logout()
  assert.deepEqual(await original.getSession(), guest)
  await create('/').login()
  assert.deepEqual(await original.getSession(), guest)
  const manual = create('/club')
  await manual.login()
  manual.destroy()
  assert.deepEqual(await original.getSession(), signedIn)
})

test('return paths follow server limits and default callback pages fall back to the app root', async () => {
  const targets = []
  const client = createMiniHbutClient({
    windowObject: page('/auth/callback?code=x'), navigate() {},
    fetcher: async (path, init) => {
      targets.push(JSON.parse(init.body).return_to)
      return reply({ authorization_url })
    }
  })
  for (const returnTo of ['/auth', '/auth/callback', '/%61UTH/login', '/a%00', '/bad%ff', '/bad%', '/' + 'a'.repeat(2048)]) {
    await assert.rejects(client.login({ returnTo }), { code: 'INVALID_RETURN_TO' })
  }
  await client.login()
  await client.login({ returnTo: '/join?id_token=x&access_token=y&tab=1#ok' })
  const max = '/' + 'a'.repeat(2047)
  await client.login({ returnTo: max })
  assert.deepEqual(targets, ['/', '/join?tab=1#ok', max])
})

test('automatic heartbeat follows the session interval and survives one 503 before a later 401', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const invalid = []
  const beats = []
  const client = createMiniHbutClient({
    autoHeartbeat: true,
    onSessionInvalid: error => invalid.push(error.status),
    fetcher: async path => {
      if (path === '/auth/session') return reply({ ...signedIn, heartbeat_interval_ms: 12000 })
      beats.push(Date.now())
      if (beats.length === 1) return reply({}, 503)
      if (beats.length === 2) return reply({ ...signedIn, heartbeat_interval_ms: 60000 })
      return reply({}, 401)
    }
  })
  try {
    assert.equal((await client.init()).status, 'authenticated')
    const advance = async ms => {
      t.mock.timers.tick(ms)
      await new Promise(resolve => setImmediate(resolve))
    }
    await advance(12000)
    assert.deepEqual(beats, [12000])
    assert.deepEqual(invalid, [])
    await advance(12000)
    assert.deepEqual(beats, [12000, 24000])
    assert.deepEqual(invalid, [])
    await advance(30000)
    assert.deepEqual(beats, [12000, 24000, 54000])
    assert.deepEqual(invalid, [401])
    await advance(60000)
    assert.equal(beats.length, 3)
  } finally { client.destroy() }
})
