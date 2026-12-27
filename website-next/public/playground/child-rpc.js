// SDK transport for approved first-party CDN modules. No direct NAS fallback and no web bearer.
const ns='mini-hbut:game-sdk:',prefix='/api/game-platform/v1'
const bad=(status,code)=>new Response(JSON.stringify({success:false,error:{code,message:code,retryable:status===429||status>=500&&status!==501}}),{status,headers:{'Content-Type':'application/json','X-Game-Platform-Protocol':'1'}})
export function createParentRpcFetch({gameId,hostOrigin,negotiated,windowRef=globalThis.window,timeoutMs=7000}){
 const w=windowRef,pending=new Map();let closed=false
 function receive(e){const m=e.data;if(e.source!==w.parent||e.origin!==hostOrigin||!m||m.type!==ns+'rpc-result'||m.game_id!==gameId||m.protocol_version!==1)return
 const j=pending.get(m.request_id);if(!j)return;const code=Number(m.status)
 if(!Number.isInteger(code)||code<200||code>599)return;j.end(m.ok?new Response(code===204?null:JSON.stringify(m.data??{}),{status:code,headers:{'Content-Type':'application/json','X-Game-Platform-Protocol':'1'}}):bad(code,m.error?.code||'REQUEST_FAILED'))}
 w.addEventListener('message',receive)
 async function proxy(raw,opts={}){
 if(closed||w.parent===w||hostOrigin!==w.location.origin||typeof negotiated!=='function'||!negotiated())return bad(403,'PARENT_RPC_REQUIRED')
 try{const u=new URL(typeof raw==='string'?raw:raw.url||String(raw),w.location.href),m=String(opts.method||'GET').toUpperCase()
 if(u.origin!==hostOrigin||!u.pathname.startsWith(prefix+'/')||u.username||u.password||u.hash)return bad(403,'UNSUPPORTED_OPERATION')
 const path=u.pathname.slice(prefix.length),h=new Headers(opts.headers||{}),x={},parts=path.split('/');let op
 if(m==='GET'&&path==='/meta'&&!u.search)op='meta'
 else if(m==='POST'&&path==='/launch/'+gameId&&!u.search)op='launch'
 else if(m==='GET'&&path==='/leaderboards'){for(const k of u.searchParams.keys())if(!['board','scope','game_id','limit'].includes(k))return bad(400,'INVALID_BOARD')
  if(u.searchParams.has('game_id')&&u.searchParams.get('game_id')!==gameId)return bad(403,'GAME_SCOPE_REJECTED');op='leaderboard'
  for(const k of ['board','scope','limit'])if(u.searchParams.has(k))x[k]=k==='limit'?Number(u.searchParams.get(k)):u.searchParams.get(k)
 } else if(!u.search&&(m==='POST'&&path==='/sessions'||m==='POST'&&path==='/runs'||parts[1]==='runs'&&/^[a-zA-Z0-9_-]{8,128}$/.test(parts[2]||'')&&((parts.length===3&&m==='GET')||(parts.length===4&&['start','finish'].includes(parts[3])&&m==='POST')))){
 op=path==='/sessions'?'session':path==='/runs'?'run.create':m==='GET'?'run.get':'run.'+parts[3]
 if(parts[2])x.run_id=parts[2];if(m==='POST'){if(typeof opts.body!=='string'||opts.body.length>32768)return bad(400,'INVALID_BODY');x.body=JSON.parse(opts.body);x.idempotency_key=h.get('Idempotency-Key');if(!x.idempotency_key&&op.startsWith('run.')){const rid=x.run_id||x.body.run_id;if(!/^[A-Za-z0-9_-]{8,128}$/.test(rid||''))return bad(400,'INVALID_RUN');const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(gameId+'|'+op+'|'+rid));x.idempotency_key='cdn_'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')}}
 }else return bad(400,'UNSUPPORTED_OPERATION')
 if(pending.size>=10)return bad(429,'TOO_MANY_REQUESTS');const request_id=crypto.randomUUID();return new Promise(resolve=>{
 const end=value=>{clearTimeout(timer);pending.delete(request_id);opts.signal?.removeEventListener('abort',abort);resolve(value)}
 const abort=()=>end(bad(503,'REQUEST_ABORTED')),timer=setTimeout(()=>end(bad(504,'RPC_TIMEOUT')),timeoutMs);if(opts.signal?.aborted)return abort()
 pending.set(request_id,{end});opts.signal?.addEventListener('abort',abort,{once:true})
 w.parent.postMessage({type:ns+'rpc',protocol_version:1,game_id:gameId,request_id,op,input:x},hostOrigin)})
 }catch{return bad(400,'INVALID_REQUEST')}}
 proxy.dispose=()=>{closed=true;w.removeEventListener('message',receive);for(const j of pending.values())j.end(bad(503,'GAME_CLOSED'));pending.clear()};return proxy
}
