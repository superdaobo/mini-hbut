const { notices } = require('../../services/public')
const { markRead } = require('../../services/reading')
const { syncFontSize, copyLink } = require('../../services/page')

Page({
  data: { notice: null, links: [] },
  onLoad(options) {
    const notice = notices.find(item => item.key === options.key)
    if (notice) {
      this.setData({ notice, links: [notice] })
      markRead(notice.key)
    }
  },
  onShow: syncFontSize,
  copyLink
})
