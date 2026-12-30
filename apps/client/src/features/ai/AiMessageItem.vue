<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, ChevronDown, Copy, FileText, Globe, RotateCcw } from 'lucide-vue-next'
import { renderMarkdown } from '../../utils/markdown.js'
import AiAudioPill from './AiAudioPill.vue'
import { modelDisplayName, renderMessage } from './chat-model.js'

const props = defineProps<{
  msg: any
  isLastAssistant?: boolean
  canRegenerate?: boolean
}>()

const emit = defineEmits<{
  regenerate: [msg: any]
}>()

const copied = ref(false)
const userExpanded = ref(false)
const liveThinkSec = ref(1)
let copyTimer = 0
let thinkClock = 0

const isLongUserText = computed(() => {
  if (props.msg.role !== 'user') return false
  const txt = String(props.msg.content || '')
  return txt.length > 480 || txt.split('\n').length > 9
})

const renderedHtml = computed(() => {
  if (props.msg.role !== 'assistant') return ''
  return enhanceCodeBlocks(renderMessage(props.msg))
})

const renderedThinking = computed(() => {
  if (!props.msg.thinking) return ''
  return renderMarkdown(props.msg.thinking)
})

const hasThinkingSection = computed(() => Boolean(props.msg.thinking))

const thinkingTitle = computed(() => {
  if (props.msg.isStreaming && !props.msg.content) {
    return `正在思考 · ${liveThinkSec.value}s`
  }
  const sec = Math.max(1, Math.round((props.msg.thinkingDurationMs || liveThinkSec.value * 1000) / 1000))
  return `已思考 ${sec} 秒`
})

const elapsedLabel = computed(() => {
  const ms = Number(props.msg.elapsedMs || 0)
  if (ms < 500) return ''
  return `${(ms / 1000).toFixed(1)}s`
})

/** 为渲染出的 Markdown 代码块注入 Codex 风格语言头与一键复制按钮（单次成对匹配防 DOM 错位） */
function enhanceCodeBlocks(html: string): string {
  if (!html || !html.includes('<pre>')) return html
  return html.replace(
    /<pre><code(?:\s+class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_match, lang, codeBody) => {
      const label = String(lang || 'text').replace(/[<>"'&]/g, '')
      return `<div class="cdx-code-wrap"><div class="cdx-code-head"><span class="cdx-code-lang">${label}</span><button type="button" class="cdx-code-copy" data-copy-code="1">复制</button></div><pre><code class="language-${label}">${codeBody}</code></pre></div>`
    }
  )
}

const copyFullMessage = async () => {
  const text = String(props.msg.content || '')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    // ignore clipboard failure
  }
}

const handleRichClick = async (event: MouseEvent) => {
  const target = event.target as HTMLElement | null
  const btn = target?.closest?.('[data-copy-code="1"]') as HTMLButtonElement | null
  if (!btn) return
  const wrap = btn.closest('.cdx-code-wrap')
  const codeText = wrap?.querySelector('code')?.textContent || ''
  if (!codeText) return
  try {
    await navigator.clipboard.writeText(codeText)
    btn.textContent = '已复制 ✓'
    btn.classList.add('copied')
    window.setTimeout(() => {
      btn.textContent = '复制'
      btn.classList.remove('copied')
    }, 1600)
  } catch {
    // ignore
  }
}

watch(
  () => Boolean(props.msg.isStreaming && props.msg.thinking && !props.msg.content),
  (thinkingNow) => {
    window.clearInterval(thinkClock)
    if (thinkingNow) {
      liveThinkSec.value = 1
      thinkClock = window.setInterval(() => {
        liveThinkSec.value += 1
      }, 1000)
    }
  },
  { immediate: true }
)

onMounted(() => {
  // no-op
})

onBeforeUnmount(() => {
  window.clearTimeout(copyTimer)
  window.clearInterval(thinkClock)
})
</script>

<template>
  <article class="cdx-msg" :class="msg.role">
    <!-- 用户消息：Codex 极简右侧轻灰圆角胶囊，无头像无绿泡 -->
    <template v-if="msg.role === 'user'">
      <div class="cdx-user-wrap">
        <div v-if="msg.file" class="cdx-user-file">
          <FileText :size="13" />
          <span>{{ msg.file.name }}</span>
        </div>
        <div class="cdx-user-pill">
          <div class="cdx-user-text" :class="{ collapsed: isLongUserText && !userExpanded }">
            {{ msg.content }}
          </div>
          <button
            v-if="isLongUserText"
            type="button"
            class="cdx-expand-btn"
            @click="userExpanded = !userExpanded"
          >
            {{ userExpanded ? '收起' : '展开全文' }}
          </button>
        </div>
      </div>
    </template>

    <!-- AI 回复：无框全宽居中排布，融入画布 -->
    <template v-else>
      <div class="cdx-assistant-wrap">
        <div v-if="msg.modelUsed || msg.networkMode === 'web'" class="cdx-assistant-meta">
          <span v-if="msg.modelUsed" class="cdx-meta-model">{{ modelDisplayName(msg.modelUsed) }}</span>
          <span v-if="msg.networkMode === 'web'" class="cdx-meta-tag">
            <Globe :size="11" />
            <span>联网检索</span>
          </span>
        </div>

        <!-- Codex 风格思考过程折叠条 -->
        <div v-if="hasThinkingSection" class="cdx-think" :class="{ open: msg.showThinking }">
          <button
            type="button"
            class="cdx-think-trigger"
            :class="{ shimmer: msg.isStreaming && !msg.content }"
            @click="msg.showThinking = !msg.showThinking"
          >
            <span>{{ thinkingTitle }}</span>
            <ChevronDown :size="14" class="cdx-think-chevron" />
          </button>
          <div class="cdx-think-collapse">
            <div class="cdx-think-inner">
              <div class="cdx-think-prose" v-html="renderedThinking"></div>
            </div>
          </div>
        </div>

        <!-- 流式首字等待态：Codex 柔和扫光提示 -->
        <div v-if="msg.isStreaming && !msg.content && !msg.thinking" class="cdx-pending-row">
          <span class="cdx-pending-dot" aria-hidden="true"></span>
          <span class="cdx-shimmer-text">{{ msg.progress || '正在思考…' }}</span>
        </div>

        <!-- 正文 Markdown 渲染 -->
        <div
          v-if="msg.content"
          ref="richEl"
          class="cdx-prose"
          :class="{ streaming: msg.isStreaming }"
          v-html="renderedHtml"
          @click="handleRichClick"
        ></div>

        <!-- 回答底部轻量工具栏：朗读语音条 + 复制 + 重新生成 + 耗时 -->
        <div v-if="!msg.isStreaming && msg.content" class="cdx-msg-footer">
          <AiAudioPill
            v-if="msg.audioUrl || msg.audioCollecting"
            :audio-url="msg.audioUrl || ''"
            :duration-sec="msg.audioDurationSec || 0"
            :collecting="msg.audioCollecting"
          />

          <button type="button" class="cdx-act-btn" :title="copied ? '已复制' : '复制全文'" @click="copyFullMessage">
            <Check v-if="copied" :size="13" class="cdx-ok-icon" />
            <Copy v-else :size="13" />
            <span>{{ copied ? '已复制' : '复制' }}</span>
          </button>

          <button
            v-if="isLastAssistant && canRegenerate"
            type="button"
            class="cdx-act-btn"
            title="重新生成"
            @click="emit('regenerate', msg)"
          >
            <RotateCcw :size="13" />
            <span>重试</span>
          </button>

          <span v-if="elapsedLabel" class="cdx-elapsed">{{ elapsedLabel }}</span>
        </div>
      </div>
    </template>
  </article>
</template>

<style scoped>
.cdx-msg {
  width: 100%;
  animation: cdxMsgIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.cdx-user-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.cdx-user-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface);
  color: var(--cdx-text-secondary);
  font-size: 12px;
  max-width: min(82%, 440px);
}

