<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  Globe,
  Layers,
  Paperclip,
  Sparkles,
  Square,
  UploadCloud,
  Volume2,
  VolumeX,
  X
} from 'lucide-vue-next'
import {
  AI_AUTO_FILE_THRESHOLD,
  AI_CONTEXT_WINDOW_TURNS,
  AI_SAFE_MAX_CHARS,
  AI_UPLOAD_ACCEPT,
  MODEL_DESC_MAP
} from './chat-model.js'

interface ModelOption {
  label: string
  value: string
}

interface AttachmentState {
  name: string
  url: string
  converted?: boolean
  charCount?: number
  warning?: string
}

const props = defineProps<{
  modelValue: string
  disabled: boolean
  isRunning: boolean
  uploading: boolean
  selectedModel: string
  modelOptions: ModelOption[]
  networkMode: 'direct' | 'web'
  enableAudio: boolean
  attachment: AttachmentState | null
  turnCount: number
  placeholder: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:selectedModel': [value: string]
  'update:networkMode': [value: 'direct' | 'web']
  'update:enableAudio': [value: boolean]
  send: []
  stop: []
  uploadFiles: [files: File[]]
  removeAttachment: []
  compactMemory: []
  focus: []
  blur: []
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const modelMenuRef = ref<HTMLElement | null>(null)
const modelMenuOpen = ref(false)
const isDragging = ref(false)
let dragDepth = 0

const currentModelLabel = computed(() => {
  const found = props.modelOptions.find((m) => m.value === props.selectedModel)
  return found?.label || props.selectedModel || 'Qwen-Max'
})

const canSend = computed(() => {
  if (props.disabled || props.uploading) return false
  return Boolean(props.modelValue.trim() || props.attachment)
})

const inputCharCount = computed(() => props.modelValue.trim().length)
const willAutoPackLongText = computed(
  () => !props.attachment && inputCharCount.value >= AI_AUTO_FILE_THRESHOLD
)
const isInputOverSafeLimit = computed(
  () => !props.attachment && inputCharCount.value > AI_SAFE_MAX_CHARS
)

const displayTurns = computed(() => Math.min(props.turnCount, AI_CONTEXT_WINDOW_TURNS))
const showCompactHint = computed(() => props.turnCount >= 3)
const isMemoryAtWindow = computed(() => props.turnCount >= AI_CONTEXT_WINDOW_TURNS)

const autoResize = () => {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  const next = Math.min(220, Math.max(44, el.scrollHeight))
  el.style.height = `${next}px`
}

watch(
  () => props.modelValue,
  () => {
    nextTick(autoResize)
  }
)

const onInput = (event: Event) => {
  const val = (event.target as HTMLTextAreaElement).value
  emit('update:modelValue', val)
}

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (props.isRunning) return
    if (canSend.value) emit('send')
  }
}

const pickModel = (value: string) => {
  emit('update:selectedModel', value)
  modelMenuOpen.value = false
}

const toggleNetwork = () => {
  emit('update:networkMode', props.networkMode === 'web' ? 'direct' : 'web')
}

const toggleAudio = () => {
  emit('update:enableAudio', !props.enableAudio)
}

const triggerFilePicker = () => {
  if (props.disabled || props.uploading) return
  fileInputRef.value?.click()
}

const onFileInputChange = (event: Event) => {
  const input = event.target as HTMLInputElement
  const files = input.files ? Array.from(input.files) : []
  if (files.length) emit('uploadFiles', files)
  input.value = ''
}

const onDragEnter = (event: DragEvent) => {
  if (!event.dataTransfer?.types?.includes('Files')) return
  dragDepth += 1
  isDragging.value = true
}

const onDragOver = (event: DragEvent) => {
  if (!event.dataTransfer?.types?.includes('Files')) return
  event.preventDefault()
}

const onDragLeave = () => {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) isDragging.value = false
}

const onDrop = (event: DragEvent) => {
  event.preventDefault()
  dragDepth = 0
  isDragging.value = false
  const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (files.length) emit('uploadFiles', files)
}

const handleDocumentClick = (event: MouseEvent) => {
  if (!modelMenuOpen.value) return
  const target = event.target as Node | null
  if (modelMenuRef.value && target && !modelMenuRef.value.contains(target)) {
    modelMenuOpen.value = false
  }
}

onMounted(() => {
  autoResize()
  document.addEventListener('click', handleDocumentClick)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
})

