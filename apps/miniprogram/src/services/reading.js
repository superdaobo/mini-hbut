const { notices } = require('./public')
const storageKey = 'public-notices-read-v1'
let memory = []

// 只允许保存公开发布说明的版本号。存储不可用时本次仍可阅读。
function readKeys() {
  try {
    const saved = wx.getStorageSync(storageKey)
    if (Array.isArray(saved)) {
      memory = notices.map(item => item.key).filter(key => memory.includes(key) || saved.includes(key))
    }
  } catch {}
  return memory
}

function markRead(key) {
  if (!notices.some(item => item.key === key) || readKeys().includes(key)) return
  memory = memory.concat(key)
  try { wx.setStorageSync(storageKey, memory) } catch {}
}

module.exports = { readKeys, markRead }
