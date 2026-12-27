import {byId,isNew} from './catalog.mjs'
import {ApiError} from './session.mjs'
export const ns='mini-hbut:game-sdk:',RID=/^[A-Za-z0-9_-]{8,128}$/,KEY=/^[A-Za-z0-9_-]{16,128}$/
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x),fail=(status,code)=>{throw new ApiError(status,code)}
const sku=(x,p)=>typeof x==='string'&&x.startsWith(p)&&/^[A-Za-z0-9_-]{20,160}$/.test(x)
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k))
const reqid=x=>typeof x==='string'&&x.length>0&&x.length<=128&&!/[\u0000-\u001f]/.test(x)
function scrub(value,{session=false,launch=false}={},n=0){
 if(n>14)return null;if(typeof value==='string')return /wbs_[A-Za-z0-9_-]{12,}/.test(value)?null:value
 if(Array.isArray(value))return value.slice(0,700).map(v=>scrub(v,{session,launch},n+1))
 if(!obj(value))return value;const out=Object.create(null)
 for(const [k,v] of Object.entries(value)){if(k==='session_token'&&session&&n===0&&sku(v,'gs_'))out[k]=v
 else if(k==='ticket'&&launch&&n===0&&sku(v,'gpt_'))out[k]=v
 else if(!/token|ticket|secret|authorization|cookie|student_id|open_id|player_id|principal|real_name|email|phone|grant|credential|__proto__|^constructor$/i.test(k))out[k]=scrub(v,{session,launch},n+1)}
 return out
}
export function createMountBridge({id,frame,origin,session,active,navigate,status,authority,generation,now=Date.now}){
 if(!byId.has(id))throw Error('GAME_DISABLED')
 const own=new AbortController(),seen=new Set(),sessions=new Map(),runs=new Map(),operations=new Map();let current='',closed=false,handshake=false,verified=false,pending=0,windowAt=now(),budget=0
 const valid=()=>!closed&&active()&&session.live()&&session.epoch()===generation
 const rpc=(path,opts)=>session.api(path,{...opts,signal:own.signal})
 const reply=(req,data)=>{if(valid())frame.contentWindow?.postMessage({protocol_version:1,game_id:id,request_id:req,...data},origin)}
 const launch=async()=>{const r=await rpc('/launch/'+id,{method:'POST',body:{}});if(!sku(r.data?.ticket,'gpt_'))fail(502,'INVALID_LAUNCH_ALIAS');return {ticket:r.data.ticket,expires_at:r.data.expires_at}}
 async function dispatch(op,x){
 if(!valid())fail(401,'WEB_SESSION_EXPIRED');if(!handshake||id==='hbut_gomoku')fail(409,'GAME_NOT_RANKED')
 if(!obj(x)||JSON.stringify(x).length>32768)fail(400,'INVALID_RPC')
 let path,method='GET',body,grant,key
 if(op==='meta'&&only(x,[]))path='/meta'
 else if(op==='launch'&&only(x,[]))return {status:200,data:await launch()}
 else if(op==='leaderboard'&&only(x,['board','scope','limit'])){
  const board=x.board??(isNew(id)?'verified':'classic'),scope=x.scope??'school',limit=x.limit??20
  if(!['school','class','class_total'].includes(scope)||!Number.isSafeInteger(limit)||limit<1||limit>100||board!==(isNew(id)?'verified':'classic'))fail(400,'INVALID_BOARD')
  if(isNew(id)&&authority?.score_board==='unavailable')fail(501,'SCORE_BOARD_UNAVAILABLE');path='/leaderboards?'+new URLSearchParams({board,scope,limit:String(limit),game_id:id})
 }else if(op==='session'&&only(x,['body','idempotency_key'])){
  key=x.idempotency_key;body=x.body;if(!KEY.test(key||'')||!obj(body)||body.game_id!==id||body.protocol_version!==1||!sku(body.ticket,'gpt_'))fail(400,'INVALID_SESSION')
  const r=await rpc('/sessions',{method:'POST',body:{game_id:id,protocol_version:1,ticket:body.ticket},headers:{'Idempotency-Key':key}})
  if(!valid())fail(409,'STALE_SESSION');if(!sku(r.data?.session_token,'gs_')||!RID.test(r.data.session_id||''))fail(502,'INVALID_SESSION_ALIAS')
  if(!sessions.has(r.data.session_id)&&sessions.size>=24)fail(429,'TOO_MANY_SESSIONS');sessions.set(r.data.session_id,r.data.session_token);current=r.data.session_id
  return {status:r.status,data:scrub(r.data,{session:true})}
 }else if(['run.create','run.start','run.finish','run.get'].includes(op)){
  if(!only(x,op==='run.get'?['run_id']:['run_id','body','idempotency_key']))fail(400,'INVALID_RPC')
  body=op==='run.get'?undefined:x.body;const rid=x.run_id??body?.run_id;if(!RID.test(rid||'')||(body?.run_id!==undefined&&body.run_id!==rid)||(body?.game_id!==undefined&&body.game_id!==id))fail(403,'GAME_SCOPE_REJECTED')
  let rec=runs.get(rid)
  if(op==='run.create'){
   if(!obj(body)||body.game_id!==id||body.run_id!==rid)fail(400,'INVALID_RUN');const sid=body.session_id??current
   if(!sessions.has(sid)||rec&&rec!==sid)fail(403,'GAME_SCOPE_REJECTED');if(!rec&&runs.size>=256)fail(429,'TOO_MANY_RUNS');rec=sid
  }else if(!rec)fail(404,'UNKNOWN_RUN')
  if(body?.session_id!==undefined&&body.session_id!==rec)fail(403,'GAME_SCOPE_REJECTED')
  grant=sessions.get(rec);if(!grant)fail(401,'GAME_SESSION_EXPIRED')
  method=op==='run.get'?'GET':'POST';path=op==='run.create'?'/runs':'/runs/'+rid+(op==='run.get'?'':op==='run.start'?'/start':'/finish')
  if(method==='POST'){key=x.idempotency_key;if(!obj(body)||!KEY.test(key||''))fail(400,'IDEMPOTENCY_KEY_REQUIRED')
   const k=op+':'+rid;if(operations.has(k)&&operations.get(k)!==key)fail(409,'IDEMPOTENCY_CHANGED');operations.set(k,key)
   if(op==='run.create')runs.set(rid,rec) // Same run may be queried after a lost HTTP reply. BFF is authoritative.
  }
 }else fail(400,'UNSUPPORTED_OPERATION')
 const headers={};if(key)headers['Idempotency-Key']=key;if(grant)headers['X-Game-Session-Alias']=grant
 const r=await rpc(path,{method,body,headers});return {status:r.status,data:scrub(r.data)}
 }
 async function handle(e){const m=e.data
 if(!valid()||e.origin!==origin||e.source!==frame.contentWindow||!obj(m)||m.protocol_version!==1||m.game_id!==id||typeof m.type!=='string')return false
 if(m.type===ns+'exit'){navigate();return true}
 if(m.type===ns+'mode'){if(handshake&&m.mode==='verified'&&sessions.size){verified=true;status('verified')}else if(m.mode!=='verified'&&id!=='hbut_gomoku')status('incompatible');return true}
 const rid=m.request_id;if(!reqid(rid)||!['hello','request-ticket','rpc'].includes(m.type.slice(ns.length))||!m.type.startsWith(ns)||seen.has(rid))return false
 if(now()-windowAt>10000){windowAt=now();budget=0}
 if(++budget>64||pending>=10||seen.size>=2500){if(m.type===ns+'rpc')reply(rid,{type:ns+'rpc-result',ok:false,status:429,error:{code:'TOO_MANY_REQUESTS',retryable:true}});return false}
 seen.add(rid);pending++
 try{
  if(m.type===ns+'hello'){if(id==='hbut_gomoku')return false;const t=await launch();handshake=true;reply(rid,{type:ns+'welcome',features:{game_verified_session_enabled:true,run_v2:true},capabilities:{parent_rpc_v1:true,launch_ticket:true,session_recovery:true},...t})}
  else if(m.type===ns+'request-ticket'){if(!handshake)return false;reply(rid,{type:ns+'ticket',...await launch()})}
  else{const r=await dispatch(m.op,m.input);reply(rid,{type:ns+'rpc-result',ok:true,...r})}
 }catch(er){const code=typeof er.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(er.code)?er.code:'SERVICE_UNAVAILABLE',s=Number.isInteger(er.status)?er.status:503
 if(m.type===ns+'rpc')reply(rid,{type:ns+'rpc-result',ok:false,status:s,error:{code,retryable:s===429||s>=500&&s!==501}})
 else if(m.type===ns+'request-ticket')reply(rid,{type:ns+'ticket',ticket:''});else if(valid())status(code==='CLASSIC_PROJECTION_UNCONFIRMED'?code:'unavailable')
 }finally{pending--}return true
 }
 return {handle,verified:()=>verified,back(){if(valid())frame.contentWindow?.postMessage({type:ns+'back',protocol_version:1,game_id:id},origin)},close(){closed=true;own.abort();seen.clear();runs.clear();sessions.clear();operations.clear()}}
}
