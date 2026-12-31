import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {evidencePath,summarize} from '../../../../../tools/playtest/player-bot.mjs'
const run=promisify(execFile), round=process.argv[2],start=Number(process.argv[3]||0)
if(!/^r[1-4]$/.test(round))throw Error('use r1..r4')
const ranges=[];for(let i=start;i<51;){const n=Math.min(i===0?3:6,51-i);ranges.push([i,n]);i+=n}
while(ranges.length)await Promise.all(ranges.splice(0,2).map(async ([i,n])=>{
 let {stdout}=await run(process.execPath,['playtest/cohort.mjs',round,String(i),String(n)],{timeout:55000,windowsHide:true})
 console.log(stdout.trim())
}))
const root=evidencePath('hbut_stack'), rows=[]
for(const i of [0,3,9,15,21,27,33,39,45])rows.push(...JSON.parse(await readFile(path.join(root,round+'-'+i+'.json'),'utf8')))
const result=Object.fromEntries(['blind','impaired','expert'].map(mode=>{
 const a=rows.filter(v=>v.mode===mode),ss=a.map(x=>x.score).sort((a,b)=>a-b)
 return [mode,{...summarize(a),scoreP50:ss[Math.floor(ss.length/2)],scoreP90:ss[Math.ceil(ss.length*.9)-1],
   first5:a.filter(x=>x.layers>=5).length, meanLayers:a.reduce((n,x)=>n+x.layers,0)/a.length,
   repairs:a.reduce((n,x)=>n+x.repairs,0),censored:a.filter(x=>x.reason==='time_censored').length}]}))
await writeFile(path.join(root,round+'-summary.json'),JSON.stringify({round,n:rows.length,seedCount:new Set(rows.map(r=>r.seed)).size,result},null,2));console.log('SUMMARY',JSON.stringify(result))
