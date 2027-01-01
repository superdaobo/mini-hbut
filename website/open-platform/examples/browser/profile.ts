import type { MiniHbutClient, Scope } from '@mini-hbut/campus-sdk'

export const requested: readonly Scope[] = ['openid', 'display_profile']

export async function greeting(client: MiniHbutClient): Promise<string> {
  const state = await client.init()
  switch (state.status) {
    case 'authenticated': {
      const { granted_scopes, profile, user } = state.session
      if (!granted_scopes?.includes('display_profile')) return '已登录'
      return profile?.nickname ?? user?.nickname ?? '已登录'
    }
    case 'confirmation_required': return '请点击登录'
    case 'cancelled': return '已取消授权'
    case 'expired': return '登录已过期，请重新登录'
    case 'logged_out': return '已退出'
    case 'redirecting': return '正在打开授权页'
    case 'network_error': return '连接失败，请重试'
    case 'failed': return '授权未完成'
  }
}
