import {apiBase} from './catalog.mjs'
export class ApiError extends Error{constructor(status,code){super(code||'REQUEST_FAILED');this.status=status;this.code=code||'REQUEST_FAILED'}}
const alias=/^wbs_[A-Za-z0-9_-]{24,128}$/
export function createSession({origin,fetcher=fetch,now=Date.now,onChange=()=>{}}){
 let token='',absolute=0,idle=0,interval=60000,lastBeat=0,generation=0,turn=new AbortController(),renew=null,expiry=null
 const live=()=>!!token&&now()<Math.min(absolute,idle)
 function clear(cause){generation++;turn.abort();turn=new AbortController();clearTimeout(expiry);expiry=null;token='';absolute=idle=0;renew=null;onChange(cause)}
 function accept(d){const a=Date.parse(d?.expires_at),i=Date.parse(d?.idle_expires_at);if(!alias.test(d?.access_token)||d?.token_type!=='Bearer'||!Number.isFinite(a)||!Number.isFinite(i)||Math.min(a,i)<=now())throw new ApiError(401,'WEB_SESSION_EXPIRED')
 token=d.access_token;absolute=a;idle=i;interval=Math.max(15000,Math.min(120000,(Number(d.heartbeat_after_s)||60)*1000));lastBeat=now();clearTimeout(expiry)
 expiry=setTimeout(()=>{if(token&&!live())clear('expired')},Math.max(1,Math.min(a,i)-now()+25))}
 async function raw(path,{method='GET',body,headers={},signal,bearer=''}={}){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),6500);const sources=[turn.signal,signal].filter(Boolean),abort=()=>ctrl.abort();for(const s of sources){if(s.aborted)abort();else s.addEventListener('abort',abort,{once:true})}
 try{const h={...headers};if(bearer)h.Authorization='Bearer '+bearer;if(body!==undefined)h['Content-Type']='application/json'
 const r=await fetcher(origin+path,{method,headers:h,signal:ctrl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',...(body===undefined?{}:{body:JSON.stringify(body)})})
 if(r.status===204)return {status:204,data:null};const type=r.headers.get('content-type')||'';if(!type.includes('json'))throw new ApiError(r.status||502,'BAD_RESPONSE')
 const data=await r.json();if(!r.ok||data?.success===false)throw new ApiError(r.status,data?.error?.code||data?.error_code||(typeof data?.error==='string'?data.error:'REQUEST_FAILED'))
 return {status:r.status,data}}catch(e){if(e instanceof ApiError)throw e;throw new ApiError(503,'SERVICE_UNAVAILABLE')}finally{clearTimeout(timer);for(const s of sources)s.removeEventListener('abort',abort)}}
 async function exchange(ticket){clear('reset');if(!/^plt_[A-Za-z0-9_-]{20,128}$/.test(ticket||''))throw new ApiError(400,'INVALID_LOGIN_TICKET')
 const gen=generation;const v=await raw('/api/web-session/exchange',{method:'POST',body:{login_ticket:ticket}});if(gen!==generation)throw new ApiError(409,'STALE_SESSION');accept(v.data);onChange('ready')}
 async function interact(){if(!live()){if(token)clear('expired');return}if(now()-lastBeat<interval||renew)return renew
 const gen=generation,t=token;lastBeat=now();const work=raw('/api/web-session/heartbeat',{method:'POST',body:{},bearer:t}).then(({data})=>{if(gen===generation&&token===t)accept(data)}).catch(e=>{if(gen===generation&&e.status===401)clear('expired')}).finally(()=>{if(renew===work)renew=null});renew=work;return work}
 async function api(path,opts={}){if(!path.startsWith('/')||path.startsWith('//'))throw new ApiError(400,'INVALID_PATH')
 const gen=generation;if(renew)await renew;if(!live()){if(token)clear('expired');throw new ApiError(401,'WEB_SESSION_EXPIRED')}
 const t=token;try{const r=await raw(apiBase+path,{...opts,bearer:t});if(gen!==generation)throw new ApiError(409,'STALE_SESSION');return r}
 catch(e){if(e.code==='WEB_SESSION_EXPIRED'&&gen===generation&&t===token)clear('expired');throw e}}
 async function logout(){const t=token;clear('logout');if(t){try{await raw('/api/web-session/logout',{method:'POST',body:{},bearer:t})}catch{onChange('logout-unconfirmed')}}}
 return Object.freeze({exchange,api,interact,logout,live,epoch:()=>generation,dispose:()=>clear('dispose')})
}
