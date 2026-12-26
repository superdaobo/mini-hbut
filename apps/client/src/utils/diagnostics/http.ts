import { safePath } from './redaction'
import type { Module } from './schema'

const known: readonly [RegExp,string,Module,string,string][] = [
  [/\/api\/cloud-sync\/upload\/?$/, 'POST', 'cloud_sync', 'upload', '云同步上传'],
  [/\/api\/cloud-sync\/download\/?$/, 'GET', 'cloud_sync', 'download', '云同步下载'],
  [/\/api\/game-platform\/v1\/me\/wallet\/?$/, 'GET', 'game', 'read_wallet', '游戏钱包查询'],
  [/\/api\/(?:game-platform\/v1\/leaderboards|game-rank\/leaderboard)\/?$/, 'GET', 'game', 'read_leaderboard', '游戏排行榜查询'],
]
// 只观察公开路由模板；不读取 Request/Response body、请求头、钱包、成绩或排名内容。
export function describeFetch(rawUrl:string,rawMethod:string) {
  const url=safePath(rawUrl), m=rawMethod.toUpperCase()
  const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(m)?m:'OTHER'
  let pathname=''
  try { pathname=new URL(url,'https://diagnostics.invalid').pathname } catch { /* unknown route */ }
  const route=known.find(([p,verb])=>verb===method && p.test(pathname))
  if (route) return {module:route[2],action:route[3],label:route[4],data:{method} as {method:string; url?:string}}
  return {module:'network.http' as Module, action:'fetch', label:method+' '+url, data:{method,url}}
}
