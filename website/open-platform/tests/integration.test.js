import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { randomBytes } from 'node:crypto'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCampusAuth } from '../src/server.js'
import { localSaveKey } from '../../modules-src/hecheng_hugongda/project/src/utils/local_save_key.js'
import { createClub } from '../examples/club/server.js'
import { createPlayground } from '../playground/server.js'
import { fakeStudent,canonical,openId,secondOpenId,idempotent,fixtureIssuer,listen,web,bindApp,login } from './fixtures.js'

test('real OIDC RSA/JWKS, PKCE/state/nonce, scoped identity and no opaque tokens to browser',async t=>{
  const f=await fixtureIssuer(t)
  const origin=await bindApp(t,f,{clientId:'club-test'})
  const jar=new Map()
  assert.equal((await web(origin,jar,'/protected')).status,401)
  assert.equal((await web(origin,jar,'/auth/login',{method:'POST',headers:{origin:'https://wrong.invalid'}})).status,403)
  const { done,callback }=await login(t,f,origin,jar)
  assert.equal(done.headers.get('location'),'/')
  assert.ok(done.headers.getSetCookie().some(x=>x.includes('HttpOnly') && x.includes('SameSite=Lax')))
  const session=await (await web(origin,jar,'/auth/session')).json()
  assert.equal(session.open_id,openId); assert.equal(session.authenticated,true)
  assert.equal(session.verification.status,'verified')
  assert.ok(!JSON.stringify(session).includes(fakeStudent))
  assert.ok(!JSON.stringify(session).includes('fake-source-access-token'))
  assert.equal((await web(origin,jar,callback)).headers.get('location'),'/?auth=failed')
  assert.equal((await web(origin,jar,'/protected')).status,200)
  assert.equal((await web(origin,jar,'/auth/logout',{method:'POST'})).status,200)
  assert.equal((await web(origin,jar,'/protected')).status,401)
})
test('no approve, misleading legacy subject, wrong nonce, wrong signature each fail closed',async t=>{
  const f=await fixtureIssuer(t), origin=await bindApp(t,f,{clientId:'club-test'})
  for (const override of [{approved:false},{rawSub:true},{badNonce:true},{badSignature:true}]) {
    const jar=new Map()
    assert.equal((await login(t,f,origin,jar,override)).done.headers.get('location'),'/?auth=failed')
    assert.equal((await (await web(origin,jar,'/auth/session')).json()).authenticated,false)
  }
})
test('callback state bound to browser and denial never creates session',async t=>{
  const f=await fixtureIssuer(t),origin=await bindApp(t,f,{clientId:'club-test'})
  const jar=new Map()
  const {authorization_url}=await (await web(origin,jar,'/auth/login',{method:'POST'})).json()
  const cb=f.approve(authorization_url)
  assert.equal((await web(origin,new Map(),cb)).headers.get('location'),'/?auth=failed')
  const state=new URL(authorization_url).searchParams.get('state')
  assert.equal((await web(origin,jar,'/auth/callback?error=access_denied&state='+state)).headers.get('location'),'/?auth=denied')
  assert.equal((await web(origin,jar,'/protected')).status,401)
})
test('Playground full HTTP path with same synthetic fixture ledger, no guest, no raw credentials and no double credit',async t=>{
  const f=await fixtureIssuer(t)
  const gamesDist=await mkdtemp(join(tmpdir(),'minihbut-playground-fixture-'))
  await mkdir(join(gamesDist,'hbut_stack'))
  await writeFile(join(gamesDist,'hbut_stack','index.html'),'<!doctype html><title>test fixture</title>')
  const upstream=express(); upstream.use(express.json())
  const ledger=new Map([[canonical,100],['second-canonical-actor',7]])
  const rows=new Map([[canonical,[{entry_id:'before-web',reason_code:'legacy',xp_delta:100,coin_delta:0}]],['second-canonical-actor',[]]])
  const nativeFixtureGrant=randomBytes(32).toString('base64url')
  const ticketActor=new Map(), sessionActor=new Map(), finishes=new Set()
  function actor(req) {
    const token=req.get('authorization')?.slice(7)
    if(token===nativeFixtureGrant)return canonical
    if(sessionActor.has(token)) return sessionActor.get(token)
    if(!f.grants.includes(token)) return null
    const content=JSON.parse(Buffer.from(token.split('.')[1],'base64url'))
    return content.sub
  }
  const prefix='/api/game-platform/v1'
  upstream.get(prefix+'/meta',(_req,res)=>res.json({success:true,protocol_version:1,features:{run_v2:true}}))
  upstream.get(prefix+'/me/wallet',(req,res)=>{
    const who=actor(req)
    if(!who)return res.status(401).json({error:'denied'})
    res.json({success:true,wallet:{xp_total:ledger.get(who),level:1,coin_balance:5,student_id:fakeStudent}})
  })
  upstream.get(prefix+'/me/wallet/ledger',(req,res)=>{
    const who=actor(req)
    if(!who)return res.sendStatus(401)
    res.json({success:true,items:rows.get(who),next_cursor:null})
  })
  upstream.post(prefix+'/tickets',(req,res)=>{
    const who=actor(req)
    if(!who)return res.status(401).json({error:'denied'})
    const ticket='gpt_'+randomBytes(32).toString('base64url')
    ticketActor.set(ticket,who)
    res.json({success:true,ticket,expires_at:new Date(Date.now()+60000).toISOString()})
  })
  upstream.post(prefix+'/sessions',(req,res)=>{
    const who=ticketActor.get(req.body.ticket)
    if(!who)return res.status(403).json({error:'denied'})
    const token='gs_'+randomBytes(32).toString('base64url')
    sessionActor.set(token,who)
    res.json({success:true,session_id:'original-session-fixture',session_token:token,game_id:req.body.game_id,
      expires_at:new Date(Date.now()+60000).toISOString()})
  })
  upstream.post(prefix+'/runs',(req,res)=>actor(req)?res.json({success:true,run:{run_id:req.body.run_id,status:'STARTED'}}):res.sendStatus(401))
  upstream.post(prefix+'/runs/:runId/finish',(req,res)=>{
    const who=actor(req)
    if(!who)return res.sendStatus(401)
    if(!finishes.has(who+req.params.runId)){ledger.set(who,ledger.get(who)+20);finishes.add(who+req.params.runId);rows.get(who).unshift({entry_id:req.params.runId,reason_code:'run',xp_delta:20,coin_delta:0})}
    res.json({success:true,run:{run_id:req.params.runId,status:'FINISHED'},settlement:{xp:20}})
  })
  upstream.get(prefix+'/leaderboards',(req,res)=>res.json({success:true,items:[{player_ref:'ref-fixture',xp_total:ledger.get(canonical)}],me: {player_ref:actor(req)===canonical?'ref-fixture':'other'}}))
  upstream.get('/api/game-rank/leaderboard',(req,res)=>{
    assert.equal(req.query.student_id,undefined);assert.equal(req.query.school_name,"湖北工业大学")
    res.json({success:true,entries:[{student_id:fakeStudent,player_name:fakeStudent,score:20}]})
  })
  const upstreamOrigin=await listen(upstream,t)
  const origin=await bindApp(t,f,{},c=>createPlayground({...c,upstreamOrigin,gamesDist,enabledGames:['hbut_stack']}))
  const jar=new Map()
  const oldRead=async()=> (await (await fetch(upstreamOrigin+prefix+'/me/wallet',{headers:{Authorization:'Bearer '+nativeFixtureGrant}})).json()).wallet.xp_total
  const oldHistory=async()=> (await (await fetch(upstreamOrigin+prefix+'/me/wallet/ledger',{headers:{Authorization:'Bearer '+nativeFixtureGrant}})).json()).items
  assert.deepEqual(await (await web(origin,jar,'/health')).json(),{status:'ok'})
  const sdkAsset=await web(origin,jar,'/assets/campus-sdk.js')
  assert.equal(sdkAsset.status,200); assert.ok(sdkAsset.headers.get('ratelimit'))
  assert.equal(await oldRead(),100)
  assert.equal((await oldHistory())[0].entry_id,'before-web')
  assert.equal((await web(origin,jar,'/games/hbut_stack/index.html')).status,401)
  assert.equal((await web(origin,jar,prefix+'/launch/hbut_stack',{method:'POST'})).status,401)
  assert.equal((await login(t,f,origin,jar)).done.headers.get('location'),'/')
  assert.equal((await web(origin,jar,'/games/hbut_stack/index.html')).status,200)
  const wallet=await (await web(origin,jar,prefix+'/me/wallet')).json()
  assert.equal(wallet.wallet.xp_total,100); assert.equal(wallet.wallet.student_id,undefined)
  assert.deepEqual((await (await web(origin,jar,prefix+'/me/wallet/ledger')).json()).items,await oldHistory())
  const launch=await (await web(origin,jar,prefix+'/launch/hbut_stack',{method:'POST'})).json()
  assert.ok(launch.ticket.startsWith('gpt_'))
  assert.ok(!ticketActor.has(launch.ticket))
  const sessionResponse=await web(origin,jar,prefix+'/sessions',{method:'POST',headers:{'Idempotency-Key':idempotent},
    body:{game_id:'hbut_stack',ticket:launch.ticket,protocol_version:1}})
  assert.equal(sessionResponse.status,200)
  const gs=await sessionResponse.json()
  assert.ok(gs.session_token.startsWith('gs_')); assert.ok(!sessionActor.has(gs.session_token))
  const playHeaders={Authorization:'Bearer '+gs.session_token,'Idempotency-Key':idempotent}
  const body={game_id:'hbut_stack',session_id:gs.session_id,run_id:'fixture-run-01',protocol_version:1}
  assert.equal((await web(origin,jar,prefix+'/runs',{method:'POST',headers:playHeaders,body})).status,200)
  for(let i=0;i<2;i++)assert.equal((await web(origin,jar,prefix+'/runs/fixture-run-01/finish',{method:'POST',headers:playHeaders,body})).status,200)
  assert.equal(await oldRead(),120)
  assert.equal((await (await web(origin,jar,prefix+'/me/wallet')).json()).wallet.xp_total,120)
  const history=await oldHistory()
  assert.deepEqual(history.map(e=>e.entry_id),['fixture-run-01','before-web'])
  assert.deepEqual((await (await web(origin,jar,prefix+'/me/wallet/ledger')).json()).items,history)
  const board=await (await web(origin,jar,prefix+'/leaderboards?board=global_xp')).json()
  assert.equal(board.me.player_ref,board.items[0].player_ref)
  const old=await (await web(origin,jar,prefix+'/legacy-leaderboard?game_id=hbut_stack&student_id=9876543210')).json()
  assert.equal(old.entries[0].player_name,'湖工学子')
  assert.ok(!JSON.stringify(old).includes(fakeStudent))
  const classic=await (await web(origin,jar,prefix+'/leaderboards?game_id=hbut_stack&board=classic&scope=school',{headers:playHeaders})).json()
  assert.equal(classic.entries[0].score,20);assert.equal(classic.scope_applied,'school');assert.equal(classic.source,'legacy_official')
  const jar2=new Map()
  assert.equal((await login(t,f,origin,jar2,{sub:secondOpenId})).done.headers.get('location'),'/')
  assert.equal((await (await web(origin,jar2,prefix+'/me/wallet')).json()).wallet.xp_total,7)
  assert.deepEqual((await (await web(origin,jar2,prefix+'/me/wallet/ledger')).json()).items,[])
  assert.equal((await web(origin,jar2,prefix+'/runs/fixture-run-01/finish',{method:'POST',headers:playHeaders,body})).status,401)
  assert.equal((await web(origin,jar,prefix+'/runs/fixture-run-01/finish',{method:'POST',headers:{...playHeaders,origin:'https://wrong.invalid'},body})).status,403)
  assert.equal((await web(origin,jar,'/auth/logout',{method:'POST'})).status,200)
  assert.equal((await web(origin,jar,prefix+'/runs/fixture-run-01/finish',{method:'POST',headers:playHeaders,body})).status,401)
  assert.equal((await web(origin,jar,'/games/hbut_stack/index.html')).status,401)
  assert.equal(await oldRead(),120)
})

