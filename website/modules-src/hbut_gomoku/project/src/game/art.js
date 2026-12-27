import {W,PAD,GAP,center} from './table.js'
import {N} from './brain.js'
const pat=(ctx,from,to,len)=>{const g=ctx.createLinearGradient(0,0,len,len);g.addColorStop(0,from);g.addColorStop(1,to);return g}
const rounded=(c,x,y,w,h,r,fill)=>{c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=fill;c.fill()}
export function boardRenderer(canvas,light=false,reduced=false){
 const c=canvas.getContext('2d'),base=document.createElement('canvas');base.width=base.height=W*2;const b=base.getContext('2d');b.scale(2,2)
 const rim=light?'#a97646':'#4f655c',paper=light?'#f2d9a3':'#c4af84',edge=light?'#d1a770':'#988765'
 rounded(b,1,1,478,478,19,pat(b,light?'#f7e8c8':'#54696c',light?'#8a633e':'#263e4c',W))
 rounded(b,7,7,466,466,15,pat(b,paper,edge,W));b.strokeStyle=rim;b.lineWidth=1.1;b.stroke()
 b.save();b.beginPath();b.roundRect(9,9,462,462,12);b.clip()
 for(let k=0;k<52;k++){b.strokeStyle=(k%4===0?'rgba(88,62,36,.095)':'rgba(255,244,203,.12)');b.lineWidth=k%3===0?1.4:.6
   let y=7+k*9.7;b.beginPath();b.moveTo(0,y);b.bezierCurveTo(114,y-18*Math.sin(k*.25),300,y+14*Math.cos(k*.16),480,y+4);b.stroke()}
 b.restore();b.fillStyle='#594e40';b.strokeStyle='#625748';b.lineWidth=.95
 for(let i=0;i<N;i++){const p=PAD+i*GAP;b.beginPath();b.moveTo(PAD,p);b.lineTo(450,p);b.moveTo(p,PAD);b.lineTo(p,450);b.stroke()}
 for(const r of [3,7,11])for(const k of [3,7,11])if(r===7&&k!==7||k===7&&r!==7)continue;else{b.beginPath();b.arc(PAD+k*GAP,PAD+r*GAP,3.4,0,7);b.fill()}
 b.font='600 7px system-ui';b.textAlign='center';b.textBaseline='middle'
 for(let i=0;i<N;i++){b.fillText('ABCDEFGHJKLMNOP'[i],PAD+i*GAP,17);b.fillText(String(15-i),15,PAD+i*GAP)}
 const stone=(x,y,black,opacity=1)=>{
  c.save();c.globalAlpha=opacity;c.beginPath();c.ellipse(x+1.4,y+2.6,12.4,11,0,0,7);c.fillStyle='rgba(40,28,24,.3)';c.fill()
  const g=c.createRadialGradient(x-4,y-6,1,x+1,y+1,15);(black?['#6e858a','#27434c','#12232e','#081722']:['#fffaf0','#eee5d6','#c6bcae','#8f8c8c']).forEach((v,i)=>g.addColorStop([0,.38,.80,1][i],v));c.beginPath();c.arc(x,y,12,0,7);c.fillStyle=g;c.fill()
  c.beginPath();c.arc(x-1,y-1,9,3.48,4.75);c.strokeStyle=black?'#719295':'#fffcf3';c.lineWidth=.85;c.stroke();c.restore()
 }
 const ring=(i,col,r=13)=>{if(i<0)return;const p=center(i);c.beginPath();c.arc(p.x,p.y,r,0,7);c.strokeStyle=col;c.lineWidth=2.25;c.stroke()}
 return (s,preview=-1,keyboard=false)=>{
  const a=canvas.width/W;c.setTransform(a,0,0,canvas.height/W,0,0);c.clearRect(0,0,W,W);c.drawImage(base,0,0,W,W)
  if(s.phase==='intro'){for(const [i,black] of [[144,1],[159,0],[129,1],[131,0],[146,1],[161,1],[145,0],[127,0],[98,1]]){const p=center(i);stone(p.x,p.y,black)}return}
  for(const m of s.game.moves){const p=center(m.row*N+m.col);stone(p.x,p.y,m.player==='black')}
  for(const l of s.threats){const u=center(l.from),v=center(l.to);c.strokeStyle=l.n>=5?'#f3bc51':l.player===1?'#206e70':'#a46c2f';c.lineWidth=l.n>=5?4:2;c.lineCap='round';c.setLineDash(l.n>=5?[]:[4,5]);c.beginPath();c.moveTo(u.x,u.y);c.lineTo(v.x,v.y);c.stroke();c.setLineDash([]);if(l.n===4){const dc=Math.sign(l.to%N-l.from%N),dr=Math.sign(Math.floor(l.to/N)-Math.floor(l.from/N));for(const [end,sign] of [[l.from,-1],[l.to,1]]){const x=end%N+sign*dc,y=Math.floor(end/N)+sign*dr;if(x>=0&&x<N&&y>=0&&y<N&&!s.game.board[y][x])ring(y*N+x,'#3a766a',6.5)}}}
  if(s.last>=0){const p=center(s.last);c.beginPath();c.arc(p.x,p.y,2.8,0,7);c.fillStyle=s.game.lastMove.player==='white'?'#44877f':'#ecc36b';c.fill();ring(s.last,s.game.lastMove.player==='white'?'#3f766e':'#d7ad6f',8.3)
   if(s.pulse>0&&!reduced){c.globalAlpha=s.pulse*.75;ring(s.last,'#68ebcb',12+(1-s.pulse)*19);c.globalAlpha=1}}
  if(s.hint>=0){ring(s.hint,'#1d665e',12.5);ring(s.hint,'#f9e4a5',15.4)}
  if(keyboard&&s.phase==='playing')ring(s.cursor,'#377584',13)
  if(preview>=0&&!s.game.board[Math.floor(preview/N)][preview%N]){const p=center(preview);stone(p.x,p.y,s.game.currentPlayer==='black',.52);const lx=p.x>240?20:386,ly=p.y<125?384:20;rounded(c,lx,ly,76,76,10,'#173c48ef');c.strokeStyle='#aacbbb';c.lineWidth=1;for(let z=0;z<3;z++){const k=14+24*z;c.beginPath();c.moveTo(lx+10,ly+k);c.lineTo(lx+66,ly+k);c.moveTo(lx+k,ly+10);c.lineTo(lx+k,ly+66);c.stroke()}for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const v=s.game.board[Math.floor(preview/N)+dy]?.[preview%N+dx];if(v)stone(lx+38+dx*24,ly+38+dy*24,v==='black')}c.strokeStyle='#efca85';c.lineWidth=2;c.beginPath();c.arc(lx+38,ly+38,9,0,7);c.stroke()}
 }
}
