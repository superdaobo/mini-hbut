export function createHUD(root,{gameName,showTitle=false}={}) {
  if(!root?.ownerDocument)throw new TypeError('Expected a HUD root')
  const doc=root.ownerDocument,win=doc.defaultView,q=new URLSearchParams(win.location.search)
  const make=(tag,attr,text)=>{const e=doc.createElement(tag);if(attr)e.setAttribute('data-pg-'+attr,'');if(text!==undefined)e.textContent=text;return e}
  const hud=make('header','hud'),labels=make('div','labels')
  if(showTitle){const title=make('strong','title',gameName||'游乐场');title.dataset.pgField='title';labels.append(title)}
  const level=make('span'),score=make('output'),hint=make('span')
  level.dataset.pgField='level';score.dataset.pgField='score';hint.dataset.pgField='hint';score.setAttribute('aria-label','得分')
  hint.hidden=true;hint.classList.add('pg-sr-hint')
  score.textContent='0';labels.append(level,hint)
  let phase='intro',overlay,lastFocus,comboEl,comboTimer,animation,dead=false,guardPause=false
  const ctrl=new win.AbortController(),sig={signal:ctrl.signal}
  const dispatch=(action,source,reason)=>{
    if(dead)return
    if(action==='pause'){if(phase!=='playing'||guardPause)return;guardPause=true}
    root.dispatchEvent(new win.CustomEvent('pg:action',{bubbles:true,detail:{action,source,reason}}))
    if(action==='pause')win.queueMicrotask(()=>{guardPause=false})
  }
  const button=(action,name)=>{const b=make('button',null,name);b.type='button';b.dataset.pgAction=action
    b.addEventListener('click',()=>dispatch(action,'button'));return b}
  const pauseButton=button('pause','‖');pauseButton.setAttribute('aria-label','暂停');pauseButton.title='暂停';pauseButton.classList.add('pg-icon-btn')
  pauseButton.hidden=true;hud.append(labels,score,pauseButton);root.append(hud)
  const update=({phase:p,score:s,level:l,hint:h}={})=>{if(dead)return
    if(p!==undefined){phase=p;hud.dataset.pgPhase=phase;pauseButton.hidden=p!=='playing'}
    if(s!==undefined&&Number.isFinite(s))score.textContent=String(s)
    if(l!==undefined)level.textContent=String(l);if(h!==undefined)hint.textContent=String(h)}
  const clearOverlay=()=>{if(animation)win.cancelAnimationFrame(animation);animation=null
    if(!overlay)return;overlay.remove();overlay=null
    const dest=lastFocus?.isConnected&&!lastFocus.hidden?lastFocus:(!pauseButton.hidden?pauseButton:null)
    dest?.focus({preventScroll:true});lastFocus=null}
  const reduced=()=>win.matchMedia('(prefers-reduced-motion: reduce)').matches
  function open(kind,caption,reason,actions,result) {
    if(dead)return
    clearOverlay();lastFocus=doc.activeElement
    update({phase:kind==='pause'?'paused':'result'})
    overlay=make('section');overlay.dataset.pgOverlay=kind;overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',caption)
    const card=make('div','card'),summary=make('div','summary'),buttons=make('div','actions')
    summary.append(make('h2',null,caption),make('p',null,reason||''))
    if(result) {
      const total=Number.isFinite(result.score)?result.score:0,node=make('output','result-score',String(total))
      node.setAttribute('aria-label','本局得分 '+total);summary.append(node)
      if(result.reward)summary.append(make('p',null,String(result.reward)))
      if(!reduced()&&total>0){const begin=win.performance.now()
        const roll=t=>{if(!overlay)return;const f=Math.min(1,(t-begin)/380);node.textContent=String(Math.round(total*(1-(1-f)**2)))
          if(f<1)animation=win.requestAnimationFrame(roll)};animation=win.requestAnimationFrame(roll)}
      if(!reduced()){const fx=make('div','fx');fx.setAttribute('aria-hidden','true');for(let i=0;i<14;i++){
        const s=make('i','confetti');s.style.setProperty('--x',(i*37%100)+'%');s.style.setProperty('--d',(i%4)*30+'ms');fx.append(s)}card.append(fx)}
    }
    actions.forEach(([k,v])=>buttons.append(button(k,v)))
    card.append(summary,buttons);overlay.append(card);root.append(overlay);buttons.firstElementChild.focus({preventScroll:true})
  }
  const onKey=e=>{
    if(e.key==='Escape'&&!e.repeat && phase==='playing'){e.preventDefault();dispatch('pause','keyboard','escape')}
    if(e.key==='Tab'&&overlay){const items=[...overlay.querySelectorAll('button:not([disabled])')],a=doc.activeElement
      if(e.shiftKey&&a===items[0]){e.preventDefault();items.at(-1).focus()}
      else if(!e.shiftKey&&a===items.at(-1)){e.preventDefault();items[0].focus()}}
  }
  doc.addEventListener('keydown',onKey,sig)
  win.addEventListener('blur',()=>dispatch('pause','visibility','blur'),sig)
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)dispatch('pause','visibility','hidden')},sig)
  win.addEventListener('message',e=>{const m=e.data,host=q.get('host_origin'),id=win.__PLAYGROUND_DEBUG__?.gameId||q.get('game_id')
    if(win.parent!==win&&host&&host!=='null'&&host!=='*'&&id&&e.source===win.parent&&e.origin===host&&m?.protocol_version===1&&
      m.game_id===id&&m.type==='mini-hbut:game-sdk:back')dispatch('pause','host','back')},sig)
  return {element:hud,update,showPause:(reason)=>open('pause','暂停',reason||'',[['resume','继续'],['restart','重开'],['exit','大厅']]),
    showResult:r=>open('result',r.title||'本局结束',r.reason||'',[['restart','再来一局'],...(r.leaderboard===false||win.__PLAYGROUND_DEBUG__?.gameId==='hbut_gomoku' ? [] : [['leaderboard','排行']]),['exit','大厅']],r),
    clearOverlay,combo(text){if(dead)return;comboEl?.remove();win.clearTimeout(comboTimer);comboEl=make('div','combo',String(text))
      comboEl.setAttribute('role','status');root.append(comboEl);comboTimer=win.setTimeout(()=>comboEl?.remove(),660)},
    destroy(){if(dead)return;dead=true;ctrl.abort();clearOverlay();win.clearTimeout(comboTimer);comboEl?.remove();hud.remove()}}
}
