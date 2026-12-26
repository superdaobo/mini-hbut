<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onDeactivated, ref } from 'vue'
import { isTauriRuntime, invokeNative } from '../../platform/native'
import { isIOSLike, isMobileLike } from '../../platform/runtime'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { classifyScan, type CameraResult, type Preview } from './scanResult'

const TModal = defineAsyncComponent(() => import('../../components/templates/TModal.vue'))
const props = defineProps<{ quick?: boolean }>()
const supported = isTauriRuntime()
const mobile = isMobileLike()
const live = supported && isIOSLike()
const camera = ref<HTMLInputElement>()
const albumInput = ref<HTMLInputElement>()
const pasteText = ref('')
const busy = ref(false)
const hint = ref('')
const preview = ref<Preview>()
const fallback = ref(false)
let scanVersion = 0

const reset = () => {
  scanVersion++
  pasteText.value = ''
  busy.value = false
  hint.value = ''
  preview.value = undefined
  fallback.value = false
}
const handleToggle = (e: Event) => { if (!(e.target as HTMLDetailsElement).open) reset() }
onBeforeUnmount(reset)
onDeactivated(reset)
const modal = computed(() => !!preview.value || fallback.value)
useModalOverlay(modal, reset, '.scan-result')

function showOptions(message = '') {
  hint.value = message
  fallback.value = true
}

async function submitText(raw: string, version: number) {
  const result = classifyScan(raw)
  pasteText.value = ''
  hint.value = ''
  if (result.kind === 'invalid') return showOptions('无法使用此二维码，请重新扫码或刷新登录网页。')
  if (result.kind !== 'login') {
    fallback.value = false
    preview.value = result
    return
  }
  // 只有校园登录码交给原确认窗口，扫码始终作为外部请求，不走已记住应用的静默批准。
  const [{ openSchoolLogin }, { ensureSchoolLoginOverlayMounted }] = await Promise.all([
    import('./schoolLoginStore'), import('./overlayHost')
  ])
  if (version !== scanVersion) return
  fallback.value = false
  ensureSchoolLoginOverlayMounted()
  await openSchoolLogin(result.request)
}

async function runScan(source: () => Promise<CameraResult>) {
  if (busy.value) return
  const version = ++scanVersion
  busy.value = true
  hint.value = ''
  preview.value = undefined
  try {
    const result = await source()
    if (version !== scanVersion || result.status === 'cancel') return
    if (result.status === 'ok') await submitText(result.text, version)
    else if (result.status === 'more') showOptions()
    else showOptions(result.status === 'notFound'
      ? '没有在图片里找到二维码'
      : result.status === 'denied'
        ? '相机权限未开启。可在系统设置中允许相机访问，或使用相册。'
        : '暂时无法使用相机，请选择图片或粘贴链接。')
  } catch {
    if (version === scanVersion) showOptions('识别未完成，请重试或使用其他方式。')
  } finally {
    if (version === scanVersion) busy.value = false
  }
}

function startScan() {
  if (busy.value) return
  reset()
  if (live) void runScan(() => invokeNative<CameraResult>('scan_qr_code'))
  else if (mobile) camera.value?.click()
  else showOptions()
}

function startAlbum() {
  if (busy.value) return
  if (live) {
    void runScan(() => invokeNative<CameraResult>('pick_qr_from_album'))
    return
  }
  albumInput.value?.click()
}

function handleFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  if (file.size > 10 * 1024 * 1024) return showOptions('图片太大（超过 10MB）')
  void runScan(async () => {
    const { decodeIdentityQrImage } = await import('../identity/qr/decodeIdentityQrImage')
    const result = await decodeIdentityQrImage(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png')
    return { status: 'ok', text: result?.url || '' }
  })
}

function handlePaste() {
  const text = pasteText.value.trim()
  if (text) void runScan(async () => ({ status: 'ok', text }))
}

