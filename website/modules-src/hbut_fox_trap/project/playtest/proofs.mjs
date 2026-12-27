// Only QA replay uses authored solution certificates. The independent cohort never imports this file.
import {readFileSync} from 'node:fs'
import {puzzle} from '../src/game/puzzles.js'
import {fromLayout,place,warned} from '../src/game/hunt.js'
export const proofs=[0,5,10,15].flatMap(n=>JSON.parse(readFileSync(new URL('../tests/witness/chapter-'+n+'.json',import.meta.url),'utf8')))
export function certificate(seed,stage){const s=puzzle(seed,stage);return proofs[s.stage*4+s.variant]}
export function dramatic(){for(let seed=743;seed<5743;seed++){const stage=8,board=puzzle(seed,stage),g=fromLayout(board.layout,stage),path=certificate(seed,stage);let smoke=false
 for(const a of path){const before=warned(g);place(g,a);smoke||=before&&g.wasSmoke}if(smoke&&path.length>=4)return {seed,stage,path}}
 throw Error('No visible smoke fixture')}
export async function tap(p,loc,isTouch=true){const b=await loc.boundingBox();if(!b)throw Error('Missing input');const x=b.x+b.width/2,y=b.y+b.height/2;if(isTouch)await p.touchscreen.tap(x,y);else await p.mouse.click(x,y)}
export const st=p=>p.evaluate(()=>window.__PLAYGROUND_DEBUG__.getState())
export async function replay(p,plan){for(const cell of plan){await tap(p,p.locator('.hex[data-id="'+cell+'"]'));await p.evaluate(()=>window.__PLAYGROUND_DEBUG__.step(1800))}}
