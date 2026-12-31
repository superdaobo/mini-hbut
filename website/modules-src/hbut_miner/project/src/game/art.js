import {W,H,AX,AY,tip} from './dive.js'
const poly=(c,pts,col)=>{c.fillStyle=col;c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fill()}
const blob=(c,x,y,rx,ry,col)=>{c.fillStyle=col;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()}
const line=(c,pts,col,w=1)=>{c.strokeStyle=col;c.lineWidth=w;c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke()}
const P={dark:{top:'#203c53',mid:'#214857',deep:'#15263d',near:'#243449',far:'#385465',rock:'#778b95',warm:'#f3c274',wax:'#f7e4bb',jade:'#8bd0b7',ink:'#d0dfd4'},light:{top:'#ece6ce',mid:'#bdd7cc',deep:'#719e9b',near:'#587578',far:'#8da69b',rock:'#94a79e',warm:'#c38140',wax:'#fff0cc',jade:'#4d8b77',ink:'#365a59'}}
function backdrop(c,p){
  const gr=c.createLinearGradient(0,0,0,H);gr.addColorStop(0,p.top);gr.addColorStop(.45,p.mid);gr.addColorStop(1,p.deep);c.fillStyle=gr;c.fillRect(0,0,W,H)
  for(const [x,k] of [[71,1],[154,.6],[284,.8]]){const g=c.createLinearGradient(x,48,x,H);g.addColorStop(0,p.jade+'30');g.addColorStop(1,p.jade+'00');poly(c,[[x-8,0],[x+10,0],[x+100*k,H],[x-65*k,H]],g)}
  for(let i=0;i<41;i++){const x=(i*71+21)%W,y=(i*i*31+60)%H;blob(c,x,y,i%3===0?1.45:.7,i%3===0?1.45:.7,p.wax+'6f')}
  poly(c,[[0,93],[10,108],[18,174],[10,221],[28,260],[18,306],[44,358],[30,420],[67,440],[0,440]],p.far)
  poly(c,[[W,98],[350,127],[342,156],[348,193],[335,222],[343,272],[319,299],[331,347],[300,405],[285,440],[W,440]],p.far)
  for(let i=0;i<7;i++){const x=i*67-16,y=420+(i%2)*10;poly(c,[[x-20,H],[x,y-13],[x+16,y-27],[x+34,y-13],[x+42,H]],p.near);line(c,[[x+1,y-12],[x+15,y-24],[x+29,y-14]],p.rock+'66')}
  for(const x of [10,345]){c.strokeStyle=p.jade+'90';c.lineWidth=1.4;for(let j=0;j<5;j++){const a=x+(j-2)*5;c.beginPath();c.moveTo(a,H-9);c.bezierCurveTo(a-8,H-21,a+10,H-32,a+(j-2)*5,H-(30+j*7));c.stroke()}}
  // Brass gantry and a fox-shaped deep-water survey lantern.
  const g=c.createLinearGradient(0,0,0,43);g.addColorStop(0,p.near);g.addColorStop(1,p.far);c.fillStyle=g;c.fillRect(0,0,W,13)
  line(c,[[13,10],[AX-25,37],[AX+26,37],[W-14,10]],p.warm,3);line(c,[[41,10],[AX-18,29],[AX+20,29],[W-48,10]],p.rock,1)
  c.fillStyle=p.near;c.fillRect(AX-16,2,32,36);blob(c,AX,23,18,16,p.warm)
  poly(c,[[AX-11,21],[AX-13,12],[AX-5,16],[AX+5,16],[AX+12,11],[AX+10,22],[AX,29]],'#bd7751')
  poly(c,[[AX-10,21],[AX-5,22],[AX,27],[AX+5,22],[AX+10,21],[AX+4,28],[AX,30],[AX-5,27]],p.wax)
  blob(c,AX-5,21,1.3,1.2,p.near);blob(c,AX+5,21,1.3,1.2,p.near);blob(c,AX,26,1.5,1,p.near)
  blob(c,AX,AY,10,10,p.near);blob(c,AX,AY,6,6,p.warm);blob(c,AX,AY,2.5,2.5,p.near)
}
const tones={jade:['#c3f6db','#70bcab','#357d80'],amber:['#ffdea2','#e5a961','#9e663d'],lilac:['#e8daf8','#b09ac9','#736aab']}
function object(c,o,x,y,p){
 const r=o.r;c.save();c.translate(x,y);c.rotate(Math.sin(o.id.length*2)*.07)
 if(o.type==='gem'){
   const [a,b,d]=tones[o.hue];poly(c,[[0,-r],[r*.83,-r*.42],[r,.22*r],[0,r],[-r,.22*r],[-r*.83,-r*.42]],b)
   poly(c,[[0,-r],[r*.83,-r*.42],[r,.22*r],[r*.20,.04*r]],a);poly(c,[[-r*.83,-r*.42],[0,-r],[r*.2,0],[-r*.32,r*.15]],a+'cc')
   poly(c,[[r,.22*r],[0,r],[r*.2,0]],d);if(o.hue==='lilac'){poly(c,[[-r*.7,.4*r],[-r*.9,-r*.03],[-r*.52,-r*.35],[-r*.21,.1*r]],a)}if(o.hue==='jade'){line(c,[[0,-r*.66],[-r*.22,-r*.24],[0,-r*.08]],d,1)}line(c,[[-r*.7,-r*.35],[-r*.27,-r*.60]],'#fff8dc',1.2)
 }else if(o.type==='stone'){
   poly(c,[[-r,.1*r],[-.7*r,-.7*r],[.2*r,-r],[.85*r,-.5*r],[r,.4*r],[.4*r,.9*r],[-.6*r,.75*r]],p.rock)
   poly(c,[[-r,.1*r],[-.15*r,-.16*r],[.9*r,.4*r],[.4*r,.9*r],[-.6*r,.75*r]],p.far)
   line(c,[[-.65*r,-.33*r],[-.08*r,-.52*r],[.08*r,-.18*r],[.44*r,-.23*r]],p.near,1.5)
 }else{
   poly(c,[[-r,-.58*r],[0,-r],[r,-.53*r],[r,.6*r],[0,r],[-r,.56*r]],'#a56c4f')
   poly(c,[[-r,-.58*r],[0,-r],[r,-.53*r],[0,-.12*r]],p.wax);poly(c,[[0,-.12*r],[r,-.53*r],[r,.6*r],[0,r]],'#815343')
   line(c,[[-.58*r,-.76*r],[.42*r,-.34*r],[.42*r,.78*r]],p.warm,2.3);line(c,[[.48*r,-.8*r],[-.47*r,-.33*r],[-.47*r,.75*r]],p.jade,2.1)
 }c.restore()
}
export function renderer(canvas,light,reduced){
 const c=canvas.getContext('2d'),p=light?P.light:P.dark,base=document.createElement('canvas');base.width=W*2;base.height=H*2
 const bc=base.getContext('2d');bc.scale(2,2);backdrop(bc,p)
 return s=>{
   c.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);c.drawImage(base,0,0,W,H)
   if(s.level>1){const colors=[p.jade,p.warm,'#b4a4d4','#c6dce3','#dca892','#f1ca86'];const tone=colors[Math.floor((s.level-1)/4)];c.fillStyle=tone+'13';c.fillRect(0,65,W,H-65)}
   if(s.phase==='intro'){for(const o of s.items)object(c,o,o.x,o.y,p);return}
   const h=s.hook,front=s.player
   for(const o of s.items)if(!o.taken&&o!==h.cargo)object(c,o,o.x,o.y,p)
   if(h.mode==='swing'){
     c.save();c.setLineDash([3,6]);const end=tip(h.a,s.level<=4?147:97);line(c,[[AX,AY],[end.x,end.y]],p.wax+'9a');c.restore()
   }
   line(c,[[AX,AY],[front.x,front.y]],p.near,3.2);line(c,[[AX,AY],[front.x,front.y]],p.warm,1.4)
   if(h.cargo)object(c,h.cargo,front.x,front.y,p)
   c.save();c.translate(front.x,front.y);c.rotate(-h.a);const open=h.cargo?6:10
   for(const sign of [-1,1]){c.strokeStyle=p.wax;c.lineWidth=2.5;c.beginPath();c.moveTo(sign*2,-4);c.quadraticCurveTo(sign*(open+3),2,sign*open,6);c.lineTo(sign*(open-3),8);c.stroke()}
   blob(c,0,-3,3,3,p.jade);c.restore()
   if(s.fx&&!reduced){const t=s.t-s.fx.at;if(t<.65){c.save();c.globalAlpha=1-t/.65
     if(s.fx.kind==='resonance')for(const id of s.fx.nearby||[]){const o=s.items.find(x=>x.id===id);if(o){line(c,[[s.fx.x,s.fx.y],[o.x,o.y]],p.jade+'aa',1.4)}}
     for(let i=0;i<9;i++){const a=i*2*Math.PI/9,r=7+30*t;blob(c,s.fx.x+Math.cos(a)*r,s.fx.y+Math.sin(a)*r,2.5,1.7,i%2?p.warm:p.jade)}c.restore()}}
   if(s.reveal&&s.t-s.reveal.at<1.5){const t=s.t-s.reveal.at;const text=t<.5&&!reduced?'拆封 · '+['◇','◈','✦'][Math.min(2,Math.floor(t*6))]:'宝匣 +'+s.reveal.value
     c.save();c.translate(275,34);c.fillStyle=p.near;c.fillRect(-53,-14,112,27);if(t<.5&&!reduced)c.scale(Math.max(.24,Math.abs(Math.cos(t*16))),1);c.fillStyle=p.wax;c.font='600 13px system-ui';c.fillText(text,-43,4);c.restore()}
 }
}