test('logout during a pending callback cannot recreate an approved session',async t=>{
  const fixture=await fixtureIssuer(t), jar=new Map()
  let resolvePending, started;const ready=new Promise(r=>{started=r})
  const provider={async start(tx){return 'https://registered.example/authorize?state='+tx.state},async complete(){
    started()
    return new Promise(r=>{resolvePending=r})
  }}
  const origin=await bindApp(t,fixture,{clientId:'club-test'},async c=>{
    const auth=await createCampusAuth(c,provider),app=express();app.use('/auth',auth.router);return app
  })
  const tx=await (await web(origin,jar,'/auth/login',{method:'POST'})).json()
  const state=new URL(tx.authorization_url).searchParams.get('state')
  const callback=web(origin,jar,'/auth/callback?code=fixture&state='+state)
  await ready
  await web(origin,jar,'/auth/logout',{method:'POST'})
  const iat=Math.floor(Date.now()/1000),stamp=new Date(iat*1000).toISOString()
  resolvePending({claims:{sub:openId,app_approval:true,hbut_verification_method:'school_verify',hbut_verified_at:stamp,hbut_approved_at:stamp,iat,nbf:iat,exp:iat+240}})
  assert.equal((await callback).headers.get('location'),'/?auth=failed')
  assert.equal((await (await web(origin,jar,'/auth/session')).json()).authenticated,false)
})
test('original merge board and history keys retain identity; new H5 accounts do not share them',()=>{
  for(const key of ['hbut_current_save','hbut_history']){
    const memory=new Map([[key,'pre-existing old board']])
    const old=localSaveKey(key,''),a=localSaveKey(key,'mh-playground:'+openId),b=localSaveKey(key,'mh-playground:'+secondOpenId)
    memory.set(a,'A board');assert.equal(memory.get(b),undefined);assert.equal(memory.get(old),'pre-existing old board')
    assert.equal(localSaveKey(key,'unrelated-window'),key);assert.notEqual(a,b)
  }
})

