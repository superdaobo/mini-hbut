import { createMiniHbutClient } from './sdk.js'

const status = document.querySelector('[role=status]')
const client = createMiniHbutClient({
  appPath: '/club', autoHeartbeat: true, heartbeatIntervalMs: 30000, heartbeatMaxFailures: 1,
  onSessionInvalid: () => { status.textContent = '请重新登录' }
})

let generation = 0
async function restore() {
  const current = ++generation
  try {
    const session = await client.getSession()
    if (current !== generation) return
    status.textContent = session.authenticated
      ? '已登录 · ' + (session.profile?.nickname || session.open_id) : '尚未登录'
  } catch {
    if (current === generation) status.textContent = '暂时无法核对登录状态'
  }
}
document.querySelector('#login').onclick = async () => {
  try {
    await client.login({ autoRetry: false, scopes: ['openid', 'display_profile'] })
  } catch {
    status.textContent = '登录未完成，请重试'
  }
}
document.querySelector('#logout').onclick = async () => {
  generation++
  status.textContent = '正在退出…'
  try {
    await client.logout()
    status.textContent = '已退出'
  } catch {
    status.textContent = '退出未完成，请重试'
  }
}
window.addEventListener('pageshow', restore)
window.addEventListener('pagehide', () => {
  generation++
  status.textContent = '正在核对登录状态…'
})
