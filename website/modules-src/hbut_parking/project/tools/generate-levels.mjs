import {readFile,writeFile} from 'node:fs/promises'
import {specOf,poseOf,solve} from '../src/arcade/solver.js'
const path=new URL('../src/game/levels.json',import.meta.url)
const original=JSON.parse(await readFile(path)).slice(0,6)
// Existing six physical lots are kept if legal & solvable. Bad layouts cannot become campaign levels.
const levels=[],seen=new Set();const names=['桂香小站','图书归还道','茶灯停车坪','晚自习东巷','芦苇栈道','琥珀车库','青瓷坡道','茶亭外环','南湖货站','东院树影','桂园拐弯','晚霞慢线','春和岔口','陶坊车阵','纸灯斜坡','湖畔车廊','西门让道','茶花旧站','枫影过桥','南湖终站','青苔坡道','秋水斜巷','实验楼前','晚灯车阵']
const check=(l,lo,hi)=>{const pattern=l.vehicles.map(v=>[v.orientation,v.length,v.row,v.col].join('')).sort().join('|');if(seen.has(pattern))return false
 const r=solve(specOf(l),poseOf(l),14000);if(!r.ok||r.moves.length<lo||r.moves.length>hi)return false
 l.optimal=r.moves.length;levels.push(l);seen.add(pattern);return true}
for(const l of original)check(l,1,24)
let seed=6824426
const rng=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296},int=n=>Math.floor(rng()*n)
let tries=0;while(levels.length<24&&tries++<14000){
 const index=levels.length,l={id:'tea-lot-'+(index+1),name:names[index],width:6,height:6,exit:{row:2,col:5},vehicles:[]}
 const occupied=new Set()
 function put(axis,n,r,c){const cells=[];for(let j=0;j<n;j++){const cell=(r+(axis==='v'?j:0))*6+c+(axis==='h'?j:0);if(occupied.has(cell))return false;cells.push(cell)}
  for(const k of cells)occupied.add(k);const i=l.vehicles.length;l.vehicles.push({id:i?String.fromCharCode(96+i):'bus',label:i?String.fromCharCode(64+i):'校车',row:r,col:c,length:n,orientation:axis,...(!i?{target:true}:{})});return true}
 put('h',2,2,int(2));const desired=7+Math.floor(index/6)+int(2)
 for(let t=0;t<100&&l.vehicles.length<desired;t++){const ax=rng()<.5?'h':'v',n=rng()<.28?3:2,r=int(ax==='v'?7-n:6),c=int(ax==='h'?7-n:6);if(ax==='h'&&r===2)continue;put(ax,n,r,c)}
 const min=index<6?2:index<12?3:index<18?4:6;check(l,min,14)
}
if(levels.length!==24)throw Error('Missing curated slots: '+levels.length)
await writeFile(path,'[\n'+levels.map(l=>'  '+JSON.stringify(l)).join(',\n')+'\n]\n');console.log(levels.map(l=>l.name+':'+l.optimal).join(' / '),'tries',tries)
