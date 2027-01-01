// 单主强一致 Redis REST，所有实例共用。原子比较整个旧值，避免读改写覆盖并发退出。
const swap = `
local current = redis.call('GET', KEYS[1]) or ''
if current ~= ARGV[1] then return 0 end
if ARGV[2] == '' then
  redis.call('DEL', KEYS[1])
else
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
end
return 1`

export function redisStore(endpoint, token, allowLoopback = false) {
  const url = new URL(endpoint)
  if (!token || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(allowLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('Configure a private HTTPS Redis REST endpoint')
  }
  async function run(command) {
    const res = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(command)
    })
    const body = await res.json()
    if (!res.ok || body.error) throw new Error('Store unavailable')
    return body.result
  }
  return {
    async read(key) {
      const value = await run(['GET', key])
      if (value !== null && typeof value !== 'string') throw new Error('Invalid read')
      return value
    },
    async compareAndSet(key, before, after, ttlMs) {
      const result = await run(['EVAL', swap, 1, key, before ?? '', after ?? '', String(ttlMs)])
      if (result !== 0 && result !== 1) throw new Error('Invalid write')
      return result === 1
    }
  }
}
