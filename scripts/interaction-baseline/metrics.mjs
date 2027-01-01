import { cases, callNames } from './fixtures.mjs'

export const metrics = ['feedback', 'content', 'ready', 'confirm', 'error', 'longest',
  'api', 'bytes', 'assets', 'assetBytes', 'blocked', 'failed', 'retries', 'pending', 'missing']

// 输出白名单。缺失内容、无反馈或无法证实交互时整批失败，不以超时值填充。
export function project(scenario, timing, network) {
  const [scene, mode] = scenario.split('-')
  const failed = ['fail', 'denied', 'offline'].includes(mode)
  const confirmation = ['first', 'denied'].includes(mode)
  // 兼容原始样本。修复后的拒绝应只包含首次发起、确认前后各一次会话核验。
  const declined = scenario === 'entry-denied' && network.failed === 0 &&
    network.calls.map(([key, , , status]) => status === 200 ? key : '').join(',') === 'session,authorize,session'
  if (network.missing !== (mode === 'fallback' ? 1 : 0) ||
      network.calls.some(([key]) => key === 'other')) throw Error('unmapped resource')
  if (!cases.includes(scenario) || timing.feedback == null ||
      (failed ? !timing.error || timing.content !== null || timing.ready !== null || (!network.failed && !declined)
        : !timing.content || timing.ready < timing.content || timing.error !== null || network.failed) ||
      timing.feedback > (timing.error ?? timing.content) ||
      (confirmation ? !timing.confirm : timing.confirm !== null)) throw Error('invalid milestones')
  if (['grades', 'schedule', 'login'].includes(scene) && mode !== 'hot' &&
      !network.calls.some(([key]) => key === scene)) throw Error('missing foreground request')
  if (network.api !== network.calls.length || network.calls.some(call => {
    const [key, at, duration, status] = call
    return call.length !== 4 || !callNames.has(key) || !Number.isInteger(at) || at < 0 ||
      !(status === null ? duration === null
        : [0, 200, 404, 503].includes(status) && Number.isInteger(duration) && duration >= 0)
  })) throw Error('invalid call')
  const row = { scenario }
  for (const key of metrics) {
    const value = Object.hasOwn(network, key) ? network[key] : timing[key]
    if (value === null ? !['content', 'ready', 'confirm', 'error'].includes(key)
      : !Number.isFinite(value) || value < 0) throw Error('invalid metric')
    row[key] = value === null ? null : Math.round(value)
  }
  return { ...row, calls: network.calls }
}

export function parseRows(text) {
  return text.trim().split(/\r?\n/).map((line, index) => {
    try {
      const row = JSON.parse(line)
      const clean = project(row.scenario, row, row)
      if (Object.keys(row).length === Object.keys(clean).length) return clean
    } catch { /* 不回显输入 */ }
    throw Error('invalid sample at line ' + (index + 1))
  })
}

export function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * p / 100) - 1] ?? null
}

export function summary(rows) {
  return cases.flatMap(scenario => {
    const group = rows.filter(row => row.scenario === scenario)
    if (!group.length) return []
    const pairs = metrics.map(key => {
      const values = group.map(row => row[key])
      return [key, [percentile(values, 50), percentile(values, 95)]]
    })
    return [{ scenario, n: group.length, ...Object.fromEntries(pairs) }]
  })
}
