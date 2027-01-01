<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invokeNative } from '../../platform/native'
import { isIOSLike } from '../../platform/runtime'
import { decodeIdentityQrImage } from '../identity/qr/decodeIdentityQrImage'
import type { CameraResult } from '../school_login/scanResult'
import { canShare, createWechatLink } from './wechatLink'
import { pendingWechatPause } from '../../utils/privacy_options'

// 父页面传入登录会话的稳定标识，仅用于切号失效，不显示也不提交。
const props = defineProps<{ accountKey: string }>()
const { busy, ready, view, hint, code, removing, reset, refresh, preview, scan, decide, unlink, resume } = createWechatLink()
const camera = ref<HTMLInputElement>()
const album = ref<HTMLInputElement>()
const ios = isIOSLike()
let picking: { account: string; check?: Promise<void> } | undefined

function reload() {
  if (busy.value) return
  if (!props.accountKey) {
    hint.value = '请先登录 Mini-HBUT。'
    return
  }
  if (!document.hidden) {
    // 部分 WebView 没有 cancel，且 change 可能晚于回前台。先核验，再消费同次选图。
    const check = refresh()
    if (picking) picking.check = check
  }
}
function visibility() {
  if (document.hidden) {
    if (!ready.value) reset()
    code.value = ''
  } else if (!busy.value) reload()
}
watch(() => props.accountKey, () => {
  picking = undefined
  reset()
  reload()
}, { flush: 'sync' })
onMounted(() => {
  reload()
  document.addEventListener('visibilitychange', visibility)
})
onBeforeUnmount(() => {
  picking = undefined
  reset()
  document.removeEventListener('visibilitychange', visibility)
})

function choose(fromAlbum: boolean) {
  if (!ios) {
    picking = { account: props.accountKey }
    const picker = fromAlbum ? album : camera
    picker.value?.click()
    return
  }
  void scan(async () => {
    const result = await invokeNative<CameraResult>(fromAlbum ? 'pick_qr_from_album' : 'scan_qr_code')
    if (result.status === 'cancel') return null
    if (result.status !== 'ok') throw new Error('camera')
    return result.text
  })
}

async function imageSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const request = picking
  if (!file || !request) return
  if (request.check) await request.check
  if (request !== picking || request.account !== props.accountKey) return
  picking = undefined
  if (file.size > 10 * 1024 * 1024) {
    hint.value = '请选择小于 10 MB 的图片。'
    return
  }
  void scan(async () => {
    const decoded = await decodeIdentityQrImage(new Uint8Array(await file.arrayBuffer()), file.type)
    return decoded?.url || ''
  })
}
</script>

<template>
  <section class="wechat-link" aria-label="微信关联">
    <h2>微信关联</h2>
    <p v-if="pendingWechatPause()" role="status">暂停微信读取尚未确认，请联网后刷新状态。</p>
    <p v-else-if="!canShare()">云同步未开启。请在隐私设置中开启同步，再单独同意微信读取。</p>
    <p role="status" aria-live="polite">{{ busy ? '正在核验…' : hint }}</p>
    <template v-if="ready">
      <p>当前校园账号未关联微信。请在微信小程序「我的」选择资料范围，获取配对码。</p>
      <form @submit.prevent="preview">
        <label>同一手机 · 输入或粘贴数字码
          <input v-model="code" inputmode="numeric" autocomplete="off" maxlength="32" placeholder="保留开头的 0" :disabled="busy">
        </label>
        <button class="primary" :disabled="busy || !code.trim()">核对关联信息</button>
      </form>
      <div class="actions">
        <button :disabled="busy" @click="choose(false)">{{ ios ? '扫描二维码' : '拍照扫码' }}</button>
        <button :disabled="busy" @click="choose(true)">从图片识别</button>
      </div>
    </template>
    <input ref="camera" hidden type="file" accept="image/*" capture="environment" @change="imageSelected" @cancel="picking = undefined">
    <input ref="album" hidden type="file" accept="image/*" @change="imageSelected" @cancel="picking = undefined">
    <template v-if="view">
      <h3>{{ view.kind === 'previewed' ? '请确认是你本人的微信' : view.kind === 'linked' ? '已关联微信' : '关联已暂停' }}</h3>
      <dl>
        <dt>校园账号</dt><dd>{{ view.mask }}</dd>
        <dt>关联对象</dt><dd>{{ view.suffix ? '发起配对的微信 · 码尾 ' + view.suffix : '已确认的微信小程序账号' }}</dd>
        <dt>允许只读</dt><dd>{{ view.range }}</dd>
      </dl>
      <template v-if="view.kind === 'previewed'">
        <p>请与本人微信中的配对码和资料范围核对。确认后该微信可直接访问上述资料。请勿确认他人发送的配对码。</p>
        <p>有效至 {{ new Date(view.expires).toLocaleTimeString() }}</p>
        <div class="actions">
          <button @click="decide(false)">拒绝</button>
          <button class="primary" :disabled="!canShare()" @click="decide(true)">确认关联</button>
        </div>
      </template>
      <template v-else-if="removing">
        <p>解除后，该微信将无法继续访问这些资料。确定解除吗？</p>
        <div class="actions">
          <button @click="removing = false">保留关联</button>
          <button class="danger" @click="unlink">确认解除</button>
        </div>
      </template>
      <template v-else>
        <button v-if="view.kind === 'paused'" class="primary" :disabled="!canShare()" @click="resume">
          同意恢复上述只读权限
        </button>
        <p>如需更换微信或校园账号，请先解除原关联。</p>
        <button @click="removing = true">解除关联</button>
      </template>
    </template>
    <button v-if="accountKey && !busy && view?.kind !== 'previewed'" @click="reload">刷新状态</button>
  </section>
</template>

<style scoped>
.wechat-link { text-align: left; line-height: 1.55; overflow-wrap: anywhere; padding: 16px; }
h2, h3, p { margin: 0 0 12px; }
p:empty { display: none; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 18px; }
dt { opacity: .78; }
dd { margin: 0; font-weight: 600; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; }
button, input:not([hidden]) {
  display: block;
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  margin-top: 10px;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid currentColor;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  font: inherit;
}
.actions button { width: auto; }
.primary { background: #0066cc; color: white; border-color: transparent; }
.danger { color: var(--color-danger, #c43228); }
button:disabled { opacity: .55; }
</style>
