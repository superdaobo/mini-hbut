const { notices } = require('../../services/public')
const { readKeys } = require('../../services/reading')
const { syncFontSize } = require('../../services/page')

Page({
  data: { notices },
  onShow() {
    syncFontSize.call(this)
    const keys = readKeys()
    this.setData({ read: notices.map(item => keys.includes(item.key)) })
  }
})
