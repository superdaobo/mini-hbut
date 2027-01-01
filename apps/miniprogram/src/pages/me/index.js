const { download } = require('../../services/public')
const { syncFontSize, copyLink } = require('../../services/page')
const {
  login, choices, describe, configured, message, unavailable, academicEnabled, isSignedOut, setSignedOut
} = require('../../services/link')
const paint = require('../../services/qr')
const { read, summary } = require('../../services/academic')

const empty = { status: {}, digits: '', qr: false, suffix: '', deadline: '', info: '', busy: false, sync: [] }

Page({
  data: { ...empty, links: [download], choices, configured, academicEnabled, selected: [] },
  onLoad() {
    this.generation = 0
    this.network = event => {
      if (!this.visible || isSignedOut()) return
      if (!event.isConnected) {
        this.reset()
        return this.setData({ ...empty, selected: [], info: message('offline') })
      }
      if (this.data.busy) this.reconnected = true
      else this.refresh()
    }
    if (configured && wx.onNetworkStatusChange && wx.offNetworkStatusChange) {
      wx.onNetworkStatusChange(this.network)
    }
  },
  onShow() {
    syncFontSize.call(this)
    this.visible = true
    if (!configured) return this.setData({ info: unavailable })
    if (!isSignedOut()) return this.refresh()
    this.setData({ info: message('signed_out') })
  },
  onHide() {
    this.visible = false
    this.reset()
    this.setData({ ...empty, selected: [] })
  },
  onUnload() {
    this.onHide()
    if (configured && wx.offNetworkStatusChange) wx.offNetworkStatusChange(this.network)
  },
  reset() {
    this.generation++
    this.reconnected = false
    clearTimeout(this.timer)
    this.session = this.current = this.code = null
  },
  refresh() {
    if (!configured || !this.visible || this.data.busy) return
    setSignedOut(false)
    return this.run('status')
  },
  async checkSync() {
    if (!academicEnabled || !this.visible || this.data.busy || !this.current || this.current.state !== 'linked') return
    const generation = ++this.generation
    const active = () => generation === this.generation
    const previous = this.current
    clearTimeout(this.timer)
    this.setData({ ...empty, busy: true })
    try {
      const result = await read(this.session, previous, ['schedule', 'exams'], active)
      if (!active()) return
      const sync = result.map(({ key, label, item }) => ({ label, ...summary(key, item) }))
      this.current = result[0].status
      this.setData({ ...empty, status: describe(this.current), sync })
      this.timer = setTimeout(() => this.refresh(), 60000)
    } catch (reason) {
      if (!active()) return
      this.reset()
      this.setData({ ...empty, info: message(reason) })
    }
  },
  select(event) {
    this.setData({ selected: choices.filter(item => event.detail.value.includes(item.key)).map(item => item.key) })
  },
  start(event) {
    const { selected, status } = this.data
    const mode = event.currentTarget.dataset.mode
    if (!status.canStart || !selected.length || !['single', 'qr'].includes(mode)) return
    return this.run('pair/start', { mode, scopes: selected })
  },
  cancel() {
    if (this.data.status.pending) return this.run('pair/cancel', { pairing_id: this.current.pairing_id })
  },
  unlink() {
    if (!this.data.status.linked || this.data.busy) return
    const generation = this.generation
    const link_id = this.current.link_id
    wx.showModal({
      title: '解除微信关联？',
      content: '将停止此微信访问 ' + this.data.status.account + ' 的资料。换绑需重新确认。',
      confirmText: '解除关联',
      success: result => {
        if (result.confirm && generation === this.generation) this.run('unlink', { link_id })
      }
    })
  },
  logout() {
    if (!this.session || this.data.busy || !this.visible) return
    // 先停止自动登录，切后台或服务端回包丢失也要尊重本次退出。
    setSignedOut(true)
    return this.run('logout')
  },
  async run(path, payload, retry = true) {
    if (this.data.busy || !this.visible) return
    const generation = ++this.generation
    this.reconnected = false
    clearTimeout(this.timer)
    this.setData({ ...empty, busy: true })
    try {
      const session = this.session || await login(() => generation === this.generation)
      if (generation !== this.generation) return
      this.session = session
      const result = await session(path, payload)
      if (generation !== this.generation) return
      if (path === 'unlink' || path === 'logout') {
        this.reset()
        setSignedOut(path === 'logout')
        this.setData({ ...empty, selected: [], status: describe(result) })
        return
      }
      this.showResult(result, path === 'pair/start')
      if (this.reconnected && path !== 'status') return this.refresh()
    } catch (reason) {
      if (generation !== this.generation) return
      const recovered = this.reconnected && reason === 'network'
      this.reset()
      if (path === 'logout') {
        this.setData({ ...empty, selected: [], info: '本次会话已在本机退出，服务端结果未确认。点击检查可重新登录。' })
        return
      }
      this.setData({ ...empty, info: message(reason), selected: [] })
      // 会话失效后只恢复查询，绝不自动重放配对、撤销或解绑。
      if (!isSignedOut() && retry && (reason === 'invalid_session' || recovered)) return this.run('status', {}, false)
    }
  },
  showResult(result, started) {
    const status = describe(result)
    const { pairing_id, pairing_code, mode, expires_at } = result
    const old = this.current
    this.current = result
    if (!status.pending) {
      this.code = null
      this.setData({ ...empty, status, selected: [] })
      return
    }
    if (!old || old.pairing_id !== pairing_id || old.mode !== mode) this.code = null
    if (started && typeof pairing_code === 'string' &&
      (mode === 'single' ? /^\d{1,32}$/ : /^[A-Za-z0-9_.~-]{1,256}$/).test(pairing_code)) this.code = pairing_code
    const code = this.code
    const qr = !!code && mode === 'qr'
    const remaining = expires_at * 1000 - Date.now()
    const expire = () => {
      this.current = this.code = null
      this.setData({ ...empty, status: { title: '配对已到期' }, info: '请检查结果，确认是否需要重新申请。' })
    }
    if (remaining <= 0) return expire()
    this.timer = setTimeout(expire, remaining)
    const end = new Date(expires_at * 1000)
    const deadline = [end.getHours(), end.getMinutes(), end.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
    this.setData({
      ...empty, status, qr, selected: [], digits: qr ? '' : code || '',
      suffix: qr ? code.slice(-4) : '', deadline
    }, () => {
      if (!qr || this.current !== result) return
      const failed = () => this.setData({ qr: false, info: '二维码生成失败，请取消后改用数字码。' })
      try {
        this.createSelectorQuery().select('#pair').fields({ node: true }).exec(nodes => {
          if (this.current !== result) return
          try { paint(nodes[0].node, code) } catch { failed() }
        })
      } catch { failed() }
    })
  },
  copyCode() {
    if (!this.data.digits || this.current.expires_at * 1000 <= Date.now()) return
    const generation = this.generation
    wx.setClipboardData({
      data: this.data.digits,
      fail: () => {
        if (generation === this.generation) this.setData({ info: '复制未完成，请手动输入数字码。' })
      }
    })
  },
  copyLink
})
