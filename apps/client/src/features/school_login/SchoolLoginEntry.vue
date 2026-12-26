<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onDeactivated, ref } from 'vue'
import { useCampusScan } from './useCampusScan'

const CampusScanModal = defineAsyncComponent(() => import('./CampusScanModal.vue'))
const { supported, mobile, live, busy, hint, preview, modalOpen, startLiveOrCallback, startAlbum, scanImageFile, handlePaste, usePreview, reset } = useCampusScan()
const pasteText = ref('')
const camera = ref<HTMLInputElement>()
const albumInput = ref<HTMLInputElement>()
const clickScan = () => startLiveOrCallback(() => camera.value?.click())
const clickAlbum = () => {
  const mode = startAlbum()
  if (mode === 'native-input') albumInput.value?.click()
}
const handleToggle = (e: Event) => { if (!(e.target as HTMLDetailsElement).open) reset() }
const onFile = (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  void scanImageFile(file)
}
const onPaste = () => {
  if (pasteText.value.trim()) {
    handlePaste(pasteText.value)
    pasteText.value = ''
  }
}
onBeforeUnmount(reset)
onDeactivated(reset)
</script>

<template>
  <details v-if="supported" class="school-login-entry" data-testid="campus-app-qr-entry" @toggle="handleToggle">
    <summary class="school-login-entry-title">
      <span class="material-symbols-outlined" aria-hidden="true">qr_code_scanner</span>
      扫码登录校园应用
    </summary>
    <p class="school-login-entry-hint">支持校园应用登录码、网址和文本。识别在本机完成，登录仍需你明确批准。</p>
    <div class="school-login-entry-actions">
      <button v-if="mobile" type="button" class="mini-btn btn-ripple" :disabled="busy" @click="clickScan">
        {{ live ? '实时扫一扫' : '拍摄二维码' }}
      </button>
      <label class="mini-btn btn-ripple school-login-entry-file">
        从相册 / 文件选择二维码
        <input type="file" accept="image/*" :disabled="busy" aria-label="选择二维码图片" @change="onFile" />
      </label>
    </div>
    <div class="school-login-entry-paste">
      <input v-model="pasteText" type="text" autocomplete="off" spellcheck="false" :disabled="busy"
             placeholder="粘贴登录链接、网址或文本" aria-label="粘贴登录链接、网址或文本" @keyup.enter="onPaste" />
      <button type="button" class="mini-btn btn-ripple" :disabled="busy || !pasteText.trim()" @click="onPaste">识别</button>
    </div>
  </details>
  <input v-if="mobile" ref="camera" hidden type="file" accept="image/*" capture="environment" aria-label="拍摄二维码" @change="onFile" />
  <input v-if="mobile" ref="albumInput" hidden type="file" accept="image/*" aria-label="从相册选择二维码" @change="onFile" />
  <CampusScanModal v-if="modalOpen" :preview="preview" :hint="hint || ''" :busy="busy" :mobile="mobile"
                   @close="reset" @open="usePreview(true)" @copy="usePreview(false)"
                   @paste="handlePaste" @rescan="clickScan" @album="clickAlbum" @file="scanImageFile" />
</template>

<style scoped>
.school-login-entry {
  margin: 12px 0;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--border-color, #d1d5db);
}
.school-login-entry-title { margin: 0 0 4px; font-weight: 600; cursor: pointer; }
.school-login-entry-title span { vertical-align: middle; margin-right: 4px; font-size: 20px; }
.school-login-entry-hint { margin: 4px 0; font-size: 13px; color: var(--text-secondary, #6b7280); word-break: break-all; }
.school-login-entry-actions { margin: 8px 0; display: flex; flex-wrap: wrap; gap: 8px; }
.school-login-entry-file { position: relative; overflow: hidden; display: inline-block; }
.school-login-entry-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.school-login-entry-paste { display: flex; gap: 8px; }
.school-login-entry-paste input {
  flex: 1; min-width: 0; padding: 6px 8px; border-radius: 8px;
  border: 1px solid var(--border-color, #d1d5db); background: transparent; color: inherit;
}
</style>
