import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,createHash,webcrypto} from 'node:crypto'
import {readFile,mkdir} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import express from 'express'
import {chromium} from 'playwright-core'
import {fixtureIssuer,listen,bindApp,fakeStudent} from './fixtures.js'
import {createPlayground} from '../playground/server.js'
import {signPublishedManifest} from '../../../scripts/module_manifest_signer.mjs'
import {games,byId} from '../../../website-next/public/playground/catalog.mjs'
import {reviewedEntry,manifestSource} from '../../../website-next/public/playground/manifest.mjs'
import {createSession} from '../../../website-next/public/playground/session.mjs'
const webRoot=fileURLToPath(new URL('../../../website-next/public/playground/',import.meta.url)),api='/api/game-platform/v1',gid='hbut_stack'
const keys=()=>{const {privateKey,publicKey}=generateKeyPairSync('ed25519');return {privateKey,publicKey,keyId:'local-publication-fixture',raw:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64url')}}
function publication(id,origin,k){const base=origin+'/modules/main/'+id+'/2026122701'
 return signPublishedManifest({manifest:{module_id:id,module_name:id,version:'2026122701',channel:'main',package_sha256:'b'.repeat(64),package_size:64,entry_path:'index.html',package_url:base+'/bundle.zip',open_url:base+'/site/index.html'},signer:k,nowMs:1700000000000}).manifest}
test('12 reviewed IDs, duel is not a solo leaderboard; HTML clears fragment before loading application assets',async()=>{
 assert.equal(games.length,12);assert.equal(byId.size,12);assert.ok(byId.has('hecheng_hugongda')&&byId.has('hbut_2048'));assert.ok(!byId.has('hbut_monopoly')&&!byId.has('hugongda_escape'))
 const h=await readFile(path.join(webRoot,'index.html'),'utf8'),s=h.match(/<script>([^<]+)<\/script>/)[1]
 assert.ok(s.indexOf('replaceState')<s.indexOf('import('));assert.ok(h.includes('sha256-'+createHash('sha256').update(s).digest('base64')))
 assert.doesNotMatch(h,/<(?:link|img)[^>]+(?:src|href)=/);for(const g of games)await readFile(path.join(webRoot,'art',g.art+'.svg'))
})
test('browser verifies published manifest with existing release signer, binds fixed path, refuses unsigned entries',async()=>{
 const k=keys(),o='http://127.0.0.1:54321',m=publication(gid,o,k),args={m,id:gid,origin:o,keys:{[k.keyId]:k.raw},crypt:webcrypto}
 assert.equal((await reviewedEntry(args)).entry,m.open_url);await assert.rejects(reviewedEntry({...args,m:{...m,signature:undefined}}));await assert.rejects(reviewedEntry({...args,floor:m.release_seq+1}))
 assert.equal(manifestSource(gid,o,m.open_url),o+'/modules/main/'+gid+'/2026122701/manifest.json')
})
test('idle heartbeat does not refresh; active heartbeat rotates, stale generations cannot repopulate after logout',async()=>{
 let now=1700000000000,seq=0,calls=[];const val=()=>({access_token:'wbs_'+String(++seq).padStart(32,'x'),token_type:'Bearer',expires_at:new Date(now+200000).toISOString(),idle_expires_at:new Date(now+90000).toISOString(),heartbeat_after_s:60})
 let lobby;const fetcher=async(url,opt)=>{calls.push({url,opt});if(url.endsWith('/logout'))return new Response(null,{status:204});if(url.endsWith('/me/wallet'))return new Promise(ok=>{lobby=()=>ok(Response.json({wallet:{coin_balance:3}}))});return Response.json(val())}
 const s=createSession({origin:'http://localhost:1',fetcher,now:()=>now});await s.exchange('plt_'+'p'.repeat(24));await s.interact();assert.equal(calls.length,1);now+=61000;await Promise.all([s.interact(),s.interact()]);assert.equal(calls.length,2);const old=s.api('/me/wallet');await s.logout();lobby();await assert.rejects(old);assert.equal(s.live(),false);assert.ok(calls.every(c=>c.opt.credentials==='omit'))
})
const fixtureGame=`<!doctype html><html lang="zh-CN"><body><button id="move">完成一局</button><button id="again">重试原局</button><p id="state"></p><script type="module">
import {createParentRpcFetch} from '/playground/child-rpc.mjs'
import {createTransport} from '/official-sdk/transport.js'
import {createGamePlatformClient} from '/official-sdk/platform/game-platform-client.js'
const q=new URLSearchParams(location.search),id=q.get('game_id'),host=q.get('host_origin'),ns='mini-hbut:game-sdk:'
let ready=false,receipt='',sid='',proxy=createParentRpcFetch({gameId:id,hostOrigin:host,negotiated:()=>ready})
const official=createGamePlatformClient({baseUrl:location.origin+'/api/game-platform/v1',gameId:id,transport:createTransport({fetchImpl:proxy,retryDelaysMs:[]})})
const send=(type,m={})=>parent.postMessage({type:ns+type,game_id:id,protocol_version:1,...m},host),out=document.getElementById('state'),rid='run_local_fixture01'
const req=async(method,p,b,key)=>{const r=await proxy(location.origin+'/api/game-platform/v1'+p,{method,headers:key?{'Idempotency-Key':key}:{},...(b?{body:JSON.stringify(b)}:{})});if(!r.ok)throw Error('rpc '+r.status);return r.json()}
addEventListener('message',async e=>{if(e.source!==parent||e.origin!==host||e.data.game_id!==id)return;const m=e.data
 if(m.type===ns+'welcome'){ready=m.capabilities?.parent_rpc_v1===true;const v=await official.exchangeTicket({ticket:m.ticket,idempotencyKey:'local_session_key_01'});sid=v.sessionId;official.setSession({sessionId:sid,sessionToken:v.sessionToken});send('mode',{mode:'verified'});out.textContent='ready'}
 if(m.type===ns+'back'){const b=document.createElement('button');b.textContent='确认退出';b.id='exit';b.onclick=()=>send('exit');document.body.append(b);document.body.dataset.pgOverlay='pause'}})
const finish=()=>official.finishRun({runId:rid,sessionId:sid,platform:'web',runtime:'web',clientVersion:'1.5.0',startedAt:'2026-01-01T12:00:00Z',finishedAt:'2026-01-01T12:00:06Z',durationMs:6000,result:{score:12},requireRewards:true})
document.getElementById('move').onclick=async()=>{await official.createRun({runId:rid,sessionId:sid,clientVersion:'1.5.0',startedAt:'2026-01-01T12:00:00Z',platform:'web',runtime:'web'});await req('POST','/runs/'+rid+'/start',{run_id:rid,game_id:id},'local_start_key_0001');await finish();out.textContent='settled'}
document.getElementById('again').onclick=async()=>{await finish();await official.fetchRun(rid);out.textContent='receipt'}
send('hello',{request_id:'initial-welcome'})
</script></body></html>`
test('actual static lobby on local CDN, actual B4 API, real approval browser, signed game, receipt and exit; no production', {timeout:55000},async t=>{
 const issuer=await fixtureIssuer(t),k=keys(),cdnApp=express(),cdn=await listen(cdnApp,t),up=express(),hits=[],receipts=new Set()
 up.use(express.json());up.use((q,r,next)=>{hits.push({path:q.path,method:q.method});next()})
 up.get(api+'/me/wallet',(_q,r)=>r.json({wallet:{xp_total:108,coin_balance:31,level:3}}));up.get(api+'/me/daily-tasks',(_q,r)=>r.json({tasks:[{title:'完成一局',completed:false}]}))
 up.get(api+'/me/profile',(_q,r)=>r.json({profile:{class_name:'测试一班',school_name:'测试校'}}))
 up.get('/api/game-rank/leaderboard',(q,r)=>r.json({leaderboard:[{rank:1,score:47,total_score:94,player_name:'棋友甲',class_name:'测试一班',student_id:fakeStudent}],player:{rank:1,score:47}}))
 up.get(api+'/leaderboards',(q,r)=>r.json(q.query.board==='verified'
  ?{success:true,board:'verified',scope_applied:q.query.scope||'school',game_id:q.query.game_id,entries:[{rank:1,player_ref:'ref_dash_1',player_name:'跑酷冠军',score:256,is_self:true}],next_cursor:null}
  :{success:true,board:'global_xp',items:[],me:null}))
 up.post(api+'/tickets',(_q,r)=>r.json({ticket:'gpt_local_upstream_fixture',expires_at:new Date(Date.now()+120000).toISOString()}))
 up.post(api+'/sessions',(_q,r)=>r.status(201).json({success:true,session_id:'session_local_fixture01',session_token:'gs_local_upstream_fixture',expires_at:new Date(Date.now()+120000).toISOString()}))
 up.post(api+'/runs',(q,r)=>r.status(201).json({success:true,run:{run_id:q.body.run_id,status:'CREATED'}}));up.post(api+'/runs/:id/start',(q,r)=>r.json({success:true,run:{run_id:q.params.id,status:'STARTED'}}))
 up.post(api+'/runs/:id/finish',(q,r)=>{receipts.add(q.params.id+':'+q.get('idempotency-key'));r.json({success:true,run:{run_id:q.params.id,status:'SETTLED',score:12}})});up.get(api+'/runs/:id',(q,r)=>r.json({success:true,run:{run_id:q.params.id,status:'SETTLED'}}))
 const upstreamOrigin=await listen(up,t),nas=await bindApp(t,issuer,{},c=>createPlayground({...c,upstreamOrigin,apiOnly:true,cdnDevOrigin:cdn}))
 const html=(await readFile(path.join(webRoot,'index.html'),'utf8')).replace("connect-src 'self' https://playground.xn--vhq74jc2fzpchter27a.com","connect-src 'self' "+nas)
 cdnApp.get('/playground/',(_q,r)=>r.type('html').send(html));cdnApp.get('/playground/config.mjs',(_q,r)=>r.type('application/javascript').send('export const BFF_ORIGIN='+JSON.stringify(nas)+';export const PUBLISHERS='+JSON.stringify({[k.keyId]:k.raw})))
 cdnApp.use('/official-sdk',express.static(fileURLToPath(new URL('../../modules-src/_sdk/src/',import.meta.url))));cdnApp.use('/playground',express.static(webRoot));cdnApp.get('/modules/main/catalog.json',(_q,r)=>r.json({modules:games.map(g=>({id:g.id,manifest_url:cdn+'/modules/main/'+g.id+'/manifest.json'}))}))
 cdnApp.get('/modules/main/:id/manifest.json',(q,r)=>r.json(publication(q.params.id,cdn,k)))
 cdnApp.get('/modules/main/:id/2026122701/site/index.html',(q,r)=>r.type('html').send(q.params.id==='hbut_gomoku'?'<h1>本地好友棋桌</h1>':fixtureGame))
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});t.after(()=>browser.close())
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});const page=await ctx.newPage(),errors=[],wire=[],childMsgs=[]
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().startsWith(nas+'/api/web-session/exchange'))wire.push(r.url())})
 await page.exposeFunction('sampleFixtureMessage',m=>childMsgs.push(m));await page.addInitScript(()=>{if(window!==parent)addEventListener('message',e=>window.sampleFixtureMessage(e.data))})
 await page.route(issuer.issuer+'/authorize?**',r=>r.fulfill({contentType:'text/html',body:'<button>批准本地测试</button>'}))
 const allowed=new Set([cdn,nas,issuer.issuer]);await ctx.route('**/*',r=>allowed.has(new URL(r.request().url()).origin)?r.continue():r.abort())
 await page.goto(cdn+'/playground/');await page.locator('.card').first().waitFor();assert.equal(await page.locator('.card').count(),12);await page.locator('[data-game=hbut_stack]').click();assert.equal(await page.locator('iframe').count(),0)
 await page.locator('#login').click();await page.waitForURL(issuer.issuer+'/authorize?**');await page.goto(nas+issuer.approve(page.url()));await page.waitForFunction(()=>document.querySelector('#coin')?.textContent==='31')
 assert.equal(new URL(page.url()).hash,'');assert.equal(wire.length,1);assert.equal(await page.locator('.card').count(),12)
 await page.getByRole('button',{name:'好友对战',exact:true}).click();assert.equal(await page.locator('.card').count(),1);await page.locator('[data-game=hbut_gomoku]').click();await page.frameLocator('#slot iframe').getByRole('heading',{name:'本地好友棋桌'}).waitFor()
 await page.locator('#game-back').click();await page.locator('#leave').click();await page.getByRole('button',{name:'全部',exact:true}).click()
 await page.locator('#rank-game').selectOption('hbut_stack');await page.locator('#scopes [data-scope=class]').click();await page.locator('#ranking .me').waitFor();await page.locator('#scopes [data-scope=class_total]').click();await page.waitForFunction(()=>document.querySelector('#ranking')?.textContent.includes('94'))
 await page.locator('#rank-game').selectOption('hbut_campus_dash');await page.locator('#scopes [data-scope=school]').click();await page.waitForFunction(()=>document.querySelector('#ranking')?.textContent.includes('256')&&document.querySelector('#ranking')?.textContent.includes('跑酷冠军'))
 const ev=process.env.FOX_LOBBY_EVIDENCE;if(ev){await mkdir(ev,{recursive:true});await page.screenshot({path:path.join(ev,'lobby-390.png'),fullPage:true})}
 await page.locator('[data-game=hbut_stack]').click();const f=page.frameLocator('#slot iframe');await f.locator('#state').getByText('ready').waitFor();await f.locator('#move').click();await f.locator('#state').getByText('settled').waitFor();await f.locator('#again').click();await f.locator('#state').getByText('receipt').waitFor()
 assert.equal(receipts.size,1);assert.equal(hits.filter(h=>h.path.endsWith('/finish')).length,2);assert.ok(!JSON.stringify(childMsgs).includes('wbs_')&&!JSON.stringify(childMsgs).includes('local_upstream_fixture'))
 await page.locator('#game-back').click();await f.locator('#exit').click();await page.locator('#logout').waitFor();await page.locator('#logout').click();await page.locator('#login').waitFor()
 assert.equal(await page.locator('#coin').textContent(),'—');await page.reload();await page.locator('#login').waitFor();assert.equal(await page.locator('iframe').count(),0)
 const storage=await page.evaluate(()=>[Object.keys(localStorage),Object.keys(sessionStorage),document.cookie]);assert.deepEqual(storage,[[],[],''])
 if(ev){for(const [w,h] of [[375,667],[390,844],[412,915],[768,1024],[1280,800],[320,568]]){await page.setViewportSize({width:w,height:h});await page.waitForTimeout(65);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(ev,'shelf-'+w+'.png')})}}
 assert.deepEqual(errors,[])
})

test('legacy browser navigation redirects only to reviewed CDN; hold compatibility switch and original health/auth',async t=>{
 const issuer=await fixtureIssuer(t),cdn=await listen(express(),t),upstreamOrigin=await listen(express(),t)
 const setup=mode=>bindApp(t,issuer,{},c=>createPlayground({...c,apiOnly:true,cdnDevOrigin:cdn,upstreamOrigin,cdnRedirect:mode}))
 const on=await setup(true),off=await setup(false),get=(o,p,accept='text/html')=>fetch(o+p,{headers:{accept},redirect:'manual'})
 const r=await get(on,'/?theme=light&game_id=hbut_stack&from=app-center')
 assert.equal(r.status,302);assert.equal(r.headers.get('location'),'https://hbut.6661111.xyz/playground/?theme=light&from=app-center#/play/hbut_stack')
 assert.equal((await get(on,'/health')).status,200);assert.notEqual((await get(on,'/auth/session')).status,302);assert.equal((await get(on,'/','application/json')).status,404);assert.equal((await get(off,'/')).status,404)
})
