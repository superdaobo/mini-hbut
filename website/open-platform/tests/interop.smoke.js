import test from 'node:test'
import assert from 'node:assert/strict'
import tls from 'node:tls'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {listen,web} from './fixtures.js'
import {createPlayground} from '../playground/server.js'

// Optional: actual branches #65, #75, an ephemeral local TLS trust root, no real accounts/database.
test('three repositories: actual B1 approval / OIDC / Casdoor exchange contract / old wallet / game ticket and session', { timeout:45000 }, async t=>{
  let app
  const bff=await listen((req,res)=>app?app(req,res):res.writeHead(503).end(),t)
  assert.ok(process.env.STUDENT_AUTH_REPO && process.env.GAME_SERVICE_REPO,'Set both feature checkout paths')
  const child=spawn(process.env.PYTHON||'python',['-u',fileURLToPath(new URL('./interop_fixture.py',import.meta.url)),process.env.STUDENT_AUTH_REPO,process.env.GAME_SERVICE_REPO,bff+'/auth/callback'],
    {stdio:['pipe','pipe','inherit'],windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1'}})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const receive=async()=>{const item=await lines.next();assert.ok(!item.done,'fixture exited before handshake finished');return JSON.parse(item.value)}
  t.after(()=>{child.stdin.end(JSON.stringify('stop')+'\n')})
  const ready=await receive()
  assert.equal(new URL(ready.origin).hostname,'127.0.0.1')
  assert.ok(tls.setDefaultCACertificates,'Node >=24 required for the isolated TLS interop suite')
  const prev=tls.getCACertificates('default')
  tls.setDefaultCACertificates([...prev,ready.cert])
  t.after(()=>tls.setDefaultCACertificates(prev))
  app=await createPlayground({issuer:ready.origin,publicUrl:bff,clientId:'playground-only-test',
    clientSecret:'synthetic-secret-not-a-real-registration',upstreamOrigin:ready.origin,
    gamesDist:process.env.PLAYGROUND_GAMES_DIST,enabledGames:['hbut_stack'],allowInsecureLocalhost:true})
  const jar=new Map()
  const prefix='/api/game-platform/v1'
  const start=await web(bff,jar,'/auth/login',{method:'POST'})
  const {authorization_url}=await start.json()
  const response=await fetch(authorization_url,{headers:{Accept:'text/html'},redirect:'manual'})
  assert.equal(response.status,200)
  const html=await response.text()
  const attr=k=>{const s=html.match(new RegExp(k+'="([^"]+)"'));assert.ok(s,k);return s[1].replaceAll('&amp;','&')}
  const deep=attr('data-deep-link')
  assert.ok(html.includes('id="qr"')&&html.includes('id="open-app"'))
  const poll=()=>fetch(new URL(attr('data-poll-url'),ready.origin),{headers:{Authorization:'Bearer '+attr('data-poll-token')}}).then(r=>r.json())
  assert.equal((await poll()).status,'pending')
  assert.equal((await web(bff,jar,prefix+'/me/wallet')).status,401)
  child.stdin.write(JSON.stringify({approve:deep})+'\n')
  assert.equal((await receive()).approved,true)
  const redirect=await poll()
  const cb=new URL(redirect.redirect_url)
  assert.equal(cb.origin,bff)
  assert.equal((await web(bff,jar,cb.pathname+cb.search)).headers.get('location'),'/')
  const session=await (await web(bff,jar,'/auth/session')).json()
  assert.match(session.open_id,/^oid_[0-9a-f]{64}$/);assert.equal(session.authenticated,true)
  const wallet=await (await web(bff,jar,prefix+'/me/wallet')).json();assert.equal(wallet.xp_total,100);assert.equal(wallet.xp_total,ready.wallet)
  const history=await (await web(bff,jar,prefix+'/me/wallet/ledger')).json()
  assert.ok(ready.history.length>0);assert.deepEqual(history.items.map(e=>e.entry_id),ready.history)
  const startGame=await web(bff,jar,prefix+'/launch/hbut_stack',{method:'POST'})
  assert.equal(startGame.status,200)
  const {ticket}=await startGame.json()
  const gs=await web(bff,jar,prefix+'/sessions',{method:'POST',headers:{'Idempotency-Key':'interop_session_fixture_001'},body:{ticket,game_id:'hbut_stack'}})
  assert.ok(gs.ok,'ticket/session returned HTTP '+gs.status)
  assert.match((await gs.json()).session_token,/^gs_/)
  await web(bff,jar,'/auth/logout',{method:'POST'})
  assert.equal((await web(bff,jar,prefix+'/me/wallet')).status,401)
})
