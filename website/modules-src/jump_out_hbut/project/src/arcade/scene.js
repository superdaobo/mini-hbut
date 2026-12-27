import {createAtlas} from './landmarks.js'
import {BUILDING_TYPES} from '../utils/constants.js'
const W=350,H=412
function ellipse(c,x,y,rx,ry,color){c.beginPath();c.ellipse(x,y,Math.max(.2,rx),Math.max(.2,ry),0,0,Math.PI*2);c.fillStyle=color;c.fill()}
function line(c,x,y,xx,yy,color,w=1){c.beginPath();c.moveTo(x,y);c.lineTo(xx,yy);c.strokeStyle=color;c.lineWidth=w;c.stroke()}
const lerp=(a,b,t)=>a+(b-a)*t
export function makeScene(stage,course){
 const cv=document.createElement('canvas');cv.setAttribute('aria-label','果冻小狐在真实校园立体建筑之间跳跃');cv.style.cssText='width:100%;height:100%;display:block;touch-action:none'
 stage.element.append(cv);const ctx=cv.getContext('2d'),light=document.documentElement.dataset.pgTheme==='light',atlas=createAtlas(light),particles=[]
 let hero={x:66,y:241},goal={x:230,y:205},targetRadius=15,pixelRatio=1,fxTime=0,frames=0
 const sky=light?['#d9e8dc','#f7dcba','#8fb6b0']:['#1c2444','#735d77','#477982'],gold=light?'#885528':'#ffdc96'
 let warmPromise,disposed=false
 function warm(){return warmPromise??=new Promise(resolve=>{let i=0;const next=()=>{if(disposed||i>=BUILDING_TYPES.length){resolve();return}atlas.get(BUILDING_TYPES[i++]);requestAnimationFrame(next)};requestAnimationFrame(next)})}
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
 const resize=stage.onResize(m=>{pixelRatio=Math.min(2,m.dpr||1);cv.width=Math.max(1,Math.round(m.content.w*pixelRatio));cv.height=Math.max(1,Math.round(m.content.h*pixelRatio));draw()})
 function board(c,x,y,roof,small=1){
   const item=atlas.get(roof.type),k=.72*small
   ellipse(c,x+5,y+60*small,45*small,7*small,light?'#78978d66':'#1d354b99')
   c.drawImage(item.image,x-item.anchor[0]*k,y-item.anchor[1]*k,224*k,224*k)
 }
 function ring(c,x,y,r,feature){
   c.beginPath();c.ellipse(x,y,r,5.5,0,0,Math.PI*2);c.lineWidth=4;c.strokeStyle=feature==='spring'?'#7cdacb':gold;c.stroke()
   c.setLineDash([2,3]);c.beginPath();c.ellipse(x,y,r+6,9,0,0,Math.PI*2);c.lineWidth=1;c.stroke();c.setLineDash([])
   if(feature==='spring'){for(let i=0;i<2;i++){line(c,x-5,y-i*5-4,x,y-i*5-8,'#a6f1d7',2);line(c,x,y-i*5-8,x+5,y-i*5-4,'#a6f1d7',2)}}
   if(feature==='glide'){c.fillStyle='#ffe1ad';c.beginPath();c.moveTo(x-9,y-8);c.lineTo(x+10,y-13);c.lineTo(x+1,y-3);c.fill()}
 }
 function fox(c,x,y,power,air){
   const h=19*(1-power*.32+air*.18),w=12*(1+power*.24-air*.10)
   c.save();c.translate(x,y);ellipse(c,0,-h*.46,w,h*.62,'#ee9762')
   for(const sign of [-1,1]){c.fillStyle='#df764e';c.beginPath();c.moveTo(sign*w*.92,-h*.74);c.lineTo(sign*w*.93,-h*1.52);c.lineTo(sign*w*.27,-h*.94);c.fill()}
   ellipse(c,2,-h*.32,w*.73,h*.28,'#ffdfab');for(const sign of [-1,1])ellipse(c,sign*w*.46+1,-h*.68,1.5,2,'#372f3a')
   ellipse(c,2,-h*.4,1.2,1.1,'#372f3a');c.restore()
 }
 function draw(){
  const s=course.state;if(!s||!ctx||!cv.width||!cv.height)return
  frames++;fxTime=performance.now();ctx.setTransform(cv.width/W,0,0,cv.height/H,0,0)
  const g=ctx.createLinearGradient(0,0,0,H);sky.forEach((x,i)=>g.addColorStop([0,.57,1][i],x));ctx.fillStyle=g;ctx.fillRect(0,0,W,H)
  ellipse(ctx,266,73,21,21,light?'#ffdf95':'#e8ae85')
  for(let i=0;i<19;i++){const x=(i*39)%W,y=27+(i*47)%117;ellipse(ctx,x,y,(i%3+1)*.55,.8,light?'#fff5df':'#eed5b5aa')}
  for(let j=0;j<2;j++){ctx.fillStyle=j?(light?'#7caaa07a':'#344e6bad'):(light?'#8ca6a17a':'#59617a');ctx.beginPath();ctx.moveTo(0,208+j*8)
   for(let i=0;i<=12;i++){const x=i*32,f=172+j*17+Math.sin(i*1.8+j)*9;ctx.lineTo(x,f);ctx.lineTo(x+5,f-5);ctx.lineTo(x+9,f-5);ctx.lineTo(x+9,f+5)}
   ctx.lineTo(W,227);ctx.lineTo(0,227);ctx.fill()}
  for(let i=0;i<18;i++){const x=(i*47+11)%W,y=236+(i*31)%161;line(ctx,x,y,Math.min(W,x+8+i%11),y,light?'#ebebcf80':'#a0c2b653',1)}
  const fromY=249+s.from.rise,nextY=211+s.to.rise,sx=68,tx=s.targetX
  let air=s.motion==='air'?Math.min(1,s.flight):s.motion==='land'||s.phase==='result'&&s.reason!=='timeout'?1:0
  if(s.phase==='paused')air=s.flight||0
  const pan=s.motion==='land'?Math.min(1,s.landTime/course.tuning.landingMs):0,dx=(tx-sx)*pan
  const dy=(fromY-nextY)*pan,ex=sx-dx,ey=fromY,nextX=tx-dx,nextY2=nextY+dy
  board(ctx,ex,ey,s.from,.93);board(ctx,nextX,nextY2,s.to,1)
  ring(ctx,ex,ey,12,s.from.feature);ring(ctx,nextX,nextY2,targetRadius,s.to.feature)
  const offset=(s.error||0)*91,end=nextX+offset
  hero={x:lerp(ex,end,air),y:lerp(ey,nextY2,air)-Math.sin(Math.PI*air)*(s.from.feature==='spring'?course.tuning.springHeight:s.from.feature==='glide'?72:61)}
  goal={x:nextX,y:nextY2}
  if(s.motion==='charge'){ctx.setLineDash([3,5]);ctx.strokeStyle=light?'#795d41':'#ffdb97';ctx.beginPath();ctx.moveTo(ex,ey-4);const predicted=nextX+(s.charge-s.target)*91;ctx.quadraticCurveTo((ex+predicted)*.5,Math.min(ey,nextY2)-85,predicted,nextY2);ctx.stroke();ctx.setLineDash([])}
  if(air>0&&air<1){for(let i=3;i>0;i--)ellipse(ctx,hero.x-i*3,hero.y-7+i*.7,2.8-i*.4,2.1,light?'#fff4d980':'#ffdaa16b')}
  if(s.from.feature==='glide'&&air>0&&air<1){ctx.beginPath();ctx.moveTo(hero.x-19,hero.y-18);ctx.lineTo(hero.x+17,hero.y-27);ctx.lineTo(hero.x+3,hero.y-11);ctx.fillStyle='#f9deab';ctx.fill()}
  fox(ctx,hero.x,hero.y,s.motion==='charge'?s.charge:0,Math.sin(Math.PI*air))
  for(let i=particles.length-1;i>=0;i--){const p=particles[i],t=(fxTime-p.t)/540;if(t>=1){particles.splice(i,1);continue}ellipse(ctx,p.x+p.dx*t,p.y+p.dy*t+12*t*t,Math.max(.5,3*(1-t)),2*(1-t)+.4,p.color)}
  ctx.font='600 11px system-ui';ctx.textAlign='center';ctx.fillStyle=light?'#433f3b':'#f9ead0';ctx.fillText(atlas.get(s.to.type).label,nextX,Math.min(376,nextY2+83))
  ctx.textAlign='left';ctx.font='10px system-ui';ctx.fillStyle=light?'#3e665a':'#c2ded3';ctx.fillText('NANHU  /  南湖环线',12,H-13);const trackY=H-17;for(let i=0;i<6;i++){if(i<5)line(ctx,242+i*16,trackY,258+i*16,trackY,light?'#56796e':'#a9b7ae',1);ellipse(ctx,242+i*16,trackY,i<s.jumps?3.2:1.8,i<s.jumps?3.2:1.8,i<s.jumps?gold:light?'#799083':'#c6b8a7')}
 }
 function hit(id,p,xx,yy,w,h){const c=stage.getMetrics().content,x=c.x+(p.x+xx)*c.w/W,y=c.y+(p.y+yy)*c.h/H,sw=w*c.w/W,sh=h*c.h/H
  return {id,label:id,kind:'entity',x,y,w:sw,h:sh,inViewport:x>=-.5&&y>=-.5&&x+sw<=innerWidth+.5&&y+sh<=innerHeight+.5}}
 return {draw,warm,canvas:cv,getHitboxes:()=>[hit('player',hero,-21,-37,42,38),hit('landing-ring',goal,-20,-10,40,20)],
  burst(isPerfect){if(reduced)return;const t=performance.now();for(let i=0;i<(isPerfect?22:10);i++){const a=i*2.4;particles.push({t,x:goal.x,y:goal.y,dx:Math.cos(a)*(20+i%17),dy:-8-Math.abs(Math.sin(a))*27,color:i%2?'#ffdc98':'#8cd8bc'})}},
  info:()=>({landmarks:atlas.size(),renderer:atlas.backend(),frames,particles:particles.length}),destroy(){disposed=true;resize();atlas.destroy();cv.remove();particles.length=0}}
}
