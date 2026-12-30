<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Pause, Play, Volume2 } from 'lucide-vue-next'

const props = defineProps<{
  audioUrl: string
  durationSec: number
  collecting?: boolean
}>()

const playing = ref(false)
const currentSec = ref(0)
const progress = ref(0)
let audioEl: HTMLAudioElement | null = null

const formattedLabel = computed(() => {
  const total = Math.max(1, Math.round(props.durationSec || 0))
  if (playing.value) {
    return `${Math.min(total, Math.round(currentSec.value))}s / ${total}s`
  }
  return `朗读 ${total}s`
})

const stopAndCleanup = () => {
  if (audioEl) {
    audioEl.pause()
    audioEl.onended = null
    audioEl.ontimeupdate = null
    audioEl.onerror = null
    audioEl = null
  }
  playing.value = false
  currentSec.value = 0
  progress.value = 0
}

const togglePlay = () => {
  if (!props.audioUrl) return
  if (playing.value && audioEl) {
    audioEl.pause()
    playing.value = false
    return
  }
  if (!audioEl || audioEl.src !== props.audioUrl) {
    stopAndCleanup()
    audioEl = new Audio(props.audioUrl)
    audioEl.ontimeupdate = () => {
      if (!audioEl) return
      currentSec.value = audioEl.currentTime || 0
      const dur = audioEl.duration && Number.isFinite(audioEl.duration) ? audioEl.duration : props.durationSec || 1
      progress.value = Math.min(100, Math.max(0, (currentSec.value / dur) * 100))
    }
    audioEl.onended = () => {
      playing.value = false
      currentSec.value = 0
      progress.value = 0
    }
    audioEl.onerror = () => {
      playing.value = false
    }
  }
  audioEl
    .play()
    .then(() => {
      playing.value = true
    })
    .catch(() => {
      playing.value = false
    })
}

watch(
  () => props.audioUrl,
  () => {
    stopAndCleanup()
  }
)

onBeforeUnmount(stopAndCleanup)
</script>

<template>
  <button
    v-if="audioUrl"
    type="button"
    class="cdx-audio-pill"
    :class="{ playing }"
    :title="playing ? '暂停朗读' : '播放回答语音'"
    @click="togglePlay"
  >
    <span class="cdx-audio-progress" :style="{ width: `${progress}%` }"></span>
    <span class="cdx-audio-inner">
      <Pause v-if="playing" :size="12" class="cdx-audio-icon" />
      <Play v-else :size="12" class="cdx-audio-icon" />
      <span class="cdx-audio-waves" aria-hidden="true">
        <i v-for="bar in 4" :key="bar" class="cdx-wave-bar"></i>
      </span>
      <span class="cdx-audio-text">{{ formattedLabel }}</span>
    </span>
  </button>
  <span v-else-if="collecting" class="cdx-audio-pill collecting" aria-live="polite">
    <Volume2 :size="12" class="cdx-audio-icon" />
    <span class="cdx-audio-text">语音准备中…</span>
  </span>
</template>

<style scoped>
.cdx-audio-pill {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface-subtle);
  color: var(--cdx-text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 160ms ease, color 160ms ease, background-color 160ms ease, transform 120ms ease;
}

.cdx-audio-pill:hover {
  border-color: var(--cdx-border-strong);
  color: var(--cdx-text);
  background: var(--cdx-surface-hover);
}

.cdx-audio-pill:active {
  transform: scale(0.97);
}

.cdx-audio-pill.playing {
  border-color: var(--cdx-accent-border);
  color: var(--cdx-text);
}

.cdx-audio-pill.collecting {
  cursor: default;
  opacity: 0.72;
  gap: 5px;
}

.cdx-audio-progress {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--cdx-accent-soft);
  pointer-events: none;
  transition: width 120ms linear;
}

.cdx-audio-inner {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.cdx-audio-icon {
  flex-shrink: 0;
}

.cdx-audio-waves {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 11px;
}

.cdx-wave-bar {
  display: block;
  width: 2px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.65;
  transition: height 160ms ease;
}

.cdx-audio-pill.playing .cdx-wave-bar {
  opacity: 0.95;
  animation: cdxWaveBounce 0.9s ease-in-out infinite;
}

.cdx-audio-pill.playing .cdx-wave-bar:nth-child(2) {
  animation-delay: 0.14s;
}

.cdx-audio-pill.playing .cdx-wave-bar:nth-child(3) {
  animation-delay: 0.28s;
}

.cdx-audio-pill.playing .cdx-wave-bar:nth-child(4) {
  animation-delay: 0.42s;
}

@keyframes cdxWaveBounce {
  0%, 100% {
    height: 3px;
  }
  50% {
    height: 11px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cdx-audio-pill.playing .cdx-wave-bar {
    animation: none;
    height: 7px;
  }
}
</style>
