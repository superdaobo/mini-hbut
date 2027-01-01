// 只打包生成矩阵所需的模块，不引入 Node 的图像、文件或网络接口。
const { create } = require('qrcode/lib/core/qrcode')

module.exports = function paint(canvas, code) {
  // 配对串为可打印 ASCII，直接传字节，兼容没有 TextEncoder 的基础库。
  const data = Uint8Array.from(code, value => value.charCodeAt(0))
  const { modules } = create([{ data, mode: 'byte' }])
  const size = (modules.size + 8) * 8
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, size, size)
  context.fillStyle = '#000'
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (modules.get(y, x)) context.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8)
    }
  }
}