.cdx-user-file span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cdx-user-pill {
  max-width: min(82%, 600px);
  padding: 10px 15px;
  border-radius: 18px;
  background: var(--cdx-user-bubble);
  color: var(--cdx-text);
  font-size: 14.5px;
  line-height: 1.6;
  border: 1px solid var(--cdx-user-bubble-border);
}

.cdx-user-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.cdx-user-text.collapsed {
  display: -webkit-box;
  -webkit-line-clamp: 8;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.cdx-expand-btn {
  margin-top: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.cdx-expand-btn:hover {
  color: var(--cdx-text);
}

.cdx-assistant-wrap {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cdx-assistant-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--cdx-text-muted);
}

.cdx-meta-model {
  font-weight: 600;
  color: var(--cdx-text-secondary);
}

.cdx-meta-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--cdx-surface-subtle);
  border: 1px solid var(--cdx-border);
}

/* Codex 风格思考块 */
.cdx-think {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cdx-think-trigger {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 0;
  border: none;
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: color 150ms ease;
}

.cdx-think-trigger:hover {
  color: var(--cdx-text);
}

.cdx-think-trigger.shimmer {
  background: linear-gradient(90deg, var(--cdx-text-muted) 25%, var(--cdx-text) 50%, var(--cdx-text-muted) 75%);
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: cdxShimmer 1.8s linear infinite;
}

.cdx-think-chevron {
  color: var(--cdx-text-muted);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
  transform: rotate(-90deg);
}

.cdx-think.open .cdx-think-chevron {
  transform: rotate(0deg);
}

.cdx-think-collapse {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.cdx-think.open .cdx-think-collapse {
  grid-template-rows: 1fr;
}

.cdx-think-inner {
  overflow: hidden;
}

.cdx-think-prose {
  margin: 2px 0 6px 2px;
  padding: 2px 0 2px 12px;
  border-left: 2px solid var(--cdx-border-strong);
  font-size: 13px;
  line-height: 1.62;
  color: var(--cdx-text-muted);
}

.cdx-think-prose :deep(p) {
  margin: 0.35em 0;
}

.cdx-think-prose :deep(p:first-child) {
  margin-top: 0;
}

.cdx-pending-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 13.5px;
}

.cdx-pending-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--cdx-text);
  animation: cdxBreath 1.2s ease-in-out infinite;
}

