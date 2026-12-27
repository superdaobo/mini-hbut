import {byId} from './catalog.mjs'
const fields=['channel','compat','entry_path','min_compatible_version','module_id','module_name','open_url','package_sha256','package_size','package_url','permissions','publisher_key_id','release_seq','schema_version','version']
const part=/^[A-Za-z0-9][A-Za-z0-9._-]*$/,u64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
export const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v)
const isobj=v=>v&&typeof v==='object'&&!Array.isArray(v)
export async function reviewedEntry({m,id,origin,keys,crypt=globalThis.crypto,floor=0}){
 if(!byId.has(id)||!isobj(m)||m.module_id!==id||m.channel!=='main'||m.schema_version!==1||
   !Number.isSafeInteger(m.release_seq)||m.release_seq<Math.max(1,floor)||!part.test(m.version||'')||
   typeof m.entry_path!=='string'||!m.entry_path.split('/').every(x=>part.test(x))||!m.entry_path.endsWith('.html')||
   !/^[a-f0-9]{64}$/.test(m.package_sha256||'')||!Number.isSafeInteger(m.package_size)||m.package_size<=0||
   !isobj(m.compat)||m.compat.bridge_protocol!==1||typeof m.compat.host_min!=='string'||!Array.isArray(m.permissions)||
   !Object.hasOwn(keys,m.publisher_key_id)||m.signature?.key_id!==m.publisher_key_id||m.signature?.alg!=='ed25519'||
   typeof m.signature.value!=='string'||!/^[a-zA-Z0-9_-]{86}$/.test(m.signature.value))throw Error('MANIFEST_UNAVAILABLE')
 const prefix=origin+'/modules/main/'+id+'/'+m.version
 if(m.open_url!==prefix+'/site/'+m.entry_path||m.package_url!==prefix+'/bundle.zip')throw Error('MANIFEST_UNAVAILABLE')
 const payload={};for(const key of fields){if(!Object.hasOwn(m,key))throw Error('MANIFEST_UNAVAILABLE');payload[key]=m[key]}
 try{const k=await crypt.subtle.importKey('raw',u64(keys[m.publisher_key_id]),{name:'Ed25519'},false,['verify'])
 if(!await crypt.subtle.verify({name:'Ed25519'},k,u64(m.signature.value),new TextEncoder().encode(canonical(payload))))throw Error()}catch{throw Error('MANIFEST_UNAVAILABLE')}
 return {entry:m.open_url,seq:m.release_seq,version:m.version}
}
export function manifestSource(id,origin,pinned){if(!byId.has(id))throw Error('GAME_UNAVAILABLE')
 const root=origin+'/modules/main/'+id+'/'
 if(!pinned)return root+'manifest.json'
 if(typeof pinned!=='string'||!pinned.startsWith(root)||pinned.length>1000)throw Error('MANIFEST_UNAVAILABLE')
 const p=pinned.substring(root.length).split('/');if(p.length<3||!p.every(x=>part.test(x))||p[1]!=='site'||!p.at(-1).endsWith('.html'))throw Error('MANIFEST_UNAVAILABLE')
 return root+p[0]+'/manifest.json'
}
export async function resolveEntry(id,pinned,{origin,keys,signal,floors,fetcher=fetch}){
 async function read(url){const r=await fetcher(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-cache',redirect:'error'});if(!r.ok)throw Error('MANIFEST_UNAVAILABLE');const text=await r.text();if(text.length>512000)throw Error('MANIFEST_UNAVAILABLE');return JSON.parse(text)}
 const catalog=await read(origin+'/modules/main/catalog.json');const item=catalog.modules?.find(x=>x.id===id)
 if(!item||item.manifest_url!==origin+'/modules/main/'+id+'/manifest.json')throw Error('GAME_UNAVAILABLE')
 const m=await read(manifestSource(id,origin,pinned));const out=await reviewedEntry({m,id,origin,keys,floor:floors.get(id)||0})
 if(pinned&&out.entry!==pinned)throw Error('MANIFEST_UNAVAILABLE');floors.set(id,out.seq);return out
}
