<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { HomeAnswer } from './homeAnswers'
import { useLocale } from '../../utils/app_i18n'

const props = defineProps<{ answer: HomeAnswer; query: string; picked?: boolean }>()
defineEmits<{ open: []; plan: [value: NonNullable<HomeAnswer['plan']>] }>()
const { t } = useLocale()
const reveal = ref(false)
const mask = () => { reveal.value = false }

watch(() => [props.query, props.answer], mask, { flush: 'sync' })
onMounted(() => {
  document.addEventListener('visibilitychange', mask)
  window.addEventListener('blur', mask)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', mask)
  window.removeEventListener('blur', mask)
})
</script>

<template>
  <section class="home-answer">
    <div class="answer-top">
      <strong>{{ answer.title }}</strong>
      <button v-if="answer.plan" type="button" class="answer-plan" @click="$emit('plan', answer.plan)">
        <i class="fas fa-robot" aria-hidden="true"></i>
        {{ t('home.answer.plan') }}
      </button>
      <button v-if="answer.target === 'grades'" type="button" class="answer-visibility"
              :aria-pressed="reveal" @click="reveal = !reveal">
        {{ t(reveal ? 'notify.recent.hideScores' : 'notify.recent.showScores') }}
      </button>
    </div>
    <button type="button" class="answer-open" id="home-answer-open" :data-picked="picked ? '' : undefined" @click="$emit('open')">
      <span v-for="(row, index) in answer.rows" :key="index" class="answer-line">
        <span class="answer-course">
          <strong>{{ row.label }}</strong>
          <span v-if="row.detail">{{ row.detail }}</span>
        </span>
        <b v-if="row.score">{{ reveal ? row.score : '•••' }}</b>
      </span>
      <span class="answer-foot">
        <span>{{ answer.stamp }}</span>
        <span>{{ t('home.answer.open') }} <i class="fas fa-arrow-right" aria-hidden="true"></i></span>
      </span>
    </button>
  </section>
</template>

<style scoped>
.home-answer {
  margin-bottom: 1rem;
  padding: .75rem 1rem .5rem;
  border: 1px solid var(--answer-line, #d8e8ff);
  border-radius: 1.125rem;
  color: var(--answer-text, #142f58);
  background: var(--answer-bg, linear-gradient(115deg, #f0f7ff, #eff9fb));
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.answer-top, .answer-line, .answer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .7rem;
}
.answer-top, .answer-foot { color: var(--answer-accent, #1e5fb4); font-size: .8125rem; }
.answer-plan {
  display: inline-flex;
  align-items: center;
  gap: .375rem;
  padding-inline: .25rem;
  min-height: 2.5rem;
  text-align: end;
  font-weight: 600;
}
.answer-plan i { font-size: .75rem; }
.answer-visibility { min-height: 2.25rem; font-weight: 500; }
.answer-open { width: 100%; text-align: start; font-size: .9375rem; color: inherit; }
.answer-line { padding-block: .45rem; }
.answer-course { display: grid; gap: .125rem; min-width: 0; }
.answer-course > span, .answer-foot > :first-child {
  font-size: .8rem;
  color: var(--answer-muted, #526580);
}
.answer-line b { flex-shrink: 0; max-width: 48%; text-align: end; }
.answer-foot { min-height: 2rem; gap: .35rem; }
.answer-foot > :last-child { white-space: nowrap; }
</style>