test('ordinary external club: implementation returns its own stable receipt only after an App approval',async t=>{
  const issuer=await fixtureIssuer(t),origin=await bindApp(t,issuer,{clientId:'club-test'},createClub)
  const a=new Map(),b=new Map()
  const signup=jar=>web(origin,jar,'/signup',{method:'POST'})
  const sdkAsset=await web(origin,a,'/campus.js'); assert.equal(sdkAsset.status,200); assert.ok(sdkAsset.headers.get('ratelimit'))
  assert.equal((await signup(a)).status,401)
  assert.equal((await login(t,issuer,origin,a)).done.headers.get('location'),'/')
  const first=await (await signup(a)).json()
  assert.match(first.receipt,/^demo-[0-9a-f-]{36}$/)
  assert.deepEqual(await (await signup(a)).json(),first)
  assert.equal((await web(origin,a,'/api/game-platform/v1/me/wallet')).status,404)
  assert.equal((await login(t,issuer,origin,b,{sub:secondOpenId})).done.headers.get('location'),'/')
  assert.notEqual((await (await signup(b)).json()).receipt,first.receipt)
  assert.equal(issuer.grants.length,0)
  assert.equal((await web(origin,a,'/auth/logout',{method:'POST'})).status,200)
  assert.equal((await signup(a)).status,401)
})
