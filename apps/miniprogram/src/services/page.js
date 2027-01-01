// 从微信设置返回时重新计算字号。旧基础库保留可读的正文字号。
function syncFontSize() {
  const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {}
  const size = info.fontSizeScaleFactor > 0
    ? Math.round(17 * info.fontSizeScaleFactor)
    : info.fontSizeSetting
  this.setData({ fontSize: Number.isFinite(size) ? Math.max(17, size) : 17 })
}

// 只从页面已展示的公开条目取值，路由参数不能直接写入剪贴板。
function copyLink(event) {
  const { links } = this.data
  const link = links[event.currentTarget.dataset.index]
  if (!link || !link.url) return
  this.setData({ manualUrl: '' })
  wx.setClipboardData({
    data: link.url,
    fail: () => this.setData({ manualUrl: link.url })
  })
}

module.exports = { syncFontSize, copyLink }
