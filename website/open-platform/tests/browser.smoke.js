// Opt in via npm run test:browser. Only localhost services + a fresh, headless browser profile.
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {chromium} from 'playwright-core'
import {createPlayground} from '../playground/server.js'
import {fixtureIssuer,listen,bindApp,openId,secondOpenId} from './fixtures.js'

test('real game bundles in Chromium: protected entry, existing history, gameplay, receipt, account switch, old saves intact', {timeout:75000},async t=>{
  const f=await fixtureIssuer(t)
  let account=openId
  f.issuerApp.get('/authorize',(req,res)=>res.type('html').send('<p>Local test issuer, not a real phone.</p><button id="approve">Approve synthetic login</button>'))
  let points=100
  const rows=[{reason_code:'旧入口历史',xp_delta:100,coin_delta:0}]
  const game=express();game.use(express.json())
  const api='/api/game-platform/v1'
  const settled=new Set(),tickets=new Map(),sessions=new Map(),finishedBodies=[]
  function identity(req){
    const token=(req.get('authorization')||'').slice(7)
    if(f.grants.includes(token)){return JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub}
    return sessions.get(token)
  }
  game.get(api+'/meta',(req,res)=>res.json({success:true,protocol_version:{min:1,max:1},features:{run_v2:true,verified_reward:true},capabilities:{run_v2:true}}))
  game.get(api+'/me/wallet',(req,res)=>res.json({success:true,xp_total:identity(req)==='second-canonical-actor'?7:points,level:1,coin_balance:3}))
  game.get(api+'/me/wallet/ledger',(req,res)=>res.json({success:true,items:identity(req)==='second-canonical-actor'?[]:rows}))
  game.get(api+'/me/daily-tasks',(_req,res)=>res.json({success:true,tasks:[]}))
  game.get(api+'/leaderboards',(_req,res)=>res.json({success:true,board:'global_xp',items:[{player_ref:'fixture',display_name:'合成玩家',xp_total:points}],me:{player_ref:'fixture'}}))
  game.get('/api/game-rank/leaderboard',(_req,res)=>res.json({success:true,leaderboard:[{rank:1,player_name:'旧榜玩家',score:42}]}))
  game.post(api+'/tickets',(req,res)=>{const who=identity(req);if(!who)return res.sendStatus(401)
    const k='gpt_'+crypto.randomUUID();tickets.set(k,who);res.status(201).json({success:true,ticket:k,expires_at:new Date(Date.now()+120000).toISOString()})})
  game.post(api+'/sessions',(req,res)=>{const who=tickets.get(req.body.ticket);if(!who)return res.sendStatus(401)
    const k='gs_'+crypto.randomUUID();sessions.set(k,who);res.status(201).json({success:true,session_id:'session_'+crypto.randomUUID(),session_token:k,expires_at:new Date(Date.now()+240000).toISOString()})})
  game.post(api+'/runs',(req,res)=>identity(req)?res.json({success:true,run:{run_id:req.body.run_id,status:'CREATED'}}):res.sendStatus(401))
  game.post(api+'/runs/:id/finish',(req,res)=>{if(!identity(req))return res.sendStatus(401)
    const id=req.params.id;assert.equal(id,req.body.run_id);assert.equal(req.body.game_id,'hbut_stack')
    if(!settled.has(id)){points+=20;settled.add(id);rows.unshift({reason_code:'叠塔结算',xp_delta:20,coin_delta:0})}
    finishedBodies.push(req.body);res.json({success:true,run:{run_id:id,status:'SETTLED'},settlement:{reward_status:'granted',xp_delta:20}})})
  const gameOrigin=await listen(game,t)
  const origin=await bindApp(t,f,{},c=>createPlayground({...c,upstreamOrigin:gameOrigin,gamesDist:process.env.PLAYGROUND_GAMES_DIST,enabledGames:['hbut_stack','hecheng_hugongda']}))
  const browser=await chromium.launch({ channel: 'chrome',headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--mute-audio']})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1000,height:800}})
  let syntheticCallback
  await page.route(f.issuer+'/authorize?**',async route=>{
    syntheticCallback=f.approve(route.request().url(),{sub:account})
    await route.continue()
  })
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  const unrelated=[]
  await page.route('**/*',async r=>{const h=new URL(r.request().url()).hostname
    if(h!=='127.0.0.1' && h!=='localhost'){unrelated.push(h);return r.abort()}return r.fallback()})
  async function approve(){
    await page.locator('#signin').click()
    await page.locator('#approve').waitFor()
    await page.goto(origin+syntheticCallback)
    await page.locator('#workspace').waitFor()
  }
  await page.goto(origin)
  assert.equal(await page.locator('#workspace').isVisible(),false)
  assert.equal((await page.request.get(origin+'/games/hbut_stack/index.html')).status(),401)
  // Independent legacy key must survive logout/rollback; new H5 must not use it.
  const sentinel=JSON.stringify([{score:99,date:1,maxLevel:1}])
  await page.evaluate(s=>localStorage.setItem('hbut_history',s),sentinel)
  await approve()
  await page.getByText('旧入口历史',{exact:false}).waitFor()
  assert.equal(await page.locator('#xp').innerText(),'100')
  await page.getByRole('button',{name:'湖工叠塔'}).click()
  await page.locator('iframe:visible').waitFor({timeout:24000})
  const stack=page.frameLocator('iframe')
  const drop=stack.locator('#drop-button')
  await drop.waitFor()
  for(let i=0;i<20 && !finishedBodies.length;i++){
    if(await drop.isEnabled())await drop.click({timeout:3000})
    await new Promise(r=>setTimeout(r,85))
  }
  assert.equal(finishedBodies.length>0,true,'an actual stack game must send one terminal receipt')
  // 全屏游戏页通过左上角「返回」回到总面板（hash 路由回退并自动刷新结算收益）
  await page.locator('#back-to-panel').click()
  await page.locator('#workspace').waitFor({state:'visible'})
  await page.getByText('叠塔结算',{exact:false}).waitFor()
  assert.equal(await page.locator('#xp').innerText(),'120')
  await page.getByRole('button',{name:'合成湖工大'}).click()
  await page.waitForURL(url=>url.hash==='#/play/hecheng_hugongda')
  await page.locator('iframe:visible').waitFor({timeout:24000})
  const merge=page.frameLocator('iframe')
  await merge.getByRole('button',{name:'记录',exact:true}).click()
  await merge.getByText('暂无记录，先完成一局。').waitFor()
  assert.equal(await page.evaluate(()=>localStorage.getItem('hbut_history')),sentinel)
  await page.locator('#back-to-panel').click()
  await page.locator('#workspace').waitFor({state:'visible'})
  await page.locator('#logout').click();await page.locator('#signin').waitFor()
  assert.equal(await page.evaluate(()=>localStorage.getItem('hbut_history')),sentinel)
  assert.equal((await page.request.get(origin+'/games/hecheng_hugongda/index.html')).status(),401)
  account=secondOpenId
  await approve();await page.waitForFunction(()=>document.querySelector('#xp').textContent==='7')
  assert.equal(await page.locator('#ledger').innerText(),'暂无记录')
  assert.equal(await page.evaluate(()=>localStorage.getItem('hbut_history')),sentinel)
  assert.deepEqual(unrelated,[]);assert.deepEqual(errors,[])
})
