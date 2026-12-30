<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Loader2, Square, Volume2 } from 'lucide-vue-next'
import {
  claimActiveAudioPlayback,
  releaseActiveAudioPlayback,
  stripMarkdownForSpeech
} from './aiAudio'

const props = defineProps<{
  audioUrl: string
  durationSec: number
  collecting?: boolean
  fallbackText?: string
}>()

const playing = ref(false)
const playingMode = ref<'none' | 'wav' | 'speech'>('none')
const currentSec = ref(0)
const progress = ref(0)
let audioEl: HTMLAudioElement | null = null
let activeUtterance: SpeechSynthesisUtterance | null = null

const canUseSpeechFallback = computed(
  () =>
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(stripMarkdownForSpeech(props.fallbackText || ''))
)

const isPlayable = computed(() => Boolean(props.audioUrl || canUseSpeechFallback.value))

const buttonLabel = computed(() => {
  if (playing.value) {
    if (playingMode.value === 'wav') {
      const total = Math.max(1, Math.round(props.durationSec || 0))
      return `停止 ${Math.min(total, Math.round(currentSec.value))}s/${total}s`
    }
    return '停止朗读'
  }
  if (props.audioUrl) {
    const total = Math.max(1, Math.round(props.durationSec || 0))
    return `朗读 ${total}s`
  }
  if (props.collecting) {
    return '准备语音'
  }
  return '朗读'
})

const stopPlayback = () => {
  if (audioEl) {
    audioEl.pause()
    audioEl.currentTime = 0
    audioEl.onended = null
    audioEl.ontimeupdate = null
    audioEl.onerror = null
    audioEl = null
  }
  if (activeUtterance) {
    activeUtterance.onend = null
    activeUtterance.onerror = null
    activeUtterance = null
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    } catch {
      // ignore
    }
  }
  playing.value = false
  playingMode.value = 'none'
  currentSec.value = 0
  progress.value = 0
  releaseActiveAudioPlayback(stopPlayback)
}

const startSpeechSynthesis = () => {
  const spoken = stripMarkdownForSpeech(props.fallbackText || '')
  if (!spoken || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    stopPlayback()
    return
  }
  try {
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(spoken.slice(0, 4000))
    utter.lang = 'zh-CN'
    utter.rate = 1.02
    activeUtterance = utter
    utter.onend = () => {
      if (activeUtterance === utter) stopPlayback()
    }
    utter.onerror = () => {
      if (activeUtterance === utter) stopPlayback()
    }
    claimActiveAudioPlayback(stopPlayback)
    playing.value = true
    playingMode.value = 'speech'
    window.speechSynthesis.speak(utter)
  } catch {
    stopPlayback()
  }
}

const togglePlay = () => {
  if (playing.value) {
    stopPlayback()
    return
  }
  if (props.audioUrl) {
    stopPlayback()
    claimActiveAudioPlayback(stopPlayback)
    const el = new Audio(props.audioUrl)
    audioEl = el
    el.ontimeupdate = () => {
      if (audioEl !== el) return
      currentSec.value = el.currentTime || 0
      const dur =
        el.duration && Number.isFinite(el.duration) ? el.duration : props.durationSec || 1
      progress.value = Math.min(100, Math.max(0, (currentSec.value / dur) * 100))
    }
    el.onended = () => {
      if (audioEl === el) stopPlayback()
    }
    el.onerror = () => {
      if (audioEl !== el) return
      // WAV 播放异常时平滑回退到系统原生朗读，确保用户点击永远能听见声音
      stopPlayback()
      if (canUseSpeechFallback.value) startSpeechSynthesis()
    }
    el.play()
      .then(() => {
        if (audioEl !== el) return
        playing.value = true
        playingMode.value = 'wav'
      })
      .catch(() => {
        if (audioEl !== el) return
        stopPlayback()
        if (canUseSpeechFallback.value) startSpeechSynthesis()
      })
    return
  }
  if (canUseSpeechFallback.value) {
    startSpeechSynthesis()
  }
}

watch(
  () => props.audioUrl,
  () => {
    if (playingMode.value === 'wav') stopPlayback()
  }
)

onBeforeUnmount(stopPlayback)
</script>

<template>
  <button
    v-if="isPlayable || collecting"
    type="button"
    class="cdx-tts-btn"
    :class="{ playing, collecting: collecting && !audioUrl && !playing }"
    :title="playing ? '停止朗读' : '朗读这条回答'"
    @click="togglePlay"
  >
    <span v-if="playingMode === 'wav'" class="cdx-tts-progress" :style="{ width: `${progress}%` }"></span>
    <span class="cdx-tts-inner">
      <Loader2 v-if="collecting && !audioUrl && !playing" :size="13" class="cdx-tts-spin" />
      <Square v-else-if="playing" :size="11" fill="currentColor" class="cdx-tts-icon" />
      <Volume2 v-else :size="13" class="cdx-tts-icon" />
      <span v-if="playing" class="cdx-tts-waves" aria-hidden="true">
        <i v-for="bar in 3" :key="bar" class="cdx-wave-bar"></i>
      </span>
      <span>{{ buttonLabel }}</span>
    </span>
  </button>
</template>

<style scoped>
.cdx-tts-btn {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}

.cdx-tts-btn:hover {
  background: var(--cdx-hover);
  color: var(--cdx-text);
}

.cdx-tts-btn.playing {
  border-color: var(--cdx-accent-border);
  background: var(--cdx-accent-soft);
  color: var(--cdx-accent-text);
}

.cdx-tts-btn.collecting {
  color: var(--cdx-text-subtle);
}

.cdx-tts-progress {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--cdx-accent-soft);
  pointer-events: none;
  transition: width 120ms linear;
}

.cdx-tts-inner {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.cdx-tts-icon {
  flex-shrink: 0;
}

.cdx-tts-spin {
  flex-shrink: 0;
  animation: cdxTtsSpin 1s linear infinite;
}

.cdx-tts-waves {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 10px;
}

.cdx-wave-bar {
  display: block;
  width: 2px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
  animation: cdxTtsWave 0.85s ease-in-out infinite;
}

.cdx-wave-bar:nth-child(2) {
  animation-delay: 0.16s;
}

.cdx-wave-bar:nth-child(3) {
  animation-delay: 0.32s;
}

@keyframes cdxTtsWave {
  0%,
  100% {
    height: 3px;
  }
  50% {
    height: 10px;
  }
}

@keyframes cdxTtsSpin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .cdx-wave-bar {
    animation: none;
    height: 7px;
  }
}
</style>
