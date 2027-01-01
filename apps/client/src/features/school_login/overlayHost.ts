// src/features/school_login/overlayHost.ts
//
// goal-20：按需把「用 Mini-HBUT 登录」确认弹窗挂到 document.body（独立的小 Vue 应用）。
// 不放进 App.vue：App.vue 已在 god-files 上限边缘，且弹窗状态全在 schoolLoginStore，
// 不依赖 App 的插件 / 路由。首次收到登录请求（深链或设置页入口）时挂载一次，之后复用。

import { createApp } from 'vue'

import { showToast } from '../../utils/toast'
import { closeSchoolLogin } from './schoolLoginStore'

let mounted = false
let loading = false

export const ensureSchoolLoginOverlayMounted = (): void => {
  if (mounted || loading || typeof document === 'undefined' || !document.body) return
  // 首次需要确认时与详情请求并行加载，首页和官网离线演示无需预载原生授权视图。
  loading = true
  const host = document.createElement('div')
  host.id = 'school-login-overlay-root'
  void import('./SchoolLoginOverlay.vue').then(({ default: component }) => {
    document.body.appendChild(host)
    createApp(component).mount(host)
    mounted = true
  }).catch(() => {
    host.remove()
    closeSchoolLogin()
    showToast('无法打开授权卡，请手动重试', 'error')
  }).finally(() => {
    loading = false
  })
}