defineExpose({
  focus: () => textareaRef.value?.focus()
})
</script>

<template>
  <div
    class="cdx-composer-shell"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop="onDrop"
  >
    <div
      class="cdx-composer"
      :class="{
        'is-dragging': isDragging,
        'is-disabled': disabled
      }"
    >
      <!-- 拖拽文件蒙层 -->
      <div v-if="isDragging" class="cdx-drop-overlay" aria-hidden="true">
        <UploadCloud :size="20" />
        <span>松开上传文档、代码或表格文件</span>
      </div>

      <!-- 附件或长文本提示条 -->
      <div v-if="attachment || willAutoPackLongText" class="cdx-attach-strip">
        <div v-if="attachment" class="cdx-attach-chip">
          <FileText :size="14" class="cdx-attach-icon" />
          <span class="cdx-attach-name" :title="attachment.name">{{ attachment.name }}</span>
          <span v-if="attachment.converted" class="cdx-attach-tag">已转文本</span>
          <span v-if="attachment.charCount" class="cdx-attach-meta">
            {{ attachment.charCount.toLocaleString() }} 字
          </span>
          <button
            type="button"
            class="cdx-attach-remove"
            title="移除附件"
            aria-label="移除附件"
            @click="emit('removeAttachment')"
          >
            <X :size="12" />
          </button>
        </div>

        <div v-else-if="willAutoPackLongText" class="cdx-attach-chip is-info">
          <Sparkles :size="13" class="cdx-attach-icon" />
          <span>长文本 {{ inputCharCount.toLocaleString() }} 字 · 发送时自动打包为文档提速直读</span>
        </div>

        <div v-if="attachment?.warning || isInputOverSafeLimit" class="cdx-attach-warn">
          <AlertTriangle :size="13" />
          <span>
            {{
              attachment?.warning ||
              '输入超过 3.5 万字，服务端可能截断末尾内容，建议分段或精简后发送'
            }}
          </span>
        </div>
      </div>

      <!-- 主多行输入区 -->
      <textarea
        ref="textareaRef"
        :value="modelValue"
        class="cdx-textarea"
        rows="1"
        :placeholder="placeholder"
        :disabled="disabled"
        @input="onInput"
        @keydown="onKeydown"
        @focus="emit('focus')"
        @blur="emit('blur')"
      ></textarea>

      <!-- 底部工具栏 -->
      <div class="cdx-composer-bar">
        <div class="cdx-bar-left">
          <!-- 模型选择器 -->
          <div ref="modelMenuRef" class="cdx-model-wrap">
            <button
              type="button"
              class="cdx-pill cdx-model-trigger"
              :aria-expanded="modelMenuOpen"
              :disabled="disabled"
              @click.stop="modelMenuOpen = !modelMenuOpen"
            >
              <span class="cdx-model-label">{{ currentModelLabel }}</span>
              <ChevronDown :size="13" class="cdx-chevron" :class="{ open: modelMenuOpen }" />
            </button>

            <Transition name="cdx-pop">
              <div v-if="modelMenuOpen" class="cdx-model-menu" role="listbox">
                <button
                  v-for="opt in modelOptions"
                  :key="opt.value"
                  type="button"
                  class="cdx-model-opt"
                  :class="{ active: opt.value === selectedModel }"
                  role="option"
                  :aria-selected="opt.value === selectedModel"
                  @click="pickModel(opt.value)"
                >
                  <div class="cdx-model-opt-main">
                    <span class="cdx-model-opt-name">{{ opt.label }}</span>
                    <span class="cdx-model-opt-desc">
                      {{ MODEL_DESC_MAP[opt.value] || '校园助手模型' }}
                    </span>
                  </div>
                  <Check v-if="opt.value === selectedModel" :size="14" class="cdx-model-check" />
                </button>
              </div>
            </Transition>
          </div>

          <!-- 直连 / 联网切换 -->
          <button
            type="button"
            class="cdx-pill"
            :class="{ 'is-active': networkMode === 'web' }"
            :disabled="disabled"
            :title="
              networkMode === 'web'
                ? '已开启联网检索（可查实时资讯，响应稍慢）'
                : '当前极速直连模式（点击开启联网检索）'
            "
            @click="toggleNetwork"
          >
            <Globe :size="13" />
            <span>{{ networkMode === 'web' ? '联网' : '直连' }}</span>
          </button>

          <!-- 附件按钮 -->
          <input
            ref="fileInputRef"
            type="file"
            multiple
            :accept="AI_UPLOAD_ACCEPT"
            class="cdx-hidden-input"
            @change="onFileInputChange"
          />
          <button
            type="button"
            class="cdx-icon-pill"
            :class="{ 'is-busy': uploading }"
            :disabled="disabled || uploading"
            title="上传文件（支持 PDF / Word / Excel / PPT / 代码与多份文本合并）"
            aria-label="上传文件"
            @click="triggerFilePicker"
          >
            <Paperclip :size="15" />
          </button>

          <!-- 语音播报开关 -->
          <button
            type="button"
            class="cdx-icon-pill"
            :class="{ 'is-muted': !enableAudio }"
            :disabled="disabled"
            :title="enableAudio ? '已开启回答语音（点击关闭）' : '已关闭回答语音（点击开启）'"
            aria-label="切换语音朗读"
            @click="toggleAudio"
          >
            <Volume2 v-if="enableAudio" :size="15" />
            <VolumeX v-else :size="15" />
          </button>

          <!-- 上下文 5 轮滑窗提示 & 整理记忆 -->
          <button
            v-if="turnCount > 0"
            type="button"
            class="cdx-pill cdx-memory-pill"
            :class="{ 'is-warn': isMemoryAtWindow, 'is-clickable': showCompactHint && !isRunning }"
            :disabled="!showCompactHint || disabled || isRunning"
            :title="
              showCompactHint
                ? `当前已聊 ${turnCount} 轮（上游保留最近 ${AI_CONTEXT_WINDOW_TURNS} 轮）。点击一键整理记忆`
                : `上下文记忆：最近 ${displayTurns}/${AI_CONTEXT_WINDOW_TURNS} 轮`
            "
            @click="showCompactHint && !isRunning && emit('compactMemory')"
          >
            <Layers :size="12" />
            <span>{{ displayTurns }}/{{ AI_CONTEXT_WINDOW_TURNS }} 轮</span>
            <span v-if="showCompactHint" class="cdx-compact-tag">整理记忆</span>
          </button>
        </div>

        <div class="cdx-bar-right">
          <button
            v-if="isRunning"
            type="button"
            class="cdx-send-btn is-stop"
            title="停止生成"
            aria-label="停止生成"
            @click="emit('stop')"
          >
            <Square :size="12" fill="currentColor" />
          </button>
          <button
            v-else
            type="button"
            class="cdx-send-btn"
            :disabled="!canSend"
            title="发送 (Enter)"
            aria-label="发送"
            @click="emit('send')"
          >
            <ArrowUp :size="16" :stroke-width="2.4" />
          </button>
        </div>
      </div>
    </div>

    <div class="cdx-composer-footnote">
      <span>支持拖拽文档与代码直读 · Enter 发送，Shift + Enter 换行</span>
    </div>
  </div>
