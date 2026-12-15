// 仅用本地构造的模块验证浏览器预检，运行环境同 home_smoke.mjs。
import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectModuleLayout } from './module_visual.mjs'

const palette = '<style>body { background: #fff; color: #124 } @media (prefers-color-scheme: dark) { body { background: #124; color: #fff } }</style>'
const preview = html => {
  const entry = 'tools/入口.html'
  const assets = new Map([[entry, Buffer.from('<!doctype html><meta charset="utf-8">' + html)]])
  return inspectModuleLayout({ assets, entry })
}

test('可以预览包内子目录，四种组合均需渲染', async () => {
  const reports = await preview(palette + '<main><button>查看</button></main>')
  assert.equal(reports.length, 2)
  assert.match(reports[0], /320×568/)
  assert.match(reports[1], /390×844/)
})

test('首次加载可识别小屏横向溢出和无名称按钮', async () => {
  await assert.rejects(preview(palette + '<main style="width:550px">选课<button></button></main>'),
    error => error.message.includes('横向溢出') && error.message.includes('无障碍名称'))
})

test('缺失静态文件和外部请求不能通过离线预检', async () => {
  await assert.rejects(preview(palette + '<main>资料<img src="./missing.png"><img src="https://absent.invalid/p.png"></main>'),
    error => error.message.includes('missing.png') && error.message.includes('报错'))
})

test('只有浅色样式的页面不能通过双主题预检', async () => {
  await assert.rejects(preview('<main>选课</main>'), /未检测到主区域的深浅色变化/)
})

test('脚本申请全局弹窗时阻止显示并提示原因', async () => {
  await assert.rejects(preview(palette + '<main>选课</main><script>alert(1)</script>'), /弹窗|全局对话框/)
})
