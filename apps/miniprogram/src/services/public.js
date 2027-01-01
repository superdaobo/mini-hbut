// 仅整理仓库公开的入口和发布说明。链接只供用户主动复制，不预取。
const campus = [
  { name: '湖北工业大学', url: 'https://www.hbut.edu.cn/' },
  { name: '校图书馆', url: 'https://lib.hbut.edu.cn' }
]

const download = { name: 'Mini-HBUT 下载页', url: 'https://hbut.6661111.xyz/#download' }
const repository = 'https://github.com/superdaobo/mini-hbut'

const notices = [
  {
    version: '1.5.1',
    updatedAt: '2027-01-01',
    title: '首页新增扫码入口',
    summary: '打开 Mini-HBUT App，在首页通知图标旁就能找到扫码入口。',
    detail: '在 iOS 上，扫码时可以识别整个画面。如果画面里有多个码，还可以选择要打开的那个。'
  },
  {
    version: '1.5.0',
    updatedAt: '2026-12-16',
    title: '按空闲时段找教室',
    summary: '在 App 首页找出本周空档，再查询这段时间能用的空教室。',
    detail: '可以按日期或教学周查找，也可以按连续节次和楼栋筛选。断网或结果过期时，App 会撤下旧结果。'
  },
  {
    version: '1.4.15',
    updatedAt: '2026-12-07',
    title: '推荐应用出现在首页',
    summary: 'App 首页增加了「推荐应用」，也可以进入独立的应用中心。',
    detail: '应用可以在独立窗口中打开。不同账号在应用中的本地数据分开保存。'
  }
].map(item => ({
  ...item,
  key: 'v' + item.version,
  kind: 'list',
  kindLabel: '公告',
  source: 'Mini-HBUT v' + item.version + ' 更新说明',
  url: repository + '/blob/4fd3c025b827092d69847f27f9da460b02013c97/RELEASE_v' + item.version + '.md'
}))

module.exports = { campus, download, notices }
