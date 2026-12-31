// Run from website/open-platform: npm run example:club. A separate registered client is mandatory.
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createCampusAuth } from '@mini-hbut/campus-sdk/server'
export async function createClub(options) {
  const auth = await createCampusAuth(options)
  const app = express()
  app.disable('x-powered-by')
  app.use((_req,res,next)=>{res.set('Referrer-Policy','no-referrer').set('Cache-Control','no-store')
    .set('X-Content-Type-Options','nosniff').set('Content-Security-Policy',"default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");next()})
  app.use('/auth',auth.router)
  app.get('/campus.js',rateLimit({windowMs:60000,limit:1800,keyGenerator:()=> 'club-sdk-asset',standardHeaders:'draft-7',legacyHeaders:false}),
    (_req,res)=>res.sendFile(fileURLToPath(import.meta.resolve('@mini-hbut/campus-sdk/browser'))))
  app.use(express.static(fileURLToPath(new URL('./public/',import.meta.url))))
  // Local demonstration store only. A club owns its own durable registration/receipt database.
  const receipts = new Map()
  app.post('/signup',auth.requireOrigin,auth.requireSession,(req,res)=>{
    const id=req.campus.open_id
    if(!receipts.has(id)){
      if(receipts.size>=1000)return res.status(503).json({error:'DEMO_CAPACITY'})
      receipts.set(id,'demo-'+randomUUID())
    }
    res.json({receipt:receipts.get(id)})
  })
  return app
}

if(process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const env=process.env
  const app=await createClub({issuer:env.MINI_HBUT_OIDC_ISSUER,publicUrl:env.PUBLIC_URL,
    clientId:env.MINI_HBUT_CLIENT_ID,clientSecret:env.MINI_HBUT_CLIENT_SECRET,
    allowInsecureLocalhost:env.MINI_HBUT_DEV_LOOPBACK==='1'})
  app.listen(Number(env.PORT??4311),env.BIND_HOST??'127.0.0.1')
}
