// No remote connections: a dummy localhost proxy confirms Node 24 routes HTTPS via its injected env.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
test('Node 24 FDL HTTPS proxy environment is honored by fetch', { timeout: 12000 }, async t => {
  const proxy=http.createServer()
  let target=''
  proxy.on('connect',(req,socket)=>{
    target=req.url
    socket.end('HTTP/1.1 502 Local Fixture\r\nConnection: close\r\n\r\n')
  })
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  t.after(()=>proxy.close())
  const address='http://127.0.0.1:'+proxy.address().port
  const child=spawn(process.execPath,['-e', "fetch('https://fdl-proxy-fixture.invalid',{signal:AbortSignal.timeout(4000)}).then(()=>process.exit(1),()=>process.exit(0))"],{
    env:{PATH:process.env.PATH||'',SystemRoot:process.env.SystemRoot||'',NODE_USE_ENV_PROXY:'1',HTTPS_PROXY:address,HTTP_PROXY:address,NO_PROXY:''}, windowsHide:true
  })
  assert.equal(await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)}),0)
  assert.equal(target,'fdl-proxy-fixture.invalid:443')
})
