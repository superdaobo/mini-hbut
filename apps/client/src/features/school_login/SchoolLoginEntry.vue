<script setup lang="ts">
// 正式入口：设置 → 登录与安全、应用中心。只接 school-login，不混用旧 identity 码。
//
// 三种方式把测试网页的二维码交给 App：拍照 / 选图片识别（Rust 本地解码，图片不出本机）、粘贴登录链接。
// 网页上的「在本机打开 Mini-HBUT」按钮走深链，不经过这里。解析成功后交给 schoolLoginStore 弹出确认。

import { onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { isTauriRuntime } from '../../platform/native'
import { isMobileLike } from '../../platform/runtime'

import { decodeIdentityQrImage } from '../identity/qr/decodeIdentityQrImage'
const props = defineProps<{ quick?: boolean }>()
const camera = ref<HTMLInputElement>()
const startScan = () => {
  if (!busy.value) camera.value?.click()
}

const supported = isTauriRuntime()
const mobile = isMobileLike()
let scanVersion = 0
const pasteText = ref('')
const busy = ref(false)
const hint = ref('')
const reset = () => { scanVersion += 1; pasteText.value = ''; busy.value = false; hint.value = '' }
const handleToggle = (e: Event) => { if (!(e.target as HTMLDetailsElement).open) reset() }
onBeforeUnmount(reset)
onDeactivated(reset)
watch(hint, async message => {
  if (!props.quick || !message || busy.value) return
  const { showToast } = await import('../../utils/toast')
  if (hint.value === message) showToast(message)
})

const submitText = async (raw: string) => {
  const version = scanVersion
  // 首页只在识别到内容后才加载登录确认组件。
  const { openSchoolLogin, parseSchoolLoginText } = await import('./schoolLoginStore')
  if (version !== scanVersion) return
  const request = parseSchoolLoginText(raw)
  pasteText.value = ''
  if (!request) {
    hint.value = '这不是 Mini-HBUT 校园应用登录码，请返回原网页重新获取二维码'
    return
  }
  hint.value = ''
  const { ensureSchoolLoginOverlayMounted } = await import('./overlayHost')
  if (version !== scanVersion) return
  ensureSchoolLoginOverlayMounted()
  void openSchoolLogin(request)
}

const handleFile = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  if (file.size > 10 * 1024 * 1024) {
    hint.value = '图片太大（超过 10MB）'
    return
  }
  const version = ++scanVersion
  busy.value = true
  hint.value = '正在识别…'
  try {
    const decoded = await decodeIdentityQrImage(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png')
    if (version !== scanVersion) return
    if (!decoded) {
      hint.value = '没有在图片里找到二维码'
      return
    }
    await submitText(decoded.url)
  } catch {
    if (version === scanVersion) hint.value = '无法读取此图片，请再试或粘贴链接'
  } finally {
    if (version === scanVersion) busy.value = false
  }
}

const handlePaste = (): void => {
  if (pasteText.value.trim()) submitText(pasteText.value)
}
</script>

<template>
  <template v-if="quick && supported && mobile">
    <slot :scan="startScan" :busy="busy" />
    <input ref="camera" hidden type="file" accept="image/*" capture="environment" @change="handleFile" />
  </template>
  <details v-else-if="supported && !quick" class="school-login-entry" data-testid="campus-app-qr-entry"
    @toggle="handleToggle">
    <summary class="school-login-entry-title">
      <span class="material-symbols-outlined" aria-hidden="true">qr_code_scanner</span>
      扫码登录校园应用
    </summary>
    <p class="school-login-entry-hint">
      电脑上打开湖工游乐场或其他校园应用，点「用 Mini-HBUT 登录」，再用这里拍摄或选取网页二维码。
      同一部手机则直接点网页中的「在本机打开 Mini-HBUT」。务必核对应用名称，只批准自己发起的登录。
    </p>
    <div class="school-login-entry-actions">
      <label v-if="mobile" class="mini-btn btn-ripple school-login-entry-file">
        拍摄二维码
        <input type="file" accept="image/*" capture="environment" :disabled="busy" aria-label="拍摄二维码" @change="handleFile" />
      </label>
      <label class="mini-btn btn-ripple school-login-entry-file">
        {{ busy ? '识别中…' : '从相册 / 文件选择二维码' }}
        <input type="file" accept="image/*" :disabled="busy" aria-label="选择二维码图片" @change="handleFile" />
      </label>
    </div>
    <div class="school-login-entry-paste">
      <input v-model="pasteText" type="text" inputmode="url" autocomplete="off" spellcheck="false"
        :disabled="busy" placeholder="也可粘贴网页复制的登录链接" aria-label="登录链接" @keyup.enter="handlePaste" />
      <button type="button" class="mini-btn btn-ripple" :disabled="busy || !pasteText.trim()" @click="handlePaste">打开</button>
    </div>
    <p v-if="hint" class="school-login-entry-hint" role="status">{{ hint }}</p>
    <p class="school-login-entry-hint">二维码只在本机识别。扫码不是确认，下一步仍需你明确批准。</p>
  </details>
</template>

<style scoped>
.school-login-entry {
  margin: 12px 0;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--border-color, #d1d5db);
}

.school-login-entry-title {
  margin: 0 0 4px;
  font-weight: 600;
  cursor: pointer;
}
.school-login-entry-title span { vertical-align: middle; margin-right: 4px; font-size: 20px; }

.school-login-entry-hint {
  margin: 4px 0;
  font-size: 13px;
  color: var(--text-secondary, #6b7280);
  word-break: break-all;
}

.school-login-entry-actions {
  margin: 8px 0;
  display: flex; flex-wrap: wrap; gap: 8px;
}

.school-login-entry-file {
  position: relative;
  overflow: hidden;
  display: inline-block;
}

.school-login-entry-file input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.school-login-entry-paste {
  display: flex;
  gap: 8px;
}

.school-login-entry-paste input {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #d1d5db);
  background: transparent;
  color: inherit;
}
</style>