async function usePreview(open: boolean) {
  const value = preview.value
  if (!value || busy.value) return
  const version = scanVersion
  busy.value = true
  try {
    const action = open && value.kind === 'url'
      ? (await import('../../utils/external_link')).openExternal
      : (await import('../../utils/copy_text')).copyTextWithFallback
    if (version !== scanVersion) return
    const ok = await action(value.text)
    if (version !== scanVersion) return
    if (open && ok) reset()
    else hint.value = ok ? '已复制' : '操作失败，请重试'
  } catch {
    if (version === scanVersion) hint.value = '操作失败，请重试'
  } finally {
    if (version === scanVersion) busy.value = false
  }
}
</script>

<template>
  <template v-if="quick && supported && mobile">
    <slot :scan="startScan" :busy="busy" />
  </template>
  <details v-else-if="supported && !quick" class="school-login-entry" data-testid="campus-app-qr-entry"
           @toggle="handleToggle">
    <summary class="school-login-entry-title">
      <span class="material-symbols-outlined" aria-hidden="true">qr_code_scanner</span>
      扫码登录校园应用
    </summary>
    <p class="school-login-entry-hint">支持校园应用登录码、网址和文本。识别在本机完成，登录仍需你明确批准。</p>
    <div class="school-login-entry-actions">
      <button v-if="mobile" type="button" class="mini-btn btn-ripple" :disabled="busy" @click="startScan">
        {{ live ? '实时扫一扫' : '拍摄二维码' }}
      </button>
      <label class="mini-btn btn-ripple school-login-entry-file">
        从相册 / 文件选择二维码
        <input type="file" accept="image/*" :disabled="busy" aria-label="选择二维码图片" @change="handleFile" />
      </label>
    </div>
    <div class="school-login-entry-paste">
      <input v-model="pasteText" type="text" autocomplete="off" spellcheck="false" :disabled="busy"
             placeholder="粘贴登录链接、网址或文本" aria-label="粘贴登录链接、网址或文本" @keyup.enter="handlePaste" />
      <button type="button" class="mini-btn btn-ripple" :disabled="busy || !pasteText.trim()" @click="handlePaste">识别</button>
    </div>
  </details>
  <template v-if="supported && mobile && !live">
    <input ref="camera" hidden type="file" accept="image/*" capture="environment" aria-label="拍摄二维码" @change="handleFile" />
    <input ref="albumInput" hidden type="file" accept="image/*" aria-label="从相册选择二维码" @change="handleFile" />
  </template>
  <TModal v-if="modal" visible :title="preview ? '扫码结果' : '扫一扫'" @close="reset">
    <div class="scan-result">
      <template v-if="preview">
        <strong v-if="preview.kind === 'url'">{{ preview.host }}</strong>
        <p class="scan-content" dir="auto">{{ preview.text }}</p>
        <p v-if="preview.kind === 'url'" class="school-login-entry-hint">请核对域名和完整地址，确认可信后再打开。</p>
        <div class="school-login-entry-actions">
          <button class="mini-btn" type="button" :disabled="busy" @click="usePreview(false)">复制</button>
          <button v-if="preview.kind === 'url'" class="btn-primary" type="button" :disabled="busy" @click="usePreview(true)">在浏览器中打开</button>
        </div>
      </template>
      <template v-else>
        <button v-if="mobile" class="mini-btn" type="button" :disabled="busy" @click="startAlbum">从相册选择二维码</button>
        <label v-else class="mini-btn school-login-entry-file">从相册选择二维码
          <input type="file" accept="image/*" :disabled="busy" aria-label="从相册选择二维码" @change="handleFile" />
        </label>
        <div class="school-login-entry-paste">
          <input v-model="pasteText" type="text" autocomplete="off" spellcheck="false" :disabled="busy"
                 placeholder="粘贴登录链接、网址或文本" aria-label="粘贴登录链接、网址或文本" @keyup.enter="handlePaste" />
          <button type="button" class="mini-btn" :disabled="busy || !pasteText.trim()" @click="handlePaste">识别</button>
        </div>
      </template>
      <p v-if="hint" class="school-login-entry-hint" role="status">{{ hint }}</p>
      <button v-if="mobile" class="mini-btn" type="button" :disabled="busy" @click="startScan">重新扫码</button>
    </div>
  </TModal>
</template>

<style scoped>
.scan-result { display: grid; gap: 12px; overflow-wrap: anywhere; }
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
.scan-result button, .scan-result label { min-height: 44px; }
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
