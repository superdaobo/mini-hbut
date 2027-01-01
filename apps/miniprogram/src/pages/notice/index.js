const { notices } = require('../../services/public')
const { syncFontSize, copyLink } = require('../../services/page')

Page({
  data: { notice: null, links: [] },
  onLoad(options) {
    const notice = notices.find(item => item.key === options.key)
    if (notice) this.setData({ notice, links: [notice] })
  },
  onShow: syncFontSize,
  copyLink
})
