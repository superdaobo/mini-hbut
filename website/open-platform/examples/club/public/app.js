import {createMiniHbutClient} from '/campus.js'
const client=createMiniHbutClient(), $=id=>document.getElementById(id)
const show=text=>{$('note').textContent=text}
async function sync(){
  const s=await client.getSession()
  $('login').hidden=s.authenticated
  $('signup').hidden=$('logout').hidden=!s.authenticated
  show(s.authenticated?'已通过 Mini-HBUT 授权，尚未提交本次报名。':'请通过 Mini-HBUT 授权。')
}
$('login').onclick=()=>client.login().catch(()=>show('暂时无法发起登录。'))
$('logout').onclick=()=>client.logout().then(sync).catch(()=>show('无法确认退出结果。'))
$('signup').onclick=async()=>{try{
  const r=await fetch('/signup',{method:'POST',credentials:'same-origin'})
  if(!r.ok)throw Error()
  const {receipt}=await r.json()
  show('报名回执：'+receipt)
}catch{show('未收到报名回执。请检查授权后重试。')}}
sync().catch(()=>show('无法确认登录状态。'))
