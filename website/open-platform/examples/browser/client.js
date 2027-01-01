import { createMiniHbutClient } from '@mini-hbut/campus-sdk/browser'

// 每页复用同一实例。子路径应用请填写自己的挂载路径。
export function connect(render) {
  const client = createMiniHbutClient({ appPath: '/club', autoHeartbeat: true,
    onSessionInvalid: () => void restore()
  })
  async function restore() {
    const result = await client.init()
    render(result)
  }
  async function requestProfile() {
    const result = await client.login({ scopes: ['openid', 'display_profile'] })
    if ('authenticated' in result && result.authenticated) await restore()
  }
  async function signOut() {
    await client.logout()
    await restore()
  }
  return { restore, requestProfile, signOut, destroy: client.destroy }
}
