import {writeFile,mkdir} from 'node:fs/promises'
import {size,center,edge,rim,exits,seeded,mix} from '../src/game/hex.js'
import {fromLayout,solve} from '../src/game/hunt.js'
const choose=(a,r)=>a.map(v=>[v,r()]).sort((a,b)=>a[1]-b[1]).map(x=>x[0])
const first=Number(process.argv[2]||0),end=Math.min(20,first+5),set=[],sol=[]
for(let stage=first;stage<end;stage++){for(let v=0;v<4;v++){let good=false
 for(let attempt=0;attempt<100&&!good;attempt++){const tie=mix(1307+stage*8719+v*177+attempt*103),rng=seeded(tie),gates=choose(rim,rng).slice(0,3+(stage>=4?1:0)+(stage>=13?1:0))
  const inside=Array.from({length:size},(_,i)=>i).filter(i=>i!==center&&!edge(i)),terrain=choose(inside,rng).slice(0,3+(tie%4))
  const blocked=[...rim.filter(i=>!gates.includes(i)),...terrain],pond=blocked.filter((_,j)=>j%3===0),tables=blocked.filter((_,j)=>j%3!==0)
  const l={tie,limit:6+(stage%3)+(stage>=10?1:0),pond,tables};const s=fromLayout(l,stage),e=exits(center,s.wall)
  if(e.distance<3||e.routes.length<2||e.available.length<2)continue
  const path=solve(s,100);if(!path||path.length<(stage<4?2:3))continue;set.push(l);sol.push(path);good=true}
 if(!good)throw Error('could not certify '+stage+':'+v)}}
await mkdir('src/layouts',{recursive:true});await mkdir('tests/witness',{recursive:true})
await writeFile('src/layouts/chapter-'+first+'.json',JSON.stringify(set));await writeFile('tests/witness/chapter-'+first+'.json',JSON.stringify(sol));console.log(first,set.length,'certified boards')
