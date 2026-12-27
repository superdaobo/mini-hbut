// Exhaustive CLEARABILITY probe, separate from actual browser-input stats. No scores submitted.
import {start,move,legal} from '../src/game/pantry.js'
import {choose} from './player.mjs'
import {KINDS} from '../src/game/recipes.js'
import {writeFile,mkdir} from 'node:fs/promises'
import {makeRandom,evidencePath} from '../../../../../tools/playtest/player-bot.mjs'
import path from 'node:path'
const round=process.argv[2],first=Number(process.argv[3]||0),end=Math.min(24,first+6),rows=[]
for(let level=first;level<end;level++){let passed=0,sc=0;for(let i=0;i<50;i++){let s=start(11791+83*i,level),rand=makeRandom(12+i)
 for(let n=0;s.status==='playing'&&n<40;n++){const o={boxes:s.board,text:Object.entries(s.recipe.targets).map(([k,v])=>KINDS[k]+' '+Math.min(s.collected[k],v)+'/'+v).join(' · ')}
 const m=choose(o,'expert',rand);if(!m)throw Error('no legal moves');move(s,...m);if(s.orderMade)break}
 passed+=+s.orderMade;sc+=s.score}rows.push({level,passed,total:50,scoreMean:sc/50})}
const dir=evidencePath('hbut_match3');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,round+'-levels-'+first+'.json'),JSON.stringify(rows,null,2));console.log(round,rows.map(x=>x.passed).join('/'))
