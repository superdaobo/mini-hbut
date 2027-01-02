const { campus, notices } = require('../../services/public')
const { syncFontSize, copyLink } = require('../../services/page')

Page({
  data: { links: campus, featured: notices[0] },
  onShow: syncFontSize,
  copyLink
})
