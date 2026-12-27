import {shapes,W,H} from './game/arcade.js'
const palettes=[['#85bdb2','#4c8f8e','#386b74'],['#f2bf85','#bc7f65','#87586a'],['#9db7c9','#647c9b','#4c6384'],['#d5ad96','#a57580','#71586a']]
const poly=(c,points,fill,stroke)=>{c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=.8;c.stroke()}}
function facade(c,b,active,now,light){
 const {x,y,width:w,dx:d,dy:k}=b,h=15,colors=palettes[b.layer%palettes.length],shine=b.perfect?'#ffe1a3':'#b1d8ce'
 c.save()
 const drift=active?Math.sin(now*.0018)*Math.min(2.3,.3+b.layer*.09):0
 c.translate(x+w/2,y);c.rotate(drift*Math.PI/180);c.translate(-x-w/2,-y)
 poly(c,[[x,y],[x+d,y-k],[x+w+d,y-k],[x+w,y]],colors[0],active?'#fff4c9':'#b7c7bb')
 poly(c,[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],colors[1],colors[2])
 poly(c,[[x+w,y],[x+w+d,y-k],[x+w+d,y+h-k],[x+w,y+h]],colors[2],colors[2])
 c.fillStyle=shine;c.fillRect(x+1,y+1,Math.max(0,w-2),1.6)
 const n=Math.floor((w-3)/10)
 for(let i=0;i<n;i++){const xx=x+4+i*10;c.fillStyle='#34485b';c.fillRect(xx,y+5,5,6);c.fillStyle=(i+b.layer)%4===0?'#ffdc90':'#bdd1bf';c.fillRect(xx+.75,y+5.6,3.5,3.8);c.fillStyle=colors[2];c.fillRect(xx+2.2,y+5.6,.65,4.7)}
 if(b.layer%3===0&&w>30){c.strokeStyle=shine;c.beginPath();c.moveTo(x+3,y+13);c.lineTo(x+w-3,y+13);c.stroke()}
 if(active){c.setLineDash([2,3]);c.strokeStyle=light?'#654e43':'#fbe3b2';c.beginPath();c.moveTo(x+w*.3,y-k);c.lineTo(x+w*.5,y-21);c.lineTo(x+w*.7,y-k);c.stroke();c.setLineDash([]);c.fillStyle='#f2c17a';c.fillRect(x+w*.5-2,y-25,4,5)}
 c.restore()
}
export function render(c,s,t,m,fx,light=false){
 const {width:pw,height:ph}=c.canvas;if(!pw||!ph)return
 c.setTransform(pw/W,0,0,ph/H,0,0);c.clearRect(0,0,W,H)
 const {blocks,base,moving}=shapes(s),now=s.elapsedMs,ink=light?'#55473e':'#f2dfbe'
 // Suspended gantry: delicate reference lines show the landing corridor rather than a hidden hit area.
 c.strokeStyle=light?'#8b715c66':'#e2ba855e';c.lineWidth=1;c.setLineDash([1.5,4]);c.beginPath();c.moveTo(START_R,58);c.lineTo(340,58);c.stroke();c.setLineDash([])
 if(s.layers>=5&&s.phase!=='result'){
  const strength=Math.min(1,Math.abs(s.wind)/Math.max(1,t.wind)),dir=s.wind<0?-1:1,x=310,y=67
  c.strokeStyle=light?'#635c50':'#dcc6a1';c.lineWidth=1.1;c.beginPath();c.moveTo(x,y-7);c.lineTo(x,y+11);c.stroke()
  const length=6+strength*12;poly(c,[[x,y-6],[x+dir*length*.52,y-5+Math.sin(now*.008)*strength*2],[x+dir*length,y-3+strength*2],[x,y+1]],'#e4ae71')
 }
 if(moving&&s.phase!=='result'){
  c.strokeStyle=light?'#315f57a1':'#a1e9dc9c';c.setLineDash([3,4]);c.beginPath();for(const x of [base.x,base.x+base.width]){c.moveTo(x,base.y-63);c.lineTo(x,base.y-1)}c.stroke();c.setLineDash([])
 }
 for(const b of blocks)facade(c,b,false,now,light)
 if(moving&&s.phase!=='result'){
  if(s.slow>0&&!m.reducedMotion){c.save();const sign=moving.v,opacity=Math.min(1,s.slow/t.slowMs)
   for(let i=3;i>=1;i--){c.globalAlpha=opacity*(4-i)*.065;c.strokeStyle='#ffdf95';c.lineWidth=1.1;const x=moving.x-sign*i*2.4;c.beginPath();c.moveTo(x,moving.y);c.lineTo(x+moving.width,moving.y);c.lineTo(x+moving.width+moving.dx,moving.y-moving.dy);c.stroke()}c.restore()}
  facade(c,moving,true,now,light)
 }
 if(fx.t>0){const p=1-fx.t/fx.life;c.save();c.globalAlpha=1-p
   for(let i=0;i<11;i++){const a=i*Math.PI/6-.2,dist=8+p*(21+i%3*7);c.fillStyle=i%2?'#a8f3d7':'#ffdb96';c.beginPath();c.arc(fx.x+Math.cos(a)*dist,fx.y-Math.abs(Math.sin(a))*dist+p*p*6,2.5*(1-p)+.4,0,Math.PI*2);c.fill()}
   c.font='bold 12px system-ui';c.textAlign='center';c.fillStyle=ink;c.fillText(fx.text,fx.x,fx.y-21-p*14);c.restore()}
}
const START_R=18
