import {createInitialState,placeStone} from './gomoku.js'
import {N,coord,activeThreats} from './brain.js'
export const W=480,H=480,PAD=30,GAP=30
export const center=i=>({x:PAD+(i%N)*GAP,y:PAD+Math.floor(i/N)*GAP})
export function pick(x,y,snap=.52){const c=Math.round((x-PAD)/GAP),r=Math.round((y-PAD)/GAP)
 if(!Number.isInteger(c)||!Number.isInteger(r)||c<0||c>=N||r<0||r>=N)return -1
 const o=center(r*N+c);return Math.hypot(x-o.x,y-o.y)<=GAP*snap?r*N+c:-1}
export function newTable(mode='ai',level='easy',clock=150){return {game:createInitialState(),mode,level,phase:'intro',clock:{black:clock,white:clock},allTime:0,
  threats:[],peak:0,hint:-1,last:-1,cursor:112,outcome:'',cause:'',pulse:0,undoCount:0,hints:0,mistaps:0,consent:false}}
export function start(s){if(s.phase!=='intro')return false;s.phase='playing';return true}
export function play(s,i){if(s.phase!=='playing'||!Number.isInteger(i)||i<0||i>=N*N)return false
 const g=placeStone(s.game,Math.floor(i/N),i%N);if(g.lastError){s.mistaps++;return false}
 s.game=g;s.last=s.cursor=i;s.pulse=1;s.hint=-1;s.consent=false
 s.threats=activeThreats(g.board);s.peak=Math.max(s.peak,s.threats[0]?.n||1)
 if(g.status!=='playing'){s.phase='result';s.cause=g.status==='draw'?'draw':'five';s.outcome=g.winner||'draw'}return true}
export function advance(s,dt,pulseMs){if(s.phase!=='playing')return false
 const who=s.game.currentPlayer;s.clock[who]=Math.max(0,s.clock[who]-dt);s.allTime+=dt;s.pulse=Math.max(0,s.pulse-dt*1000/pulseMs)
 if(s.clock[who]===0){s.phase='result';s.cause='timeout';s.outcome=who==='black'?'white':'black';return true}return false}
export function undo(s){if(s.phase!=='playing'||!s.game.moves.length)return false
 if(s.mode==='friend'&&!s.consent){s.consent=true;return 'confirm'}
 let moves=s.game.moves.slice();if(s.mode==='ai'&&moves.at(-1)?.player==='white')moves.pop();moves.pop()
 const prior=s.game;s.game=createInitialState();for(const m of moves)s.game=placeStone(s.game,m.row,m.col)
 s.last=s.game.lastMove?s.game.lastMove.row*N+s.game.lastMove.col:-1;s.cursor=s.last<0?112:s.last
 s.hint=-1;s.threats=activeThreats(s.game.board);s.consent=false;s.undoCount++;s.pulse=0;return prior.moves.length!==s.game.moves.length}
export function hintLabel(i){return i<0?'请点一个交叉点':('建议 '+coord(i)+'，是否采用由你决定')}
