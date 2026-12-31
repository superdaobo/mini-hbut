import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {evidencePath,summarize} from '../../../../../tools/playtest/player-bot.mjs'
const run=promisify(execFile),round=process.argv[2],start=Number(process.argv[3]||0),root=evidencePath('hbut_memory_match')
if(!/^r[1-4]$/.test(round))throw Error('use r1..r4')
const ranges=[];for(let i=start;i<51;i+=3)ranges.push(i)
while(ranges.length)await Promise.all(ranges.splice(0,3).map(async i=>{const {stdout}=await run(process.execPath,['playtest/cohort.mjs',round,String(i),'3'],{timeout:55000,windowsHide:true});console.log(stdout.trim())}))
const rows=[];for(let i=0;i<51;i+=3)rows.push(...JSON.parse(await readFile(path.join(root,round+'-'+i+'.json'),'utf8')))
const result=Object.fromEntries(['blind','impaired','expert'].map(m=>{const a=rows.filter(x=>x.profile===m);return [m,{...summarize(a),meanPairs:a.reduce((n,x)=>n+x.pairs,0)/a.length,mistakes:a.reduce((n,x)=>n+x.mistakes,0),swaps:a.reduce((n,x)=>n+x.swaps,0)}]}))
await writeFile(path.join(root,round+'-summary.json'),JSON.stringify({round,seeds:new Set(rows.map(x=>x.seed)).size,result},null,2));console.log('SUMMARY',JSON.stringify(result))
