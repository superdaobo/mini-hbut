import p0 from '../layouts/chapter-0.json' with {type:'json'}
import p5 from '../layouts/chapter-5.json' with {type:'json'}
import p10 from '../layouts/chapter-10.json' with {type:'json'}
import p15 from '../layouts/chapter-15.json' with {type:'json'}
import {mix} from './hex.js'
export const library=[...p0,...p5,...p10,...p15]
export function puzzle(seed,stage){const chapter=Math.max(0,Math.min(19,stage|0)),h=mix((seed>>>0)^Math.imul(101+chapter,65537)),variant=h%4
 return {layout:library[chapter*4+variant],code:(h>>>7)%12,stage:chapter,variant}}
