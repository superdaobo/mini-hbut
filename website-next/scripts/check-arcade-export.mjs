/** Run after the ordinary static Next build. Checks artifacts; does not deploy, sign, or mutate them. */
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const src=fileURLToPath(new URL('../public/playground/',import.meta.url)),site=path.resolve(process.argv[2]||fileURLToPath(new URL('../dist/',import.meta.url)))
const hash=b=>createHash('sha256').update(b).digest('hex')
async function walk(dir,prefix=''){const names=[];for(const e of await readdir(dir,{withFileTypes:true})){const n=prefix+e.name;if(e.isDirectory())names.push(...await walk(path.join(dir,e.name),n+'/'));else if(e.isFile())names.push(n)}return names}
const input=await walk(src);let bytes=0
for(const name of input){const a=await readFile(path.join(src,name)),b=await readFile(path.join(site,'playground',name));assert.equal(hash(b),hash(a),'Published file differs: '+name);bytes+=a.byteLength}
const home=await readFile(path.join(site,'index.html'),'utf8'),demo=await readFile(path.join(site,'app-demo/index.html'))
for(const text of [home,demo.toString('utf8')])assert.doesNotMatch(text,/<(?:script|link|img)\b[^>]+(?:src|href)=["'][^"']*\/playground\//i)
if(process.argv[3])assert.equal(hash(demo),hash(await readFile(path.resolve(process.argv[3]))),'Existing app demo HTML changed')
console.log(JSON.stringify({files:input.length,bytes,staticGamePosters:input.filter(f=>/^art\/.+\.svg$/.test(f)&&f!=='art/hero.svg').length,homeImports:0,demoImports:0,appDemoSha256:hash(demo)}))
