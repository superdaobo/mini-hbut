import { chromium } from 'playwright'
import { mkdir,writeFile } from 'node:fs/promises'
import path from 'node:path'
export const VIEWPORTS=Object.freeze([[375,667,2],[390,844,3],[412,915,2],[768,1024,2],[1280,800,1],[320,568,2]])
export const openBrowser=()=>chromium.launch({channel:'chrome',headless:true})
const slug=s=>{if(!/^[a-zA-Z0-9_.-]{1,100}$/.test(s)||s==='.'||s==='..')throw new Error('Invalid evidence label');return s}
export function evidencePath(gameId,root=process.env.FOX_ARCADE_EVIDENCE||'D:/wt/fox-arcade-evidence'){
  return path.resolve(root,slug(gameId))
}
export function makeRandom(seed){let n=seed>>>0;return()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296}}
export async function openTrial(browser,{gameId,url,viewport=VIEWPORTS[1],record=false,root}){
  const local=new URL(url)
  if(!['127.0.0.1','localhost','[::1]'].includes(local.hostname)||!['http:','https:'].includes(local.protocol))throw new Error('Playtest only accepts local fixtures')
  const dir=evidencePath(gameId,root);await mkdir(dir,{recursive:true});const [width,height,deviceScaleFactor]=viewport
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor,hasTouch:width<1000,
    ...(record?{recordVideo:{dir,size:{width:Math.min(1280,width),height:Math.min(1024,height)}}}:{})})
  await ctx.route('**/*',async r=>{let u;try{u=new URL(r.request().url())}catch{return r.abort()}
    if(['data:','blob:'].includes(u.protocol)||(['http:','https:'].includes(u.protocol)&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))return r.continue()
    return r.abort('blockedbyclient')})
  const p=await ctx.newPage();try{await p.goto(url,{waitUntil:'domcontentloaded',timeout:10000})}catch(e){await ctx.close();throw e}
  return {page:p,dir,async screenshot(name){const file=path.join(dir,slug(name)+'.png');await p.screenshot({path:file,timeout:5000});return file},
    async json(name,obj){const file=path.join(dir,slug(name)+'.json');await writeFile(file,JSON.stringify(obj,null,2));return file},
    async close(){const video=p.video();await ctx.close();return video?await video.path():null}}
}
/** iterate() reads the game like a human and returns one physical gesture, never mutates game state. */
export class PlayerBot{
  constructor(page,{delay=140,errorRate=0,seed=1}={}){this.page=page;this.delay=delay;this.errorRate=errorRate;this.rng=makeRandom(seed)}
  async observe(){return this.page.evaluate(()=>({state:window.__PLAYGROUND_DEBUG__.getState(),boxes:window.__PLAYGROUND_DEBUG__.getHitboxes()}))}
  async act(g,boxes=[]){if(!g)return
    // Error trials make a real, reproducible slip, not a dropped input.
    if(this.rng()<this.errorRate){
      if(g.kind==='key'){const wrong=['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Space'].filter(k=>k!==g.key);g={kind:'key',key:wrong[Math.floor(this.rng()*wrong.length)]}}
      else {const other=boxes.filter(b=>b.visible!==false&&b.inViewport!==false&&['action','cell','entity'].includes(b.kind)&&!(g.x>=b.x&&g.x<b.x+b.w&&g.y>=b.y&&g.y<b.y+b.h))
        const b=other[Math.floor(this.rng()*other.length)];g=b?{kind:g.kind==='tap'?'tap':'click',x:b.x+b.w/2,y:b.y+b.h/2}:{...g,x:Math.max(0,g.x-18),y:Math.max(0,g.y-12)}}
    }
    if(g.kind==='key')return this.page.keyboard.press(g.key)
    if(g.kind==='tap')return this.page.touchscreen.tap(g.x,g.y)
    if(g.kind==='click')return this.page.mouse.click(g.x,g.y)
    if(g.kind==='drag'){await this.page.mouse.move(g.x,g.y);await this.page.mouse.down();try{
      if(g.holdMs)await this.page.waitForTimeout(g.holdMs);await this.page.mouse.move(g.toX,g.toY,{steps:5})}finally{await this.page.mouse.up()}return}
    throw new Error('Unknown gesture')}
  async play(decide,{maxMs=45000,stop=s=>s.phase==='result'}={}){const start=Date.now();let inputCount=0
    while(Date.now()-start<maxMs){const obs=await this.observe();if(stop(obs.state))return {state:obs.state,inputCount,wallMs:Date.now()-start}
      const g=await decide(obs);if(g){await this.act(g,obs.boxes);inputCount++}await this.page.waitForTimeout(this.delay)}
    return {state:(await this.observe()).state,inputCount,wallMs:Date.now()-start,timedOut:true}}
}
export function summarize(rows){const values=rows.map(x=>x.durationMs).sort((a,b)=>a-b)
  if(!values.length)return {n:0};const p=q=>values[Math.max(0,Math.ceil(q*values.length)-1)]
  const reasons={};for(const r of rows)reasons[r.reason??'unknown']=(reasons[r.reason??'unknown']||0)+1
  return {n:rows.length,p50Ms:p(.5),p90Ms:p(.9),meanScore:rows.reduce((s,r)=>s+r.score,0)/rows.length,reasons}}
