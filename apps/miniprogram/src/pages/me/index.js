const { download } = require('../../services/public')
const { syncFontSize, copyLink } = require('../../services/page')

Page({
  data: { links: [download] },
  onShow: syncFontSize,
  copyLink
})