</template>

<style scoped>
.cdx-composer-shell {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 6px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  position: relative;
  z-index: 25;
}

.cdx-composer {
  position: relative;
  border-radius: 20px;
  border: 1px solid var(--cdx-border-strong);
  background: var(--cdx-composer-bg);
  box-shadow: var(--cdx-composer-shadow);
  padding: 10px 12px 8px;
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease,
    background-color 160ms ease;
}

.cdx-composer:focus-within {
  border-color: var(--cdx-border-focus);
  box-shadow: 0 0 0 3px var(--cdx-focus-ring), var(--cdx-composer-shadow);
}

.cdx-composer.is-dragging {
  border-style: dashed;
  border-color: var(--cdx-accent);
}

.cdx-composer.is-disabled {
  opacity: 0.72;
}

.cdx-drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 8;
  border-radius: 19px;
  background: var(--cdx-drop-bg);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--cdx-text);
  font-size: 13px;
  font-weight: 500;
  pointer-events: none;
}

.cdx-attach-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
}

.cdx-attach-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  max-width: 100%;
  padding: 5px 8px 5px 10px;
  border-radius: 10px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface);
  color: var(--cdx-text);
  font-size: 12px;
}

.cdx-attach-chip.is-info {
  color: var(--cdx-text-muted);
  border-style: dashed;
}

.cdx-attach-icon {
  flex-shrink: 0;
  color: var(--cdx-text-muted);
}

.cdx-attach-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  max-width: 260px;
}

.cdx-attach-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--cdx-hover);
  color: var(--cdx-text-muted);
  font-size: 10.5px;
}