.cdx-shimmer-text {
  background: linear-gradient(90deg, var(--cdx-text-muted) 25%, var(--cdx-text) 50%, var(--cdx-text-muted) 75%);
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: cdxShimmer 1.8s linear infinite;
}

/* 正文 Markdown 排版（对齐 Codex / ChatGPT 阅读质感） */
.cdx-prose {
  font-size: 15px;
  line-height: 1.72;
  color: var(--cdx-text);
  word-break: break-word;
}

.cdx-prose :deep(> *:first-child) {
  margin-top: 0;
}

.cdx-prose :deep(> *:last-child) {
  margin-bottom: 0;
}

.cdx-prose :deep(p) {
  margin: 0.65em 0;
}

.cdx-prose :deep(h1),
.cdx-prose :deep(h2),
.cdx-prose :deep(h3),
.cdx-prose :deep(h4) {
  margin: 1.15em 0 0.45em;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.015em;
  color: var(--cdx-text);
}

.cdx-prose :deep(h1) { font-size: 1.28em; }
.cdx-prose :deep(h2) { font-size: 1.15em; }
.cdx-prose :deep(h3) { font-size: 1.04em; }

.cdx-prose :deep(ul),
.cdx-prose :deep(ol) {
  margin: 0.55em 0;
  padding-left: 1.4em;
}

.cdx-prose :deep(li) {
  margin: 0.24em 0;
}

.cdx-prose :deep(blockquote) {
  margin: 0.7em 0;
  padding: 2px 0 2px 14px;
  border-left: 2.5px solid var(--cdx-border-strong);
  color: var(--cdx-text-secondary);
}

.cdx-prose :deep(code) {
  font-family: 'JetBrains Mono', 'Cascadia Code', 'SF Mono', Consolas, monospace;
  font-size: 0.87em;
  padding: 0.14em 0.4em;
  border-radius: 6px;
  background: var(--cdx-inline-code-bg);
  color: var(--cdx-text);
}

.cdx-prose :deep(.cdx-code-wrap) {
  margin: 0.85em 0;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--cdx-code-border);
  background: var(--cdx-code-bg);
}

.cdx-prose :deep(.cdx-code-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  background: var(--cdx-code-head-bg);
  border-bottom: 1px solid var(--cdx-code-border);
  font-size: 11.5px;
  color: var(--cdx-code-muted);
}

.cdx-prose :deep(.cdx-code-lang) {
  font-family: 'JetBrains Mono', Consolas, monospace;
  text-transform: lowercase;
}

.cdx-prose :deep(.cdx-code-copy) {
  border: none;
  background: transparent;
  color: var(--cdx-code-muted);
  font-size: 11.5px;
  padding: 2px 6px;
  border-radius: 5px;
  cursor: pointer;
  transition: color 140ms ease, background-color 140ms ease;
}

.cdx-prose :deep(.cdx-code-copy:hover) {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.08);
}

.cdx-prose :deep(.cdx-code-copy.copied) {
  color: #34d399;
}

.cdx-prose :deep(pre) {
  margin: 0;
  padding: 12px 14px;
  overflow-x: auto;
  background: transparent;
  color: var(--cdx-code-text);
  font-size: 13px;
  line-height: 1.6;
}

.cdx-prose :deep(pre code) {
  padding: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
}

.cdx-prose :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.8em 0;
  font-size: 13.5px;
  display: block;
  overflow-x: auto;
}

.cdx-prose :deep(th),
.cdx-prose :deep(td) {
  padding: 7px 11px;
  border: 1px solid var(--cdx-border);
  text-align: left;
}

.cdx-prose :deep(th) {
  background: var(--cdx-surface-subtle);
  font-weight: 600;
}

.cdx-prose :deep(hr) {
  border: none;
  border-top: 1px solid var(--cdx-border);
  margin: 1em 0;
}

.cdx-prose.streaming::after {
  content: '';
  display: inline-block;
  width: 7px;
  height: 15px;
  margin-left: 3px;
  vertical-align: -2px;
  border-radius: 2px;
  background: var(--cdx-text);
  animation: cdxBreath 0.9s ease-in-out infinite;
}

.cdx-msg-footer {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.cdx-act-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.cdx-act-btn:hover {
  background: var(--cdx-surface-hover);
  color: var(--cdx-text);
}

.cdx-ok-icon {
  color: #10b981;
}

.cdx-elapsed {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--cdx-text-muted);
}

@keyframes cdxMsgIn {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes cdxShimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

@keyframes cdxBreath {
  0%, 100% { opacity: 0.28; }
  50% { opacity: 0.95; }
}

@media (prefers-reduced-motion: reduce) {
  .cdx-msg,
  .cdx-pending-dot,
  .cdx-shimmer-text,
  .cdx-think-trigger.shimmer,
  .cdx-prose.streaming::after {
    animation: none;
  }
}
</style>
