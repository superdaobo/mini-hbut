const { configured, unavailable, login, message } = require('./link')
const { checkAccess, grant, read, project } = require('./academic')
const { syncFontSize } = require('./page')

const empty = {
  busy: false, info: '', refreshed: '', synced: '', rows: [],
  eligible: false, enabled: false, terms: [], term: '', week: 0, last: 0,
  semester: '', startDate: '', expanded: -1, termIndex: 0,
  remote: false, examTerm: '', showCurrent: false
}

// 页面路径固定读取项，不接受路由传入的身份、范围或开关。
module.exports = function academicPage(key) {
  const grades = key === 'grades'
  return {
    data: { ...empty, configured },
    onLoad() {
      this.generation = 0
      this.network = event => {
        if (!this.visible) return
        if (!event.isConnected) this.clear(message('offline'))
        else if (!this.data.busy && !this.data.enabled) this.refresh()
      }
      if (configured && wx.onNetworkStatusChange && wx.offNetworkStatusChange) {
        wx.onNetworkStatusChange(this.network)
      }
    },
    onShow() {
      syncFontSize.call(this)
      this.visible = true
      return this.refresh()
    },
    onHide() {
      this.visible = false
      this.clear()
    },
    onUnload() {
      this.onHide()
      if (configured && wx.offNetworkStatusChange) wx.offNetworkStatusChange(this.network)
    },
    clear(info = '', keepSession = false) {
      this.generation++
      clearTimeout(this.timer)
      if (!keepSession) this.session = this.grant = null
      this.rows = null
      this.setData({ ...empty, info })
    },
    // 停留前台期间只复查授权，不自动重读成绩。失败即清屏。
    watch(generation) {
      this.timer = setTimeout(async () => {
        if (this.generation !== generation) return
        try {
          checkAccess()
          const status = await this.session('status')
          if (this.generation !== generation) return
          if (!grant(status, this.grant.link_id).scopes.includes(key)) throw 'insufficient_scope'
          this.watch(generation)
        } catch (reason) {
          if (this.generation === generation) this.clear(message(reason))
        }
      }, 60000)
    },
    refresh() {
      if (!this.visible || this.data.busy) return
      if (!configured) return this.clear(unavailable)
      return this.load(grades && this.data.enabled, this.data.examTerm)
    },
    chooseGrades(event) {
      if (!grades || !this.visible || !this.data.eligible) return
      if (event.detail.value === true) {
        if (!this.data.busy && !this.data.enabled) return this.load(true)
      } else {
        // 关掉时立即丢弃结果和在途请求，不主动重新登录。
        this.clear('', true)
        this.setData({ eligible: true })
        this.watch(this.generation)
      }
    },
    async load(enabled, examTerm = '') {
      if (!this.visible || (this.data.busy && !this.data.showCurrent)) return
      this.clear('', true)
      const generation = this.generation
      const active = () => this.visible && generation === this.generation
      this.setData({ busy: true, eligible: enabled, enabled, showCurrent: !!examTerm })
      try {
        checkAccess()
        const current = this.session || await login(active)
        if (!active()) return
        this.session = current
        if (grades && !enabled) {
          const status = await this.session('status')
          if (!active()) return
          this.grant = grant(status)
          if (!status.scopes.includes(key)) throw 'insufficient_scope'
          this.setData({ busy: false, eligible: true })
        } else {
          if (grades && !this.grant) throw 'insufficient_scope'
          const [result] = await read(this.session, this.grant, [key], active, examTerm)
          if (!active()) return
          if (!result.item) throw 'insufficient_scope'
          this.grant = result.status
          const { rows = [], ...view } = project(key, result.item, result.availableTerms, examTerm)
          this.rows = rows
          this.setData({ ...view, busy: false, rows: this.filter(rows, view) })
        }
        this.watch(generation)
      } catch (reason) {
        if (active()) this.clear(message(reason))
      }
    },
    filter(rows, view) {
      if (key === 'schedule') return rows.filter(row => row.weeks.includes(view.week))
      if (key === 'exams' && !view.remote) return rows.filter(row => row.term === view.term)
      return rows
    },
    changeWeek(event) {
      const week = this.data.week + Number(event.currentTarget.dataset.step)
      if (!this.rows || !Number.isInteger(week) || week < 1 || week > this.data.last) return
      this.setData({ week, expanded: -1, rows: this.filter(this.rows, { week }) })
    },
    detail(event) {
      const index = Number(event.currentTarget.dataset.index)
      if (!this.data.rows[index]) return
      this.setData({ expanded: this.data.expanded === index ? -1 : index })
    },
    selectTerm(event) {
      if (key !== 'exams' || !this.visible || this.data.busy) return
      const termIndex = Number(event.detail.value)
      const term = this.data.terms[termIndex]
      if (!term || !Number.isInteger(termIndex) || term === this.data.term) return
      if (this.data.remote) return this.load(false, termIndex === 0 ? '' : term)
      this.setData({ term, termIndex, rows: this.filter(this.rows, { term }) })
    },
    currentExams() {
      if (key !== 'exams' || !this.visible || !this.data.showCurrent) return
      // 允许在弱网等待时返回，load 会先令上一请求失效。
      return this.load(false)
    }
  }
}