.cdx-attach-meta {
  flex-shrink: 0;
  color: var(--cdx-text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.cdx-attach-remove {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--cdx-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cdx-attach-remove:hover {
  background: var(--cdx-hover);
  color: var(--cdx-text);
}

.cdx-attach-warn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--cdx-warn-text);
  padding: 0 2px;
}

.cdx-textarea {
  width: 100%;
  min-height: 44px;
  max-height: 220px;
  padding: 4px 4px 8px;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--cdx-text);
  font-family: inherit;
  font-size: 14.5px;
  line-height: 1.55;
  overflow-y: auto;
}

.cdx-textarea::placeholder {
  color: var(--cdx-text-subtle);
}

.cdx-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
}

.cdx-bar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.cdx-bar-right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.cdx-pill {
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--cdx-border);
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}

.cdx-pill:hover:not(:disabled) {
  background: var(--cdx-hover);
  color: var(--cdx-text);
}

.cdx-pill.is-active {
  background: var(--cdx-accent-soft);
  border-color: var(--cdx-accent-border);
  color: var(--cdx-accent-text);
}

.cdx-pill:disabled {
  cursor: default;
}

.cdx-icon-pill {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--cdx-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.cdx-icon-pill:hover:not(:disabled) {
  background: var(--cdx-hover);
  color: var(--cdx-text);
}

.cdx-icon-pill.is-muted {
  color: var(--cdx-text-subtle);
}

.cdx-icon-pill.is-busy {
  animation: cdxPulse 1.1s ease-in-out infinite;
}

.cdx-model-wrap {
  position: relative;
}

.cdx-model-trigger {
  color: var(--cdx-text);
}

.cdx-model-label {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdx-chevron {
  transition: transform 160ms ease;
}

.cdx-chevron.open {
  transform: rotate(180deg);
}

.cdx-model-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 60;
  min-width: 248px;
  padding: 5px;
  border-radius: 14px;
  border: 1px solid var(--cdx-border-strong);
  background: var(--cdx-popover-bg);
  box-shadow: var(--cdx-popover-shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cdx-model-opt {
  width: 100%;
  border: none;
  border-radius: 9px;
  background: transparent;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.cdx-model-opt:hover {
  background: var(--cdx-hover);
}

.cdx-model-opt.active {
  background: var(--cdx-active);
}

.cdx-model-opt-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cdx-model-opt-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--cdx-text);
}

.cdx-model-opt-desc {
  font-size: 11px;
  color: var(--cdx-text-muted);
}

.cdx-model-check {
  flex-shrink: 0;
  color: var(--cdx-text);
}

.cdx-memory-pill {
  font-variant-numeric: tabular-nums;
}

.cdx-memory-pill.is-warn {
  border-color: var(--cdx-warn-border);
  color: var(--cdx-warn-text);
}

.cdx-compact-tag {
  padding-left: 4px;
  border-left: 1px solid var(--cdx-border);
  font-weight: 600;
  color: var(--cdx-text);
}

.cdx-send-btn {
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 999px;
  background: var(--cdx-send-bg);
  color: var(--cdx-send-fg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    transform 140ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 140ms ease,
    border-radius 180ms ease;
}

.cdx-send-btn:hover:not(:disabled) {
  transform: scale(1.04);
}

.cdx-send-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.cdx-send-btn:disabled {
  opacity: 0.28;
  cursor: not-allowed;
}

.cdx-send-btn.is-stop {
  border-radius: 10px;
}

.cdx-hidden-input {
  display: none;
}

.cdx-composer-footnote {
  margin-top: 6px;
  text-align: center;
  font-size: 11px;
  color: var(--cdx-text-subtle);
}

.cdx-pop-enter-active,
.cdx-pop-leave-active {
  transition: opacity 140ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: bottom left;
}

.cdx-pop-enter-from,
.cdx-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.97);
}

@keyframes cdxPulse {
  0%,
  100% {
    opacity: 0.45;
  }
  50% {
    opacity: 1;
  }
}

@media (max-width: 640px) {
  .cdx-composer-shell {
    padding: 4px 10px calc(10px + env(safe-area-inset-bottom, 0px));
  }
  .cdx-composer {
    border-radius: 18px;
    padding: 8px 10px 7px;
  }
  .cdx-composer-footnote {
    display: none;
  }
  .cdx-model-label {
    max-width: 102px;
  }
}
</style>
