import {H,W,PX} from './flight.js'
const C={dark:{sky:'#101c38',mid:'#344566',haze:'#78657c',water:'#23465a',moon:'#ffe0a5',stone:'#718699',shadow:'#294052',leaf:'#78aa99',gold:'#fbd796',ink:'#f3e7d2'},light:{sky:'#d2ded7',mid:'#f6e6c7',haze:'#e8b79c',water:'#accac0',moon:'#fff9dd',stone:'#87958b',shadow:'#586f6d',leaf:'#668d70',gold:'#a26735',ink:'#4a493e'}}
const poly=(c,pts,color)=>{c.fillStyle=color;c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fill()}
const ellipse=(c,x,y,rx,ry,color)=>{c.fillStyle=color;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()}
function landscape(c,p){
  const bg=c.createLinearGradient(0,0,0,H);bg.addColorStop(0,p.sky);bg.addColorStop(.53,p.mid);bg.addColorStop(.74,p.haze);bg.addColorStop(1,p.water);c.fillStyle=bg;c.fillRect(0,0,W,H)
  const glow=c.createRadialGradient(262,82,10,262,82,90);glow.addColorStop(0,p.moon+'65');glow.addColorStop(1,p.moon+'00');c.fillStyle=glow;c.fillRect(175,0,182,171)
  for(let i=0;i<43;i++){const x=(i*97+23)%360,y=(i*i*13+17)%188;ellipse(c,x,y,i%7===0?1.45:.72,i%7===0?1.45:.72,p.moon)}
  ellipse(c,262,82,31,31,p.moon);ellipse(c,252,71,5,3,p.gold+'30');ellipse(c,269,89,8,5,p.gold+'30')
  poly(c,[[0,246],[35,232],[62,241],[98,214],[128,234],[165,215],[207,233],[237,207],[271,226],[315,201],[360,222],[360,335],[0,335]],p.shadow+'83')
  const roof=(x,y,w,h)=>{c.fillStyle=p.shadow;c.fillRect(x,y,w,h);poly(c,[[x-3,y],[x+w*.5,y-9],[x+w+3,y]],p.stone);for(let j=0;j<w/8;j++)for(let k=0;k<2;k++){c.fillStyle=(j+k)%4?p.gold:p.leaf;c.fillRect(x+3+j*8,y+5+k*9,3.1,4.4)}}
  roof(8,274,45,35);roof(66,257,52,52);roof(115,268,32,41);roof(241,261,46,48);roof(294,272,54,37)
  c.fillStyle=p.shadow;c.fillRect(174,198,19,95);c.fillRect(165,244,37,60)
  poly(c,[[169,200],[183,172],[198,200]],p.stone);c.fillRect(182,166,2,11);ellipse(c,183.5,216,6,6,p.moon);c.strokeStyle=p.shadow;c.beginPath();c.moveTo(184,211);c.lineTo(184,216);c.lineTo(187,217);c.stroke()
  c.fillStyle=p.water;c.fillRect(0,306,W,124);c.strokeStyle=p.leaf+'90';c.lineWidth=1.5
  for(let i=0;i<36;i++){const x=(i*77)%370,y=310+(i*31)%116;c.beginPath();c.moveTo(x,y);c.lineTo(x+5+i%17,y);c.stroke()}
  for(let i=0;i<12;i++){c.fillStyle=p.moon+((i%3)?'3b':'70');c.fillRect(259-i*1.7,310+i*8,6+i*3,1.35)}
  c.strokeStyle=p.shadow;c.lineWidth=5;c.beginPath();c.moveTo(-10,318);c.quadraticCurveTo(71,259,156,317);c.stroke()
  c.lineWidth=2;c.beginPath();c.moveTo(-10,311);c.quadraticCurveTo(71,252,156,310);c.stroke()
  for(let i=0;i<7;i++){const x=i*21,y=307-24*Math.sin(Math.PI*x/150);c.fillStyle=p.shadow;c.fillRect(x,y,2,12)}
}
function obstruction(c,g,p){
  const left=g.x-g.w/2,top=g.y-g.gap,bot=g.y+g.gap,w=g.w
  if(g.x+w/2<0||left>W)return
  c.save();if(g.absorbed||g.broken)c.globalAlpha=.28
  if(g.type==='shelf'){
    for(const [y,h] of [[0,top],[bot,H-bot]]){
      c.fillStyle=p.shadow;c.fillRect(left,y,w,h)
      for(let yy=y+4;yy<y+h-5;yy+=22){const hh=Math.min(17,y+h-yy-2);for(let j=0;j<4;j++){c.fillStyle=[p.leaf,p.stone,p.gold,p.haze][j];c.fillRect(left+2+j*5.5,yy+(j%2)*2,4,Math.max(1,hh-(j%2)*2))}c.fillStyle=p.ink;c.fillRect(left,Math.min(y+h-2,yy+hh),w,1)}
    }
  }else if(g.type==='willow'){
    c.fillStyle=p.shadow;c.fillRect(left+8,0,w-16,top);c.fillRect(left+8,bot,w-16,H-bot)
    for(const [y,h] of [[0,top],[bot,H-bot]])for(let i=0;i<h;i+=11){const yy=y+i;c.strokeStyle=p.leaf;c.beginPath();c.moveTo(left+w/2,yy);c.quadraticCurveTo(left+1,yy+2,left,Math.min(y+h,yy+9));c.stroke();ellipse(c,left+5,Math.min(y+h-2,yy+6),4,1.8,p.leaf);ellipse(c,left+w-5,Math.min(y+h-2,yy+2),4,1.8,p.leaf)}
  }else{
    for(const [y,h] of [[0,top],[bot,H-bot]]){c.fillStyle=p.stone;c.fillRect(left,y,w,h);c.fillStyle=p.shadow;c.fillRect(left+3,y,w-6,h);for(let yy=y+4;yy<y+h;yy+=17){c.fillStyle=p.stone;c.fillRect(left+1,yy,w-2,1)}}if(bot+21<H){ellipse(c,g.x,bot+16,7,7,p.moon);c.strokeStyle=p.shadow;c.lineWidth=1.4;c.beginPath();c.moveTo(g.x,bot+11);c.lineTo(g.x,bot+16);c.lineTo(g.x+3,bot+17);c.stroke()}
  }
  for(const y of [top-3,bot]){c.fillStyle=g.fragile?p.gold:p.leaf;c.fillRect(left,y,w,3)}
  c.globalAlpha=1
  if(!g.ring){c.strokeStyle=g.shield?p.leaf:p.gold;c.lineWidth=2.5;c.setLineDash([8,3]);c.beginPath();c.ellipse(g.x,g.ringY,8,17,0,0,2*Math.PI);c.stroke();c.setLineDash([]);if(g.shield){ellipse(c,g.x,g.ringY,10,10,p.leaf+'66');ellipse(c,g.x-2,g.ringY-3,2,2,p.moon)}}
  c.restore()
}
export function makeScene(canvas,light,reduced){
  const c=canvas.getContext('2d'),p=light?C.light:C.dark,bg=document.createElement('canvas');bg.width=W*2;bg.height=H*2
  const bc=bg.getContext('2d');bc.scale(2,2);landscape(bc,p)
  let lastRings=-1,sparkAt=-1
  return (s,hero=false)=>{
    const sc=canvas.width/W;c.setTransform(sc,0,0,canvas.height/H,0,0);c.drawImage(bg,0,0,W,H)
    if(!hero&&s.gatesPassed<4){
      const next=s.gates.find(g=>!g.passed&&g.x>PX+24)
      if(next){c.save();c.strokeStyle=p.leaf+'82';c.setLineDash([3,6]);c.lineWidth=1.2;c.beginPath();c.moveTo(PX+20,s.player.y);
        c.bezierCurveTo(PX+65,s.player.y,next.x-65,next.ringY,next.x-10,next.ringY);c.stroke();c.restore()}
    }
    if(!hero)for(const g of s.gates)obstruction(c,g,p)
    const x=hero?147:PX,y=hero?161:s.player.y
    c.save();c.translate(x,y);c.rotate(hero?-.2:Math.max(-.34,Math.min(.38,s.player.vy/650)))
    const z=hero?2.9:1;c.scale(z,z)
    if(s.shield){ellipse(c,0,0,21,18,p.leaf+'38');c.strokeStyle=p.leaf;c.lineWidth=1.5;c.beginPath();c.ellipse(0,0,21,18,0,0,Math.PI*2);c.stroke()}
    c.strokeStyle=s.dashLeft>0?p.gold:p.leaf+'88';c.lineWidth=s.dashLeft>0?2.2:.9
    for(let i=0;i<3;i++){c.beginPath();c.moveTo(-13,-4+i*4);c.quadraticCurveTo(-26,-10+i*6,-33-i*6,-3+i*4+(!reduced?Math.sin(s.t*4+i)*1.7:0));c.stroke()}
    poly(c,[[-16,-9],[17,-2],[-8,0]],'#fff1d0');poly(c,[[-16,-9],[-8,0],[-8,8]],'#bd9b68')
    poly(c,[[-8,0],[17,-2],[-4,10]],'#f0c781');poly(c,[[-8,0],[17,-2],[-4,3]],'#648a89')
    c.restore()
    if(s.rings>lastRings&&lastRings>=0)sparkAt=s.t;lastRings=s.rings
    const age=s.t-sparkAt;if(!hero&&!reduced&&s.rings>0&&age>=0&&age<.48){c.save();c.globalAlpha=1-age/.48;for(let j=0;j<8;j++){const a=j*Math.PI/4,rr=13+age*45;ellipse(c,x+Math.cos(a)*rr,y+Math.sin(a)*rr,1.5,1.5,j%2?p.gold:p.leaf)}c.restore()}
    if(s.holding&&!hero){const v=Math.min(1,s.charge/.38);c.fillStyle=p.shadow;c.fillRect(x-12,y+18,24,3);c.fillStyle=p.gold;c.fillRect(x-12,y+18,24*v,3)}
  }
}
