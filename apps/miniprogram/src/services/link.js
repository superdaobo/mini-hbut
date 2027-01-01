// 正式接入需另行审核。来源只在构建时指定，页面参数和本地缓存不能改变请求目标。
const origin = ''
// 教务读取需独立验收。即使将来开放配对，也不能顺带开放读取。
const academicEnabled = false
let signedOut = false
const labels = { schedule: '课表', exams: '考试', grades: '成绩' }
const choices = Object.keys(labels).map(key => ({ key, label: labels[key] }))
const unavailable = '微信关联服务尚未配置，当前版本未开放正式微信登录和教务查询。仍可浏览校园网址和 App 更新。'

function message(reason) {
  switch (reason) {
    case 'wechat_not_configured': return unavailable
    case 'academic_closed': return '教务查询尚未开放，请在 Mini-HBUT App 查看。'
    case 'academic_unavailable': return '教务同步服务暂不可用，请稍后重试。'
    case 'network': return '网络异常或请求超时，未能确认结果，请联网后重试。'
    case 'offline': return '当前离线，联网后请重新检查。'
    case 'signed_out': return '已退出，请在「我的」重新检查关联。'
    case 'unlinked': return '尚未完成关联，请到「我的」查看。'
    case 'paused': return '关联已暂停，已停止读取。请在 App 检查同步设置。'
    case 'insufficient_scope': return '未授权，请查看关联状态。'
    case 'invalid_response': return '暂时无法确认数据，请稍后重试。'
    case 'wechat_unavailable': return '微信服务暂不可用，请稍后重新检查。'
    case 'invalid_code':
    case 'invalid_session': return '微信身份核验未通过，请重新检查。'
    case 'pair_expired': return '配对码已过期，请重新检查。'
    case 'attempt_limit': return '操作次数过多，请稍后再试。'
    case 'pair_pending':
    case 'already_linked':
    case 'stale_pairing':
    case 'stale_link': return '关联状态已变化，请重新检查。'
    case 'unsupported': return '当前环境无法使用微信登录，请在微信中检查授权后重试。'
    default: return '未能确认操作结果，请检查网络后重新检查。'
  }
}

function post(path, data, token) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: origin + '/school/mp/v1/' + path,
      method: 'POST', timeout: 10000, data,
      header: token ? { Authorization: 'Bearer ' + token } : {},
      success({ statusCode, data: result }) {
        if (statusCode === 401) return reject('invalid_session')
        if (path === 'academic/read' && statusCode === 403) return reject('insufficient_scope')
        if (path === 'academic/read' && statusCode === 503) return reject('academic_unavailable')
        if (statusCode !== 200 || !result || result.ok !== true) return reject(result && result.reason)
        resolve(result)
      },
      fail: () => reject('network')
    })
  })
}

// 每次回前台重新核验。凭据只在本次会话闭包内存活，绝不进入页面数据、网址或存储。
async function login(active) {
  if (!origin) throw 'wechat_not_configured'
  if (!wx.login || !wx.request) throw 'unsupported'
  const code = await new Promise((resolve, reject) => {
    wx.login({
      timeout: 10000,
      success: value => value.code ? resolve(value.code) : reject('unsupported'),
      fail: () => reject('unsupported')
    })
  })
  // 用户可能在微信登录回调前切号或离开，旧页面不得继续兑换凭据。
  if (!active()) throw 'stale'
  const session = await post('login', { code })
  if (session.audience !== 'mini-hbut-wechat' || session.token_type !== 'Bearer' ||
    typeof session.access_token !== 'string' || !session.access_token ||
    !Number.isSafeInteger(session.expires_at) || session.expires_at * 1000 <= Date.now()) throw 'invalid_session'

  return async (path, payload = {}) => {
    if (session.expires_at * 1000 <= Date.now()) throw 'invalid_session'
    if (path === 'academic/read') {
      if (!academicEnabled || signedOut) throw 'academic_closed'
    } else if (!['status', 'pair/start', 'pair/cancel', 'unlink', 'logout'].includes(path)) throw 'unsupported'
    return post(path, payload, session.access_token)
  }
}

const titles = {
  unlinked: '未关联 Mini-HBUT App', pending: '等待 App 确认', previewed: '请在 App 核对',
  expired: '配对已过期', denied: '已拒绝关联', cancelled: '已取消配对',
  linked: '已关联 Mini-HBUT App', paused: '关联已暂停', logged_out: '已退出本次会话'
}

function describe(result) {
  const { state, scopes, student_mask: mask, expires_at: seconds, mode } = result
  if (typeof state !== 'string' || !Object.prototype.hasOwnProperty.call(titles, state)) throw 'invalid_response'
  const pending = state === 'pending' || state === 'previewed'
  const linked = state === 'linked' || state === 'paused'
  if (!pending && !linked) return { title: titles[state], canStart: state !== 'logged_out' }
  if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length ||
    !scopes.every(scope => choices.some(item => item.key === scope))) throw 'invalid_response'
  const id = pending ? result.pairing_id : result.link_id
  if (typeof id !== 'string' || !id) throw 'invalid_response'
  if (linked && (typeof mask !== 'string' || !/[*•…●]/.test(mask))) throw 'invalid_response'
  if (pending && (!['single', 'qr'].includes(mode) || !Number.isSafeInteger(seconds))) throw 'invalid_response'
  return {
    title: titles[state], pending, linked, paused: state === 'paused',
    canCheckSync: scopes.includes('schedule') || scopes.includes('exams'),
    account: linked ? mask : '', range: scopes.map(scope => labels[scope]).join('、')
  }
}

module.exports = {
  login, choices, message, unavailable, describe, configured: Boolean(origin), academicEnabled,
  isSignedOut: () => signedOut,
  setSignedOut(value) { signedOut = value }
}
