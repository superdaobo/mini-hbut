import art from './art.svg?raw'
import {W,H,FLOOR,PX} from './world.js'
const NS='http://www.w3.org/2000/svg',use=(id,x,y,w,h)=>'<use href="#'+id+'" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"/>'
const stars=Array.from({length:28},(_,i)=>'<circle cx="'+((i*47+21)%W)+'" cy="'+(14+(i*29)%99)+'" r="'+(i%4===0?1.6:.85)+'"/>').join('')
const bg='<rect class="sky" width="540" height="270" fill="url(#sky)"/><g fill="#ffe0ad" opacity=".7">'+stars+'</g><circle cx="431" cy="65" r="35" fill="#f4b783" opacity=".18"/><circle cx="431" cy="65" r="26" fill="#f2c189"/><path d="M0 132 52 108l48 19 40-29 52 22 65-34 44 37 42-18 37 13 59-33 63 33 38-13v70H0z" fill="#706785"/><path d="M0 162c82-30 108-49 178-18s113-48 190-26 98 4 172-20v85H0z" fill="#6b7984"/>'
const skyline=Array.from({length:3},(_,i)=>'<g transform="translate('+i*220+' 0)">'+use('tower',8,100,68,80)+'<path d="m65 172 3-37 28-8 27 9 3 36zm66 0v-51l37-11 38 12v50z" fill="#667686"/><path d="m70 135 27-7 25 8m10-14 36-12 34 12" fill="none" stroke="#c7b6a4"/><path d="M77 145h34m-35 8h35m32-20h46m-46 9h46m-46 10h46" stroke="#aebbba" stroke-width="2" stroke-dasharray="4 6"/></g>').join('')
const verge=Array.from({length:5},(_,i)=>'<g transform="translate('+i*150+' 0)">'+use('pines',1,158,115,67)+'<path d="M128 223v-53q-2-11-12-8" fill="none" stroke="#405b63" stroke-width="3"/><path d="m110 165 5-7 7 6z" fill="#ffdda1"/></g>').join('')
const lake='<path d="M0 176q75-16 151 0t164-2 225-8v57H0z" fill="#72999b"/><path d="M0 190h82m20 8h92m101-12h105m34 6h87M23 207h111m77-8h74m46 7h107" stroke="#c0c4a6" opacity=".58"/>'
export function mountScene(el){el.innerHTML='<svg class="run-art" role="img" aria-label="校园暮色跑道：前方有栏杆、共享单车和低伞棚" viewBox="0 0 540 340" xmlns="'+NS+'">'+art.slice(art.indexOf('<defs>'),art.lastIndexOf('</svg>'))+bg+'<g id="skyline">'+skyline+'</g>'+lake+'<g id="verge">'+verge+'</g><rect y="225" width="540" height="30" fill="#b7a483"/><path d="m0 236 540-1m-540 12 540-5" stroke="#d4bfa1"/><path d="M0 253h540v87H0z" fill="url(#road)"/><path d="M0 254h540m-540 5h540" stroke="#efd1a0" stroke-width="2"/><path d="M0 285h540" stroke="#c7b1ab" stroke-width="2" stroke-dasharray="28 22"/><path d="M0 322h540" stroke="#7a8794" stroke-width="1"/><g class="chase" fill="#c68091" opacity="0"><path d="M0 170 52 215 0 208zm2 32 42 23-44 4z"/><circle cx="8" cy="183" r="6" fill="#ffcf8d"/></g><g id="items"></g><ellipse id="shadow" cx="'+PX+'" cy="'+(FLOOR+1)+'" rx="20" ry="3.5" fill="#273241" opacity=".5"/><g id="avatar"><path class="dash-lines" d="M-49-34h14m-23 8h21m-12 8h12" fill="none" stroke="#ffde9a" stroke-width="3" stroke-linecap="round"/><ellipse class="aura" cx="0" cy="-22" rx="28" ry="29"/>'+use('fox',-24,-51,51,52)+'</g><g fill="#c6d6d4" font-family="system-ui,sans-serif" font-size="8" letter-spacing="2"><text x="14" y="309">NANHU  /  CAMPUS LINE</text><text x="443" y="309">FOX  •  12</text></g></svg>'
 const svg=el.firstElementChild,parts=Object.fromEntries(['skyline','verge','items','avatar','shadow'].map(k=>[k,svg.querySelector('#'+k)]));const cache=new Map(),chase=svg.querySelector('.chase');let wasNight,wasShield,wasMagnet
 function draw(s){
  const tr=s.travel;parts.skyline.setAttribute('transform','translate('+(-(tr*.13%220)).toFixed(1)+' 0)');parts.verge.setAttribute('transform','translate('+(-(tr*.25%150)).toFixed(1)+' 0)')
  const crouch=s.slide>0&&s.player.y<8,bob=s.phase==='playing'&&!crouch&&s.player.y<1?Math.abs(Math.sin(s.time*.014))*2:0
  parts.avatar.setAttribute('transform','translate('+PX+' '+(FLOOR-s.player.y-bob).toFixed(1)+') scale('+(crouch?'1.15 .55':'1 1')+')')
  if(wasShield!==s.shield){wasShield=s.shield;parts.avatar.dataset.shield=String(wasShield)}if(wasMagnet!==(s.magnet>0)){wasMagnet=s.magnet>0;parts.avatar.dataset.magnet=String(wasMagnet)}parts.shadow.setAttribute('rx',String(Math.max(7,20-s.player.y*.065)))
  if(wasNight!==s.night){wasNight=s.night;chase.setAttribute('opacity',wasNight?'.55':'0')}
  const seen=new Set()
  for(const o of s.objects){if(o.x<0||o.x+o.w>W)continue;seen.add(o.id);let n=cache.get(o.id)
   if(!n){n=document.createElementNS(NS,'use');parts.items.append(n);cache.set(o.id,n);n.setAttribute('href','#'+o.kind);n.setAttribute('y',FLOOR-o.y-o.h);n.setAttribute('width',o.w);n.setAttribute('height',o.h);n.dataset.kind=o.kind;n.dataset.entity=o.id}n.setAttribute('x',o.x.toFixed(2));if(n.dataset.passed!==String(o.passed))n.dataset.passed=String(o.passed)}
  for(const [id,n] of cache)if(!seen.has(id)){n.remove();cache.delete(id)}
 }
 return {draw,svg}
}
