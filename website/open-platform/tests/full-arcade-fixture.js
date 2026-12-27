import assert from 'node:assert/strict'
import {generateKeyPairSync,createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import express from 'express'
import {fixtureIssuer,listen,bindApp,fakeStudent} from './fixtures.js'
import {createPlayground} from '../playground/server.js'
import {signPublishedManifest} from '../../../scripts/module_manifest_signer.mjs'
import {games} from '../../../website-next/public/playground/catalog.mjs'
// All network participants bind loopback. Every game runs its real published site, not a test reconstruction.
export async function integratedFixture(t,dist){
 const issuer=await fixtureIssuer(t),site=express(),cdn=await listen(site,t),api='/api/game-platform/v1',up=express(),events=[],receipts=new Map(),sessions=new Map(),runs=new Map(),scores=new Map()
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),k={privateKey,publicKey,keyId:'integration-local-test'},raw=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64url')
 const root=fileURLToPath(new URL('../../../website-next/public/playground/',import.meta.url)),modules=path.join(dist,'main')
 const own=new Set(games.map(x=>x.id)),json=(p)=>readFile(p,'utf8').then(JSON.parse)
 up.use(express.json());up.use((q,r,n)=>{events.push({path:q.path,method:q.method,id:q.body?.game_id||q.query.game_id,body:q.path.endsWith('/finish')?q.body.result:null});n()})
 up.get(api+'/meta',(q,r)=>r.json({success:true,protocol_version:{min:1,max:1},server_version:'local-test',features:{legacy_dual_write:false,run_v2:true,settlement:true,economy:true,game_verified_session_enabled:true},capabilities:{leaderboard:true,wallet:true,daily_tasks:true},limits:{}}))
 up.get(api+'/me/wallet',(_q,r)=>r.json({wallet:{xp_total:20,coin_balance:31,level:3}}));up.get(api+'/me/daily-tasks',(_q,r)=>r.json({tasks:[{title:'完成一局',completed:false}]}));up.get(api+'/me/profile',(_q,r)=>r.json({profile:{class_name:'本地一班',school_name:'本地学校'}}))
 up.get('/api/game-rank/leaderboard',(q,r)=>{const score=scores.get(q.query.game_id)||0;r.json({leaderboard:score?[{rank:1,score,total_score:score,player_name:'本地玩家',class_name:'本地一班',student_id:fakeStudent}]:[],player:score?{rank:1,score}:null})})
 const tids=new Map();let n=0
 up.post(api+'/tickets',(q,r)=>{assert(own.has(q.body.game_id));const tt='gpt_local_'+(++n).toString().padStart(20,'0');tids.set(tt,q.body.game_id);r.json({ticket:tt,expires_at:new Date(Date.now()+120000).toISOString()})})
 up.post(api+'/sessions',(q,r)=>{assert.equal(tids.get(q.body.ticket),q.body.game_id);const sid='session_local_'+(++n).toString().padStart(12,'0'),tok='gs_local_'+n.toString().padStart(22,'0');sessions.set(sid,{id:q.body.game_id,tok});r.status(201).json({success:true,session_id:sid,session_token:tok,expires_at:new Date(Date.now()+120000).toISOString()})})
 up.post(api+'/runs',(q,r)=>{const b=q.body,s=sessions.get(b.session_id);assert(s&&s.id===b.game_id);assert.equal(q.get('authorization'),'Bearer '+s.tok);runs.set(b.run_id,{id:b.game_id,sid:b.session_id,status:'CREATED'});r.status(201).json({success:true,run:{run_id:b.run_id,status:'CREATED'}})})
 up.post(api+'/runs/:id/start',(q,r)=>{const run=runs.get(q.params.id);assert(run);run.status='STARTED';r.json({success:true,run:{run_id:q.params.id,status:run.status}})})
 up.post(api+'/runs/:id/finish',(q,r)=>{const run=runs.get(q.params.id);assert(run);assert.equal(q.get('authorization'),'Bearer '+sessions.get(run.sid).tok);const b=q.body;assert(Number.isFinite(b.result?.score));run.status='SETTLED';if(!receipts.has(q.params.id)){receipts.set(q.params.id,{game:run.id,score:b.result.score,moveCount:b.result.moves??b.result.move_count,durationMs:b.duration_ms});scores.set(run.id,Math.max(b.result.score,scores.get(run.id)||0))}r.json({success:true,run:{run_id:q.params.id,status:run.status},settlement:{status:'SETTLED',xp_awarded:1,coins_awarded:1}})})
 up.get(api+'/runs/:id',(q,r)=>{const run=runs.get(q.params.id);r.json({success:!!run,run:{run_id:q.params.id,status:run?.status}})})
 const upstreamOrigin=await listen(up,t),nas=await bindApp(t,issuer,{},c=>createPlayground({...c,upstreamOrigin,apiOnly:true,cdnDevOrigin:cdn}))
 const html=(await readFile(path.join(root,'index.html'),'utf8')).replace("connect-src 'self' https://playground.xn--vhq74jc2fzpchter27a.com","connect-src 'self' "+nas)
 site.get('/playground/',(_q,r)=>r.type('html').send(html));site.get('/playground/config.mjs',(_q,r)=>r.type('application/javascript').send('export const BFF_ORIGIN='+JSON.stringify(nas)+';export const PUBLISHERS='+JSON.stringify({[k.keyId]:raw})));site.use('/playground',express.static(root))
 const c=await json(path.join(modules,'catalog.json'));for(const id of own)assert(c.modules.find(m=>m.id===id));assert(!c.modules.find(m=>m.id==='hugongda_escape'));assert.equal(own.has('hbut_monopoly'),false)
 site.get('/modules/main/catalog.json',(_q,r)=>r.json({...c,modules:c.modules.map(m=>({...m,manifest_url:cdn+'/modules/main/'+m.id+'/manifest.json'}))}))
 const reviewed=new Map();for(const id of own){const m=await json(path.join(modules,id,'manifest.json')),base=cdn+'/modules/main/'+id+'/'+m.version,archive=await readFile(path.join(modules,id,m.version,'bundle.zip'));assert.equal(createHash('sha256').update(archive).digest('hex'),m.package_sha256);assert.equal(archive.length,m.package_size);reviewed.set(id,signPublishedManifest({manifest:{...m,open_url:base+'/site/'+m.entry_path,package_url:base+'/bundle.zip'},signer:k,nowMs:1700000000000}).manifest)}
 site.get(['/modules/main/:id/manifest.json','/modules/main/:id/:version/manifest.json'],(q,r)=>{const m=reviewed.get(q.params.id);if(!m||q.params.version&&q.params.version!==m.version)return r.sendStatus(404);r.json(m)})
 site.use('/modules/main',express.static(modules));return {cdn,nas,issuer,events,receipts,runs,scores}
}
export async function openOfficial(browser,f,viewport={width:390,height:844}){
 const context=await browser.newContext({viewport,hasTouch:true,reducedMotion:'reduce'}),page=await context.newPage(),errors=[],third=[],origins=new Set([f.cdn,f.nas,f.issuer.issuer]);page.setDefaultTimeout(4500)
 await context.route('**/*',r=>{const u=new URL(r.request().url());if(['data:','blob:'].includes(u.protocol)||origins.has(u.origin))return r.continue();third.push(u.origin);return r.abort()})
 await page.route(f.issuer.issuer+'/authorize?**',r=>r.fulfill({contentType:'text/html',body:'<button>授权本地测试</button>'}));page.on('pageerror',e=>errors.push(e.message))
 await page.goto(f.cdn+'/playground/');await page.locator('#login').click();await page.waitForURL(f.issuer.issuer+'/authorize?**');await page.goto(f.nas+f.issuer.approve(page.url()));await page.waitForFunction(()=>document.querySelector('#coin')?.textContent==='31')
 return {context,page,errors,third}
}
