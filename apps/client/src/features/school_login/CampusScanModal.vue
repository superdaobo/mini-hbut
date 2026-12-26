<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import TModal from '../../components/templates/TModal.vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import type { Preview } from './scanResult'

const props = defineProps<{
  preview?: Preview
  hint: string
  busy: boolean
  mobile: boolean
}>()
const emit = defineEmits<{
  close: []
  open: []
  copy: []
  paste: [text: string]
  rescan: []
  album: []
  file: [file: File]
}>()
const pasteText = ref('')
const open = computed(() => !!props.preview || props.hint !== undefined)
useModalOverlay(open, () => emit('close'), '.campus-scan-modal')
const onFile = (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('file', file)
}
onBeforeUnmount(() => { pasteText.value = '' })
</script>

<template>
  <TModal visible :title="preview ? '扫码结果' : '扫一扫'" @close="emit('close')">
    <div class="campus-scan-modal">
      <template v-if="preview">
        <strong v-if="preview.kind === 'url'">{{ preview.host }}</strong>
        <p class="scan-content" dir="auto">{{ preview.text }}</p>
        <p v-if="preview.kind === 'url'" class="scan-hint">请核对域名和完整地址，确认可信后再打开。</p>
        <div class="scan-actions">
          <button class="mini-btn" type="button" :disabled="busy" @click="emit('copy')">复制</button>
          <button v-if="preview.kind === 'url'" class="btn-primary" type="button" :disabled="busy" @click="emit('open')">在浏览器中打开</button>
        </div>
      </template>
      <template v-else>
        <button v-if="mobile" class="mini-btn" type="button" :disabled="busy" @click="emit('album')">从相册选择二维码</button>
        <label v-else class="mini-btn scan-file">从相册选择二维码
          <input type="file" accept="image/*" :disabled="busy" aria-label="从相册选择二维码" @change="onFile" />
        </label>
        <form class="scan-paste" @submit.prevent="emit('paste', pasteText)">
          <input v-model="pasteText" type="text" autocomplete="off" spellcheck="false" :disabled="busy"
                 placeholder="粘贴登录链接、网址或文本" aria-label="粘贴登录链接、网址或文本" />
          <button type="submit" class="mini-btn" :disabled="busy || !pasteText.trim()">识别</button>
        </form>
      </template>
      <p v-if="hint" class="scan-hint" role="status">{{ hint }}</p>
      <button v-if="mobile" class="mini-btn" type="button" :disabled="busy" @click="emit('rescan')">重新扫码</button>
    </div>
  </TModal>
</template>

<style scoped>
.campus-scan-modal { display: grid; gap: 12px; overflow-wrap: anywhere; }
.scan-content {
  user-select: text;
  -webkit-user-select: text;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 40vh;
  overflow-y: auto;
  padding: 12px;
  background: rgb(128 148 175 / .12);
  border-radius: 12px;
}
.scan-hint { margin: 4px 0; font-size: 13px; color: var(--text-secondary, #6b7280); word-break: break-all; }
.scan-actions, .scan-paste { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.scan-paste input {
  flex: 1; min-width: 140px; padding: 8px; border-radius: 8px;
  border: 1px solid var(--border-color, #d1d5db); background: transparent; color: inherit;
}
.scan-file { position: relative; overflow: hidden; display: inline-block; }
.scan-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.campus-scan-modal button, .campus-scan-modal label { min-height: 44px; }
</style>
