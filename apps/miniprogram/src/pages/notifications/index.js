const { notices } = require('../../services/public')
const { syncFontSize } = require('../../services/page')

Page({
  data: { notices },
  onShow: syncFontSize
})
